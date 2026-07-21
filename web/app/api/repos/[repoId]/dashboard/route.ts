import { NextResponse } from "next/server";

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

    const dashboard = await getRepositoryDashboard(repoId);
    return NextResponse.json(dashboard, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      {
        error: "Failed to fetch repository dashboard data.",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
