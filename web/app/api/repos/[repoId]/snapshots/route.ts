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
      .from("snapshots")
      .select("id, commit_id, tag, is_milestone, created_at")
      .eq("repo_id", repoId)
      .order("created_at", { ascending: true });

    if (error) {
      return NextResponse.json(
        { error: "Failed to fetch snapshots.", details: error.message },
        { status: 500 },
      );
    }

    return NextResponse.json(data ?? [], { status: 200 });
  } catch (error) {
    return NextResponse.json(
      { error: "Unexpected server error." },
      { status: 500 },
    );
  }
}
