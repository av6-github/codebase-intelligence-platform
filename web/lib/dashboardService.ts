import "server-only";

import { supabase } from "./supabaseClient";

type GraphNode = {
  id: string;
  repo_id: string;
  type: string;
  name: string;
  path: string | null;
  metadata: Record<string, unknown> | null;
  is_deleted: boolean;
};

type RiskScoreRow = {
  id: string;
  node_id: string;
  score: number;
  factors: Record<string, unknown> | null;
  computed_at: string | null;
};

type CommitRow = {
  id: string;
  repo_id: string;
  message: string | null;
  committed_at: string | null;
};

function getLanguageFromNode(node: GraphNode) {
  const metadata = node.metadata ?? {};
  const metadataLanguage = typeof metadata.language === "string" ? metadata.language.trim() : "";

  if (metadataLanguage) {
    return metadataLanguage;
  }

  if (node.type === "file" && node.path) {
    const extension = node.path.split(".").pop()?.toLowerCase();
    if (extension) {
      return extension;
    }
  }

  return null;
}

function getTopFactor(factors: Record<string, unknown> | null | undefined) {
  if (!factors || typeof factors !== "object") {
    return null;
  }

  const entries = Object.entries(factors as Record<string, unknown>);
  if (entries.length === 0) {
    return null;
  }

  let bestKey: string | null = null;
  let bestValue = Number.NEGATIVE_INFINITY;

  for (const [key, value] of entries) {
    const numericValue = typeof value === "number" ? value : Number(value);
    if (Number.isFinite(numericValue) && numericValue > bestValue) {
      bestValue = numericValue;
      bestKey = key;
    }
  }

  return bestKey ?? entries[0][0];
}

function parseCommitPaths(message: string | null | undefined) {
  if (!message) {
    return [];
  }

  const matches = message.match(/[A-Za-z0-9_.\/-]+\.[A-Za-z0-9]+/g) ?? [];
  return matches.map((match) => match.toLowerCase());
}

export async function getRepositoryDashboard(repoId: string) {
  const { data: nodes, error: nodesError } = await supabase
    .from("graph_nodes")
    .select("id, repo_id, type, name, path, metadata, is_deleted")
    .eq("repo_id", repoId)
    .eq("is_deleted", false);

  if (nodesError) {
    throw new Error(nodesError.message);
  }

  const nodeRows = (nodes as GraphNode[] | null) ?? [];
  const nodeMap = new Map(nodeRows.map((node) => [node.id, node]));

  const languageCounts: Record<string, number> = {};
  for (const node of nodeRows) {
    const language = getLanguageFromNode(node);
    if (!language) {
      continue;
    }

    languageCounts[language] = (languageCounts[language] ?? 0) + 1;
  }

  const totalLanguages = Object.values(languageCounts).reduce((sum, count) => sum + count, 0);
  const languages = Object.fromEntries(
    Object.entries(languageCounts)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([language, count]) => [language, Number(((count / Math.max(totalLanguages, 1)) * 100).toFixed(1))]),
  );

  const { count: contributorCount, error: contributorError } = await supabase
    .from("developers")
    .select("id", { count: "exact", head: true })
    .eq("repo_id", repoId);

  if (contributorError) {
    throw new Error(contributorError.message);
  }

  const nodeIds = nodeRows.map((node) => node.id);
  const { data: riskScores, error: riskScoresError } = await supabase
    .from("risk_scores")
    .select("id, node_id, score, factors, computed_at")
    .in("node_id", nodeIds)
    .order("score", { ascending: false })
    .limit(10);

  if (riskScoresError) {
    throw new Error(riskScoresError.message);
  }

  const criticalSystems = (riskScores as RiskScoreRow[] | null ?? [])
    .slice(0, 5)
    .map((risk) => {
      const node = nodeMap.get(risk.node_id);
      return {
        node_id: risk.node_id,
        name: node?.name ?? "Unknown node",
        score: risk.score,
      };
    });

  const riskIndicators = (riskScores as RiskScoreRow[] | null ?? [])
    .slice(0, 5)
    .map((risk) => {
      const node = nodeMap.get(risk.node_id);
      return {
        node_id: risk.node_id,
        name: node?.name ?? "Unknown node",
        score: risk.score,
        top_factor: getTopFactor(risk.factors),
      };
    });

  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const { data: recentCommits, error: commitsError } = await supabase
    .from("commits")
    .select("id, repo_id, message, committed_at")
    .eq("repo_id", repoId)
    .gte("committed_at", ninetyDaysAgo)
    .order("committed_at", { ascending: false });

  if (commitsError) {
    throw new Error(commitsError.message);
  }

  const commitCounts = new Map<string, number>();
  for (const commit of (recentCommits as CommitRow[] | null) ?? []) {
    const paths = parseCommitPaths(commit.message);
    if (paths.length === 0) {
      continue;
    }

    for (const node of nodeRows) {
      const nodeTokens = [node.name, node.path].filter(Boolean) as string[];
      const match = nodeTokens.some((token) => {
        const normalized = token.toLowerCase();
        return paths.some((path) => normalized.includes(path) || path.includes(normalized));
      });

      if (match) {
        commitCounts.set(node.id, (commitCounts.get(node.id) ?? 0) + 1);
      }
    }
  }

  const activeDevelopmentAreas = Array.from(commitCounts.entries())
    .map(([nodeId, recentCommitCount]) => {
      const node = nodeMap.get(nodeId);
      return {
        node_id: nodeId,
        name: node?.name ?? "Unknown node",
        recent_commit_count: recentCommitCount,
      };
    })
    .sort((left, right) => right.recent_commit_count - left.recent_commit_count)
    .slice(0, 5);

  return {
    languages,
    service_count: nodeRows.filter((node) => node.type === "service").length,
    contributor_count: contributorCount ?? 0,
    critical_systems: criticalSystems,
    risk_indicators: riskIndicators,
    active_development_areas: activeDevelopmentAreas,
  };
}
