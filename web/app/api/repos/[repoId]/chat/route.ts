import { NextResponse } from "next/server";

import { supabase } from "../../../../../lib/supabaseClient";
import { runRepoSearch } from "../../../../../lib/repoSearchOrchestrator";
import { isValidUuid } from "../../../../../lib/validateIds";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ repoId: string }> },
) {
  try {
    const { repoId } = await params;
    const body = await request.json().catch(() => ({}));
    const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
    const message = typeof body?.message === "string" ? body.message.trim() : "";

    if (!isValidUuid(repoId)) {
      return NextResponse.json({ error: "A valid repoId is required." }, { status: 400 });
    }

    if (!message) {
      return NextResponse.json({ error: "A message is required." }, { status: 400 });
    }

    let activeSessionId = sessionId;
    if (!activeSessionId) {
      const { data: createdSession, error: sessionError } = await supabase
        .from("chat_sessions")
        .insert({ repo_id: repoId })
        .select("id")
        .single();

      if (sessionError || !createdSession) {
        return NextResponse.json({ error: "Failed to create chat session." }, { status: 500 });
      }

      activeSessionId = createdSession.id;
    }

    const { error: userInsertError } = await supabase.from("chat_messages").insert({
      session_id: activeSessionId,
      role: "user",
      content: message,
      citations: [],
    });

    if (userInsertError) {
      return NextResponse.json({ error: "Failed to save user message." }, { status: 500 });
    }

    const { data: priorMessages, error: historyError } = await supabase
      .from("chat_messages")
      .select("content")
      .eq("session_id", activeSessionId)
      .order("created_at", { ascending: true });

    if (historyError) {
      return NextResponse.json({ error: "Failed to read chat history." }, { status: 500 });
    }

    const result = await runRepoSearch({
      repoId,
      query: message,
      contextMessages: (priorMessages ?? []).filter((entry) => typeof entry.content === "string"),
    });

    const { error: assistantInsertError } = await supabase.from("chat_messages").insert({
      session_id: activeSessionId,
      role: "assistant",
      content: result.answer,
      citations: result.citations.map((citation) => citation.evidence_node_id ?? citation.node_id ?? "").filter(Boolean),
    });

    if (assistantInsertError) {
      return NextResponse.json({ error: "Failed to save assistant response." }, { status: 500 });
    }

    return NextResponse.json({
      sessionId: activeSessionId,
      message: {
        role: "assistant",
        content: result.answer,
        citations: result.citations,
        confidence: result.confidence,
      },
    }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ error: "Unexpected server error." }, { status: 500 });
  }
}
