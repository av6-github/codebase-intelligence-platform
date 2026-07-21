import { NextResponse } from "next/server";

import { supabase } from "@/lib/supabaseClient";
import { isValidUuid } from "@/lib/validateIds";

interface CommitRow {
  id: string;
  committed_at: string | null;
}

interface EdgeRow {
  src_node_id: string;
  dst_node_id: string;
  type: string;
  valid_from_commit_id: string | null;
  valid_to_commit_id: string | null;
}

interface NodeRow {
  id: string;
  name: string;
  type: string;
}

function isEdgeActiveAtSnapshot(
  edge: EdgeRow,
  commitTimeById: Map<string, string | null>,
  snapshotTimestamp: string,
) {
  const fromCommitId = edge.valid_from_commit_id;
  const toCommitId = edge.valid_to_commit_id;

  if (!fromCommitId) {
    return true;
  }

  const fromTimestamp = commitTimeById.get(fromCommitId);
  if (!fromTimestamp) {
    return false;
  }

  if (Date.parse(fromTimestamp) > Date.parse(snapshotTimestamp)) {
    return false;
  }

  if (!toCommitId) {
    return true;
  }

  const toTimestamp = commitTimeById.get(toCommitId);
  if (!toTimestamp) {
    return true;
  }

  return Date.parse(toTimestamp) > Date.parse(snapshotTimestamp);
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ repoId: string; snapshotId: string }> },
) {
  try {
    const { repoId, snapshotId } = await params;

    if (!isValidUuid(repoId)) {
      return NextResponse.json({ error: "A valid repoId is required." }, { status: 400 });
    }

    if (!isValidUuid(snapshotId)) {
      return NextResponse.json({ error: "A valid snapshotId is required." }, { status: 400 });
    }

    const { data: snapshot, error: snapshotError } = await supabase
      .from("snapshots")
      .select("id, commit_id")
      .eq("repo_id", repoId)
      .eq("id", snapshotId)
      .maybeSingle();

    if (snapshotError) {
      return NextResponse.json(
        { error: "Failed to fetch snapshot metadata.", details: snapshotError.message },
        { status: 500 },
      );
    }

    if (!snapshot?.commit_id) {
      return NextResponse.json({ error: "Snapshot not found." }, { status: 404 });
    }

    const { data: snapshotCommit, error: snapshotCommitError } = await supabase
      .from("commits")
      .select("id, committed_at")
      .eq("repo_id", repoId)
      .eq("id", snapshot.commit_id)
      .maybeSingle();

    if (snapshotCommitError) {
      return NextResponse.json(
        { error: "Failed to resolve snapshot commit timestamp.", details: snapshotCommitError.message },
        { status: 500 },
      );
    }

    if (!snapshotCommit?.committed_at) {
      return NextResponse.json({ error: "Snapshot commit timestamp not found." }, { status: 404 });
    }

    const snapshotTimestamp = snapshotCommit.committed_at;

    const { data: commits, error: commitsError } = await supabase
      .from("commits")
      .select("id, committed_at")
      .eq("repo_id", repoId);

    if (commitsError) {
      return NextResponse.json(
        { error: "Failed to fetch commit timestamps.", details: commitsError.message },
        { status: 500 },
      );
    }

    const commitRows = (commits ?? []) as CommitRow[];
    const commitTimeById = new Map<string, string | null>(commitRows.map((c) => [c.id, c.committed_at]));

    const { data: edges, error: edgesError } = await supabase
      .from("graph_edges")
      .select("src_node_id, dst_node_id, type, valid_from_commit_id, valid_to_commit_id")
      .eq("repo_id", repoId);

    if (edgesError) {
      return NextResponse.json(
        { error: "Failed to fetch snapshot edges.", details: edgesError.message },
        { status: 500 },
      );
    }

    const edgeRows = (edges ?? []) as EdgeRow[];
    const activeEdges = edgeRows.filter((edge) =>
      isEdgeActiveAtSnapshot(edge, commitTimeById, snapshotTimestamp),
    );

    const nodeIds = Array.from(
      new Set([
        ...activeEdges.map((edge) => edge.src_node_id),
        ...activeEdges.map((edge) => edge.dst_node_id),
      ]),
    );

    const { data: nodes, error: nodesError } = await supabase
      .from("graph_nodes")
      .select("id, name, type")
      .eq("repo_id", repoId)
      .eq("is_deleted", false)
      .in("id", nodeIds);

    if (nodesError) {
      return NextResponse.json(
        { error: "Failed to fetch snapshot nodes.", details: nodesError.message },
        { status: 500 },
      );
    }

    const nodeRows = (nodes ?? []) as NodeRow[];

    return NextResponse.json(
      {
        nodes: nodeRows.map((node) => ({ id: node.id, name: node.name, type: node.type })),
        edges: activeEdges.map((edge) => ({
          src: edge.src_node_id,
          dst: edge.dst_node_id,
          type: edge.type,
        })),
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
