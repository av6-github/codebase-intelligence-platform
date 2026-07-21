import { NextResponse } from "next/server";

import { supabase } from "../../../lib/supabaseClient";

function isDuplicateError(error: { code?: string; message?: string; details?: string } | null | undefined) {
  if (!error) return false;

  const message = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();
  return error.code === "23505" || message.includes("duplicate") || message.includes("already exists");
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const owner = typeof body?.owner === "string" ? body.owner.trim() : "";
    const repo = typeof body?.repo === "string" ? body.repo.trim() : "";

    if (!owner || !repo) {
      return NextResponse.json(
        { error: "Both owner and repo are required." },
        { status: 400 },
      );
    }

    const { data: createdRepo, error: repoError } = await supabase
      .from("repos")
      .insert({
        github_owner: owner,
        github_repo: repo,
        default_branch: "main",
        clone_url: `https://github.com/${owner}/${repo}.git`,
      })
      .select()
      .single();

    if (repoError) {
      if (isDuplicateError(repoError)) {
        return NextResponse.json(
          { error: "A repository with this owner and repo already exists." },
          { status: 409 },
        );
      }

      return NextResponse.json(
        { error: "Failed to create repository record.", details: repoError.message },
        { status: 500 },
      );
    }

    const { data: createdJob, error: jobError } = await supabase
      .from("ingestion_jobs")
      .insert({
        repo_id: createdRepo.id,
        status: "queued",
        stage: "queued",
        progress: 0,
      })
      .select()
      .single();

    if (jobError) {
      await supabase.from("repos").delete().eq("id", createdRepo.id);

      return NextResponse.json(
        { error: "Failed to create ingestion job record.", details: jobError.message },
        { status: 500 },
      );
    }

    return NextResponse.json(
      {
        repo: createdRepo,
        ingestionJob: createdJob,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }

    return NextResponse.json(
      { error: "Unexpected server error." },
      { status: 500 },
    );
  }
}
