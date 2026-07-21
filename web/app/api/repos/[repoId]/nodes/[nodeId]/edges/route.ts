import { NextResponse } from "next/server";

import { supabase } from "@/lib/supabaseClient";
import { getNodeImpact } from "@/lib/impactService";
import { isValidUuid } from "@/lib/validateIds";

interface EdgeRow {
  src_node_id: string;
  dst_node_id: string;
  type: string;
  weight: number;
}

interface NeighborNodeRow {
  id: string;
  name: string;
  type: string;
}

function parseTypeFilter(typeParam: string | null) {
  if (!typeParam) {
    return null;
  }

  return typeParam
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ repoId: string; nodeId: string }> },
) {
  try {
    const { repoId, nodeId } = await params;
    const { searchParams } = new URL(request.url);
    const direction = searchParams.get("direction") ?? "out";
    const mode = searchParams.get("mode") ?? "default";
    const typeParam = searchParams.get("type");

    if (!isValidUuid(repoId)) {
      return NextResponse.json({ error: "A valid repoId is required." }, { status: 400 });
    }

    if (!isValidUuid(nodeId)) {
      return NextResponse.json({ error: "A valid nodeId is required." }, { status: 400 });
    }

    const typeFilter = parseTypeFilter(typeParam);

    const { data: node, error: nodeError } = await supabase
      .from("graph_nodes")
      .select("id, name, type")
      .eq("repo_id", repoId)
      .eq("id", nodeId)
      .maybeSingle();

    if (nodeError) {
      return NextResponse.json(
        { error: "Failed to lookup source node.", details: nodeError.message },
        { status: 500 },
      );
    }

    if (!node) {
      return NextResponse.json({ error: "Node not found." }, { status: 404 });
    }

    if (mode === "impact") {
      const impact = await getNodeImpact(repoId, nodeId);
      return NextResponse.json(impact, { status: 200 });
    }

    let edgesQuery = supabase
      .from("graph_edges")
      .select("src_node_id, dst_node_id, type, weight")
      .eq("repo_id", repoId)
      .is("valid_to_commit_id", null);

    if (direction === "in") {
      edgesQuery = edgesQuery.eq("dst_node_id", nodeId);
    } else {
      edgesQuery = edgesQuery.eq("src_node_id", nodeId);
    }

    if (typeFilter && typeFilter.length > 0) {
      edgesQuery = edgesQuery.in("type", typeFilter);
    }

    const { data: edges, error: edgesError } = await edgesQuery;
    if (edgesError) {
      return NextResponse.json(
        { error: "Failed to fetch node edges.", details: edgesError.message },
        { status: 500 },
      );
    }

    const edgeRows = (edges ?? []) as EdgeRow[];
    const mappedEdges = edgeRows.map((edge: EdgeRow) => {
      const neighborId = direction === "in" ? edge.src_node_id : edge.dst_node_id;
      return {
        node_id: neighborId,
        name: neighborId,
        type: "unknown",
        weight: edge.weight ?? 0,
      };
    });

    const nodeIdsToFetch = mappedEdges.map((edge: typeof mappedEdges[number]) => edge.node_id);
    if (nodeIdsToFetch.length > 0) {
      const { data: neighborNodes, error: neighborNodesError } = await supabase
        .from("graph_nodes")
        .select("id, name, type")
        .eq("repo_id", repoId)
        .in("id", nodeIdsToFetch);

      if (neighborNodesError) {
        return NextResponse.json(
          { error: "Failed to fetch neighboring node metadata.", details: neighborNodesError.message },
          { status: 500 },
        );
      }

      const neighborMap = new Map((neighborNodes ?? []).map((item: NeighborNodeRow) => [item.id, item]));
      for (const entry of mappedEdges) {
        const metadata = neighborMap.get(entry.node_id);
        if (metadata) {
          entry.name = metadata.name;
          entry.type = metadata.type;
        }
      }
    }

    return NextResponse.json(mappedEdges, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      { error: "Unexpected server error." },
      { status: 500 },
    );
  }
}
