import { NextResponse } from "next/server";

import { supabase } from "../../../../../lib/supabaseClient";
import { isValidUuid } from "../../../../../lib/validateIds";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ repoId: string }> },
) {
  try {
    const { repoId } = await params;

    if (!isValidUuid(repoId)) {
      return NextResponse.json({ error: "A valid repoId is required." }, { status: 400 });
    }

    const { data, error } = await supabase
      .from("ingestion_jobs")
      .select("id, repo_id, status, stage, progress, error, started_at, finished_at, created_at")
      .eq("repo_id", repoId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: "Failed to fetch ingestion status.", details: error.message },
        { status: 500 },
      );
    }

    if (!data) {
      return NextResponse.json({ error: "No ingestion job found for the provided repo." }, { status: 404 });
    }

    return NextResponse.json(data, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      { error: "Unexpected server error." },
      { status: 500 },
    );
  }
}
