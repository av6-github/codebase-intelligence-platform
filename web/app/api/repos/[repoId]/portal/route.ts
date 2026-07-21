import { NextResponse } from "next/server";

import { supabase } from "../../../../../lib/supabaseClient";
import { getArchitectureSummary } from "../../../../../lib/graphService";
import { getRepositoryDashboard } from "../../../../../lib/dashboardService";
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

    const [dashboard, architecture_summary] = await Promise.all([
      getRepositoryDashboard(repoId),
      getArchitectureSummary(repoId),
    ]);

    const { data: decisions, error: decisionsError } = await supabase
      .from("decisions")
      .select("id, node_id, question_type, summary, confidence, evidence_ids, generated_at")
      .eq("repo_id", repoId)
      .order("generated_at", { ascending: false })
      .limit(6);

    if (decisionsError) {
      return NextResponse.json({ error: "Failed to load decisions." }, { status: 500 });
    }

    return NextResponse.json(
      {
        dashboard,
        architecture_summary,
        decisions: decisions ?? [],
      },
      { status: 200 },
    );
  } catch (error) {
    return NextResponse.json({ error: "Unexpected server error." }, { status: 500 });
  }
}
