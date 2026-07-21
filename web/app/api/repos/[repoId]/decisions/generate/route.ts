import { NextResponse } from "next/server";

import { supabase } from "../../../../../../lib/supabaseClient";
import { runRetrievalRouter } from "../../../../../../lib/retrievalRouter";
import { isValidUuid } from "../../../../../../lib/validateIds";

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

export async function POST(request: Request, { params }: { params: Promise<{ repoId: string }> }) {
  try {
    const { repoId } = await params;
    const body = await request.json();
    const nodeId = typeof body?.nodeId === "string" ? body.nodeId.trim() : "";
    const questionType = typeof body?.questionType === "string" ? body.questionType : "";

    if (!isValidUuid(repoId)) {
      return NextResponse.json({ error: "A valid repoId is required." }, { status: 400 });
    }

    if (!isValidUuid(nodeId)) {
      return NextResponse.json({ error: "nodeId is required." }, { status: 400 });
    }

    if (!isAllowedQuestionType(questionType)) {
      return NextResponse.json({ error: "Unsupported questionType." }, { status: 400 });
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

    const { data: existing, error: existingError } = await supabase
      .from("decisions")
      .select("id")
      .eq("repo_id", repoId)
      .eq("node_id", node.id)
      .eq("question_type", questionType)
      .maybeSingle();

    if (existingError) {
      return NextResponse.json(
        { error: "Failed to check existing decision.", details: existingError.message },
        { status: 500 },
      );
    }

    const { data: createdDecision, error: upsertError } = existing
      ? await supabase
          .from("decisions")
          .update(insertedDecision)
          .eq("id", existing.id)
          .select("id, repo_id, node_id, question_type, summary, confidence, evidence_ids, raw_llm_response, generated_at")
          .single()
      : await supabase
          .from("decisions")
          .insert(insertedDecision)
          .select("id, repo_id, node_id, question_type, summary, confidence, evidence_ids, raw_llm_response, generated_at")
          .single();

    if (upsertError) {
      return NextResponse.json(
        { error: "Failed to persist regenerated decision.", details: upsertError.message },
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
      { status: 200 },
    );
  } catch (error) {
    return NextResponse.json(
      { error: "Unexpected server error." },
      { status: 500 },
    );
  }
}
