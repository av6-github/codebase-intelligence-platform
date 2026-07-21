import { NextResponse } from "next/server";

import { runRepoSearch } from "../../../../../lib/repoSearchOrchestrator";
import { isValidUuid } from "../../../../../lib/validateIds";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ repoId: string }> },
) {
  try {
    const { repoId } = await params;
    const body = await request.json().catch(() => ({}));
    const query = typeof body?.query === "string" ? body.query.trim() : "";

    if (!isValidUuid(repoId)) {
      return NextResponse.json({ error: "A valid repoId is required." }, { status: 400 });
    }

    if (!query) {
      return NextResponse.json({ error: "A query is required." }, { status: 400 });
    }

    const result = await runRepoSearch({ repoId, query });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return NextResponse.json({ error: "Unexpected server error." }, { status: 500 });
  }
}
