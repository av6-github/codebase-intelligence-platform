import { NextResponse } from "next/server";

import { supabase } from "../../../../../lib/supabaseClient";
import { runRetrievalRouter } from "../../../../../lib/retrievalRouter";
import { isValidUuid } from "../../../../../lib/validateIds";

function normalizeQuestionType(value: string | null) {
  return value ?? "";
}

function isAllowedQuestionType(value: string) {
  return [
    "why_created",
    "why_adopted",
    "why_migrated",
    "why_redesigned",
    "business_flow_mapping",
    "legacy_recovery",
  ].includes(value);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ repoId: string }> },
) {
  try {
    const { repoId } = await params;
    const { searchParams } = new URL(request.url);
    const nodeId = searchParams.get("nodeId")?.trim() ?? "";
    const questionType = normalizeQuestionType(searchParams.get("questionType"));

    if (!isValidUuid(repoId)) {
      return NextResponse.json({ error: "A valid repoId is required." }, { status: 400 });
    }

    if (!isValidUuid(nodeId)) {
      return NextResponse.json({ error: "nodeId is required." }, { status: 400 });
    }

    if (!isAllowedQuestionType(questionType)) {
      return NextResponse.json({ error: "Unsupported questionType." }, { status: 400 });
    }

    const { data: existingDecision, error: existingError } = await supabase
      .from("decisions")
      .select("id, repo_id, node_id, question_type, summary, confidence, evidence_ids, raw_llm_response, generated_at")
      .eq("repo_id", repoId)
      .eq("node_id", nodeId)
      .eq("question_type", questionType)
      .maybeSingle();

    if (existingError) {
      return NextResponse.json(
        { error: "Failed to look up decision cache.", details: existingError.message },
        { status: 500 },
      );
    }

    if (existingDecision) {
      const evidenceIds = (existingDecision.evidence_ids ?? []) as string[];
      const { data: evidenceRows, error: evidenceError } = await supabase
        .from("evidence_nodes")
        .select("id, type, url, title")
        .in("id", evidenceIds);

      if (evidenceError) {
        return NextResponse.json(
          { error: "Failed to resolve evidence citations.", details: evidenceError.message },
          { status: 500 },
        );
      }

      return NextResponse.json(
        {
          ...existingDecision,
          evidence_nodes: evidenceRows ?? [],
        },
        { status: 200 },
      );
    }

    const { data: node, error: nodeError } = await supabase
      .from("graph_nodes")
      .select("id, name, path")
      .eq("repo_id", repoId)
      .eq("id", nodeId)
      .maybeSingle();

    if (nodeError) {
      return NextResponse.json(
        { error: "Failed to resolve node metadata.", details: nodeError.message },
        { status: 500 },
      );
    }

    if (!node) {
      return NextResponse.json({ error: "Node not found." }, { status: 404 });
    }

    const retrievalResult = await runRetrievalRouter({
      repoId,
      nodeId: node.id,
      query: `${node.name} ${node.path ?? ""}`.trim(),
    });

    const insertedDecision = {
      repo_id: repoId,
      node_id: node.id,
      question_type: questionType,
      summary: retrievalResult.summary,
      confidence: retrievalResult.confidence,
      evidence_ids: retrievalResult.evidence_ids,
      raw_llm_response: retrievalResult.data ?? null,
      generated_at: new Date().toISOString(),
    };

    const { data: createdDecision, error: insertError } = await supabase
      .from("decisions")
      .insert(insertedDecision)
      .select("id, repo_id, node_id, question_type, summary, confidence, evidence_ids, raw_llm_response, generated_at")
      .single();

    if (insertError) {
      return NextResponse.json(
        { error: "Failed to persist decision.", details: insertError.message },
        { status: 500 },
      );
    }

    const evidenceIds = (createdDecision.evidence_ids ?? []) as string[];
    const { data: evidenceRows, error: evidenceError } = await supabase
      .from("evidence_nodes")
      .select("id, type, url, title")
      .in("id", evidenceIds);

    if (evidenceError) {
      return NextResponse.json(
        { error: "Failed to resolve evidence citations.", details: evidenceError.message },
        { status: 500 },
      );
    }

    return NextResponse.json(
      {
        ...createdDecision,
        evidence_nodes: evidenceRows ?? [],
      },
      { status: 201 },
    );
  } catch (error) {
    return NextResponse.json(
      { error: "Unexpected server error." },
      { status: 500 },
    );
  }
}
