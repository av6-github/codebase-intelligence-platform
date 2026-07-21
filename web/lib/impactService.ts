import "server-only";

import { supabase } from "./supabaseClient";

export interface ImpactResult {
  directly_affected: Array<{ node_id: string; name: string; type: string }>;
  transitively_affected: Array<{ node_id: string; name: string; type: string }>;
  risk_score: number;
}

export async function getNodeImpact(repoId: string, nodeId: string): Promise<ImpactResult> {
  const { data: edges, error: edgesError } = await supabase
    .from("graph_edges")
    .select("src_node_id, dst_node_id, type, weight")
    .eq("repo_id", repoId)
    .eq("src_node_id", nodeId)
    .is("valid_to_commit_id", null);

  if (edgesError) {
    throw new Error(edgesError.message);
  }

  const directIds = (edges ?? []).map((edge) => edge.dst_node_id);
  const transitives = new Map<string, { node_id: string; name: string; type: string }>();
  const directTargets = new Set<string>();

  for (const edge of edges ?? []) {
    directTargets.add(edge.dst_node_id);
  }

  if (directIds.length > 0) {
    const { data: secondHopEdges, error: secondHopError } = await supabase
      .from("graph_edges")
      .select("src_node_id, dst_node_id, type, weight")
      .eq("repo_id", repoId)
      .is("valid_to_commit_id", null)
      .in("src_node_id", directIds);

    if (secondHopError) {
      throw new Error(secondHopError.message);
    }

    const secondHopTargetIds = Array.from(
      new Set((secondHopEdges ?? []).map((edge) => edge.dst_node_id).filter(Boolean)),
    );

    if (secondHopTargetIds.length > 0) {
      const { data: targetNodes, error: targetNodesError } = await supabase
        .from("graph_nodes")
        .select("id, name, type")
        .eq("repo_id", repoId)
        .in("id", secondHopTargetIds);

      if (targetNodesError) {
        throw new Error(targetNodesError.message);
      }

      for (const metadata of targetNodes ?? []) {
        if (metadata.id === nodeId || directTargets.has(metadata.id)) {
          continue;
        }
        transitives.set(metadata.id, {
          node_id: metadata.id,
          name: metadata.name,
          type: metadata.type,
        });
      }
    }
  }

  const directTargetIds = Array.from(directTargets);
  let directTargetsForResponse: ImpactResult["directly_affected"] = [];

  if (directTargetIds.length > 0) {
    const { data: directNodes, error: directNodesError } = await supabase
      .from("graph_nodes")
      .select("id, name, type")
      .eq("repo_id", repoId)
      .in("id", directTargetIds);

    if (directNodesError) {
      throw new Error(directNodesError.message);
    }

    directTargetsForResponse = (directNodes ?? []).map((node) => ({
      node_id: node.id,
      name: node.name,
      type: node.type,
    }));
  }

  const { data: riskRows, error: riskError } = await supabase
    .from("risk_scores")
    .select("score")
    .eq("node_id", nodeId)
    .order("computed_at", { ascending: false })
    .limit(1);

  if (riskError) {
    throw new Error(riskError.message);
  }

  const riskScore =
    riskRows?.[0]?.score ??
    Math.min(1, directTargetsForResponse.length * 0.1 + transitives.size * 0.03);

  return {
    directly_affected: directTargetsForResponse,
    transitively_affected: Array.from(transitives.values()),
    risk_score: Number(riskScore.toFixed(2)),
  };
}
