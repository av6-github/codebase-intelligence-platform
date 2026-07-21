import { getRepositoryDashboard } from "./dashboardService";
import { getNodeImpact } from "./impactService";
import { supabase } from "./supabaseClient";
import { classifyQuery, runRetrievalRouter } from "./retrievalRouter";
import { isValidUuid } from "./validateIds";

export type SearchConfidence = "grounded" | "inferred" | "none";

export interface SearchCitation {
  evidence_node_id?: string;
  node_id?: string;
  url: string | null;
  title: string | null;
}

export interface SearchResult {
  answer: string;
  confidence: SearchConfidence;
  citations: SearchCitation[];
}

function normalizeText(value: string) {
  return value.toLowerCase().trim();
}

function routeIntent(query: string) {
  const normalized = normalizeText(query);

  if (/why|reason|because|purpose|rationale|motivation|decision|tradeoff|add(ed)?|introduced|adopt(ed)?/.test(normalized)) {
    return "why" as const;
  }

  if (/before|history|timeline|evolution|changed|introduced|deprecated|previous|past|older|legacy|snapshot|milestone|looked like/.test(normalized)) {
    return "historical" as const;
  }

  if (/remove|break|impact|dependency|depend|architecture|structure|component|service|database|api|topology|graph|connect|connected|depends|explain/.test(normalized)) {
    return "structural" as const;
  }

  return classifyQuery(query);
}

function buildContextSnippet(messages: Array<{ content: string }> = []) {
  if (messages.length === 0) {
    return "";
  }

  return `Conversation context:\n${messages
    .slice(-6)
    .map((message) => `- ${message.content}`)
    .join("\n")}`;
}

async function resolveEvidenceCitations(evidenceIds: string[]) {
  if (evidenceIds.length === 0) {
    return [] as SearchCitation[];
  }

  const { data, error } = await supabase
    .from("evidence_nodes")
    .select("id, type, url, title")
    .in("id", evidenceIds);

  if (error) {
    return [];
  }

  return (data ?? []).map((row) => ({
    evidence_node_id: row.id,
    url: row.url ?? null,
    title: row.title ?? row.type ?? "Evidence",
  }));
}

async function findNodeHint(repoId: string, query: string) {
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 2 && !/why|what|when|where|how|before|after|remove|break|explain|repository|engineer|looked|like|the|this|was|did|if|and|for|with|from/.test(token.toLowerCase()));

  const hint = tokens.slice(0, 3).join(" ");
  if (!hint) {
    return null;
  }

  const { data, error } = await supabase
    .from("graph_nodes")
    .select("id, name, type, path")
    .eq("repo_id", repoId)
    .eq("is_deleted", false);

  if (error || !data) {
    return null;
  }

  const normalizedHint = hint.toLowerCase();
  return (
    data.find((node) => {
      const haystack = [node.name, node.path, node.type].filter(Boolean).join(" ").toLowerCase();
      return haystack.includes(normalizedHint) || normalizedHint.includes(node.name.toLowerCase());
    }) ?? null
  );
}

async function getGraphContext(repoId: string) {
  const { data: nodes, error: nodesError } = await supabase
    .from("graph_nodes")
    .select("id, name, type")
    .eq("repo_id", repoId)
    .eq("is_deleted", false);

  if (nodesError || !nodes) {
    return { nodes: [], edges: [] };
  }

  const nodeIds = nodes.map((node) => node.id);
  const { data: edges, error: edgesError } = await supabase
    .from("graph_edges")
    .select("src_node_id, dst_node_id, type")
    .eq("repo_id", repoId)
    .in("src_node_id", nodeIds)
    .in("dst_node_id", nodeIds)
    .is("valid_to_commit_id", null);

  if (edgesError) {
    return { nodes, edges: [] };
  }

  return { nodes, edges: edges ?? [] };
}

async function getSnapshotContext(repoId: string) {
  const { data, error } = await supabase
    .from("snapshots")
    .select("id, commit_id, tag, is_milestone, created_at")
    .eq("repo_id", repoId)
    .order("created_at", { ascending: true });

  if (error || !data) {
    return [] as Array<{ id: string; commit_id: string | null; tag: string | null; is_milestone: boolean | null; created_at: string | null }>;
  }

  return data;
}

async function getDecisionContext(repoId: string) {
  const { data, error } = await supabase
    .from("decisions")
    .select("id, summary, confidence, evidence_ids")
    .eq("repo_id", repoId)
    .order("generated_at", { ascending: false })
    .limit(3);

  if (error || !data) {
    return [] as Array<{ summary: string; confidence: string; evidence_ids: string[] }>;
  }

  return data as Array<{ summary: string; confidence: string; evidence_ids: string[] }>;
}

export async function runRepoSearch(args: {
  repoId: string;
  query: string;
  contextMessages?: Array<{ content: string }>;
}): Promise<SearchResult> {
  const repoId = args.repoId.trim();
  const query = args.query.trim();
  const contextText = buildContextSnippet(args.contextMessages ?? []);

  if (!isValidUuid(repoId) || !query) {
    return {
      answer: "Please provide a repository question first.",
      confidence: "none",
      citations: [],
    };
  }

  const intent = routeIntent(`${query}\n${contextText}`);

  if (intent === "why") {
    const retrievalResult = await runRetrievalRouter({ repoId, query });
    const citations = await resolveEvidenceCitations(retrievalResult.evidence_ids);
    return {
      answer: retrievalResult.confidence === "none"
        ? "No recorded rationale found for this."
        : retrievalResult.summary,
      confidence: retrievalResult.confidence,
      citations: retrievalResult.confidence === "none" ? [] : citations,
    };
  }

  if (intent === "historical") {
    const snapshots = await getSnapshotContext(repoId);
    const nodeHint = await findNodeHint(repoId, query);
    const earliest = snapshots[0];
    const latestBeforeHint = snapshots.length > 1 ? snapshots[snapshots.length - 2] : earliest;

    const summary = nodeHint
      ? snapshots.length > 0
        ? `Before ${nodeHint.name} entered the current architecture, the repository had ${snapshots.length} recorded snapshots. The earliest milestone is ${earliest?.tag ?? earliest?.commit_id ?? "the first snapshot"}, and the state captured at ${latestBeforeHint?.tag ?? latestBeforeHint?.commit_id ?? "the prior snapshot"} reflects the architecture before recent ${nodeHint.name} changes.`
        : `No historical snapshots are available yet to describe the architecture before ${nodeHint.name}.`
      : snapshots.length > 0
        ? `The repository has ${snapshots.length} recorded snapshots. Recent milestones include ${snapshots
            .slice(-4)
            .map((snapshot) => snapshot.tag || snapshot.commit_id || "snapshot")
            .join(", ")}.`
        : "No historical snapshots are available for this repository yet.";

    return {
      answer: summary,
      confidence: snapshots.length > 0 ? "inferred" : "none",
      citations: nodeHint ? [{ node_id: nodeHint.id, url: null, title: nodeHint.name }] : [],
    };
  }

  if (intent === "structural") {
    const normalized = normalizeText(query);
    const nodeHint = await findNodeHint(repoId, query);
    const isRemovalQuestion = /remove|break|delete|drop|what happens|what would happen/.test(normalized);
    const isOverviewQuestion = /explain|overview|new engineer|onboard|walk me through/.test(normalized);

    if (isOverviewQuestion) {
      const dashboard = await getRepositoryDashboard(repoId);
      const graph = await getGraphContext(repoId);
      const decisions = await getDecisionContext(repoId);
      const citations: SearchCitation[] = graph.nodes.slice(0, 3).map((node) => ({
        node_id: node.id,
        url: null,
        title: node.name,
      }));

      const summary = [
        `This repository exposes ${dashboard.service_count} services and has ${dashboard.contributor_count} contributors.`,
        graph.nodes.length > 0 ? `The architecture graph contains ${graph.nodes.length} nodes and ${graph.edges.length} relationships.` : null,
        decisions.length > 0 ? `Recent decisions include: ${decisions.filter((d) => d.confidence !== "none").slice(0, 2).map((d) => d.summary).join(" ")}` : null,
      ].filter(Boolean).join(" ");

      return {
        answer: summary || "No repository overview is available yet.",
        confidence: summary ? "inferred" : "none",
        citations,
      };
    }

    if (nodeHint && isRemovalQuestion) {
      const impact = await getNodeImpact(repoId, nodeHint.id);
      const directNames = impact.directly_affected.map((item) => item.name);
      const transitiveNames = impact.transitively_affected.map((item) => item.name);

      return {
        answer: directNames.length > 0 || transitiveNames.length > 0
          ? `Removing ${nodeHint.name} would directly affect ${directNames.length > 0 ? directNames.join(", ") : "no immediate dependents"} and transitively affect ${transitiveNames.length > 0 ? transitiveNames.join(", ") : "no additional nodes"}. Estimated risk score: ${impact.risk_score.toFixed(2)}.`
          : `Removing ${nodeHint.name} appears to have no downstream dependents in the current graph.`,
        confidence: "inferred",
        citations: [
          { node_id: nodeHint.id, url: null, title: nodeHint.name },
          ...impact.directly_affected.slice(0, 3).map((item) => ({ node_id: item.node_id, url: null, title: item.name })),
        ],
      };
    }

    const graph = await getGraphContext(repoId);
    const citations: SearchCitation[] = [];

    if (nodeHint) {
      citations.push({
        node_id: nodeHint.id,
        url: null,
        title: nodeHint.name,
      });
    }

    const nodesByType = graph.nodes.reduce<Record<string, number>>((acc, node) => {
      acc[node.type] = (acc[node.type] ?? 0) + 1;
      return acc;
    }, {});

    const summary = nodeHint
      ? `${nodeHint.name} is connected to ${graph.edges.filter((edge) => edge.src_node_id === nodeHint.id || edge.dst_node_id === nodeHint.id).length} visible relationships in the current architecture graph.`
      : `The current architecture contains ${graph.nodes.length} nodes and ${graph.edges.length} relationships, grouped by ${Object.entries(nodesByType).map(([type, count]) => `${count} ${type}`).join(", ")}.`;

    return {
      answer: summary,
      confidence: graph.nodes.length > 0 ? "inferred" : "none",
      citations,
    };
  }

  const dashboard = await getRepositoryDashboard(repoId);
  const graph = await getGraphContext(repoId);
  const decisions = await getDecisionContext(repoId);
  const citations: SearchCitation[] = graph.nodes.slice(0, 3).map((node) => ({
    node_id: node.id,
    url: null,
    title: node.name,
  }));

  const summary = [
    `The repository currently has ${dashboard.service_count} services, ${dashboard.contributor_count} contributors, and the main languages are ${Object.entries(dashboard.languages).slice(0, 3).map(([name, value]) => `${name} (${value}%)`).join(", ")}.`,
    graph.nodes.length > 0 ? `Its architecture graph contains ${graph.nodes.length} nodes and ${graph.edges.length} relationships.` : null,
    decisions.length > 0 ? `The latest decisions describe ${decisions.filter((d) => d.confidence !== "none").slice(0, 2).map((decision) => decision.summary).join(" ")}` : null,
  ].filter(Boolean);

  return {
    answer: summary.join(" ") || "No repository overview is available yet.",
    confidence: summary.length > 0 ? "inferred" : "none",
    citations,
  };
}
