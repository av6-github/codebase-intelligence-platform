import { NextResponse } from "next/server";

import { getRepositoryGraph } from "../../../../../lib/graphService";
import { isValidUuid } from "../../../../../lib/validateIds";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ repoId: string }> },
) {
  try {
    const { repoId } = await params;
    const { searchParams } = new URL(request.url);
    const snapshot = searchParams.get("snapshot");
    const typeParam = searchParams.get("type");

    if (!isValidUuid(repoId)) {
      return NextResponse.json({ error: "A valid repoId is required." }, { status: 400 });
    }

    const graph = await getRepositoryGraph(repoId, { snapshot, type: typeParam });
    return NextResponse.json(graph, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      {
        error: "Failed to fetch graph data.",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
