import "server-only";

import { supabase } from "./supabaseClient";

function parseTypeFilter(typeParam: string | null) {
  if (!typeParam) {
    return null;
  }

  return typeParam
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export async function getRepositoryGraph(
  repoId: string,
  options?: { snapshot?: string | null; type?: string | null },
) {
  const typeFilter = parseTypeFilter(options?.type ?? null);

  let nodesQuery = supabase
    .from("graph_nodes")
    .select("id, name, type")
    .eq("repo_id", repoId)
    .eq("is_deleted", false);

  if (typeFilter && typeFilter.length > 0) {
    nodesQuery = nodesQuery.in("type", typeFilter);
  }

  const { data: nodes, error: nodesError } = await nodesQuery;
  if (nodesError) {
    throw new Error(nodesError.message);
  }

  const nodeIds = (nodes ?? []).map((node) => node.id);
  let edgesQuery = supabase
    .from("graph_edges")
    .select("src_node_id, dst_node_id, type")
    .eq("repo_id", repoId)
    .in("src_node_id", nodeIds)
    .in("dst_node_id", nodeIds);

  if (options?.snapshot === "latest") {
    edgesQuery = edgesQuery.is("valid_to_commit_id", null);
  }

  const { data: edges, error: edgesError } = await edgesQuery;
  if (edgesError) {
    throw new Error(edgesError.message);
  }

  return {
    nodes: (nodes ?? []).map((node) => ({ id: node.id, name: node.name, type: node.type })),
    edges: (edges ?? []).map((edge) => ({
      src: edge.src_node_id,
      dst: edge.dst_node_id,
      type: edge.type,
    })),
  };
}

export async function getArchitectureSummary(repoId: string) {
  const graph = await getRepositoryGraph(repoId, { snapshot: "latest" });

  return {
    node_count: graph.nodes.length,
    edge_count: graph.edges.length,
    node_types: Object.entries(
      graph.nodes.reduce<Record<string, number>>((acc, node) => {
        acc[node.type] = (acc[node.type] ?? 0) + 1;
        return acc;
      }, {}),
    ).map(([type, count]) => ({ type, count })),
  };
}
