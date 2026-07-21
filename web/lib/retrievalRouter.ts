// web/lib/retrievalRouter.ts
// Classifies user queries and routes to the appropriate data source.
// Uses local embeddings (all-MiniLM-L6-v2, 384→1536 zero-padded) and Groq for LLM.
import "server-only";

import { supabase } from "./supabaseClient";
import { groundedClaimSchema } from "./groundingSchema";
import { callGroqStructured } from "./groqClient";
import { embedText } from "./embeddings";

export type QueryClassification = "structural" | "historical" | "why" | "open_ended";

export interface RetrievedEvidenceRow {
  evidence_node_id: string;
  chunk_text: string;
  similarity: number;
}

export interface GroundedClaimPayload {
  claims: Array<{
    text: string;
    evidence_node_ids: string[];
    confidence: "grounded" | "inferred" | "none";
  }>;
  overall_confidence: "grounded" | "inferred" | "none";
}

export interface RetrievalRouterResult {
  confidence: "grounded" | "inferred" | "none";
  summary: string;
  evidence_ids: string[];
  data?: GroundedClaimPayload;
}

const GROUNDED_CLAIM_SYSTEM_PROMPT = `
You are analyzing a codebase. Only make a claim if it is supported by the provided evidence chunks.
Cite the evidence_node_id for every claim. If the evidence does not support a confident answer,
set confidence to 'inferred' or 'none' rather than guessing.

Return a JSON object matching this exact schema:
{
  "claims": [
    {
      "text": "the claim text",
      "evidence_node_ids": ["uuid1", "uuid2"],
      "confidence": "grounded"
    }
  ],
  "overall_confidence": "grounded"
}

Valid confidence values: "grounded", "inferred", "none"
`;

function normalizeText(value: string) {
  return value.toLowerCase().trim();
}

export function classifyQuery(query: string): QueryClassification {
  const normalized = normalizeText(query);

  if (/what|which|where|how|architecture|components|service|api|database|dependency|structure|topology/.test(normalized)) {
    return "structural";
  }

  if (/when|history|timeline|before|after|evolution|changed|introduced|deprecated|past|previous/.test(normalized)) {
    return "historical";
  }

  if (/why|reason|because|purpose|rationale|motivation|decision|tradeoff|impact/.test(normalized)) {
    return "why";
  }

  return "open_ended";
}

async function callMatchEvidence(queryEmbedding: number[], repoId: string | number, matchCount: number) {
  const { data, error } = await supabase.rpc("match_evidence", {
    query_embedding: queryEmbedding,
    match_repo_id: String(repoId),
    match_count: matchCount,
    min_similarity: 0.72,
  });

  if (error) {
    throw error;
  }

  return (data as RetrievedEvidenceRow[] | null) ?? [];
}

function buildEvidenceContext(rows: RetrievedEvidenceRow[]) {
  return rows
    .map((row) => `Evidence ${row.evidence_node_id}: ${row.chunk_text}`)
    .join("\n\n");
}

export async function runRetrievalRouter(args: {
  repoId: string | number;
  nodeId?: string | null;
  query?: string | null;
}): Promise<RetrievalRouterResult> {
  const repoId = String(args.repoId ?? "").trim();
  const nodeId = args.nodeId?.trim();
  const queryText = args.query?.trim() ?? "";

  if (!repoId) {
    return {
      confidence: "none",
      summary: "No recorded rationale found for this.",
      evidence_ids: [],
    };
  }

  const entityText = nodeId ? `Node ${nodeId}` : queryText;
  const queryForEmbedding = entityText || "repository context";
  const queryEmbedding = await embedText(queryForEmbedding);
  const evidenceRows = await callMatchEvidence(queryEmbedding, repoId, 8);

  if (evidenceRows.length === 0) {
    return {
      confidence: "none",
      summary: "No recorded rationale found for this.",
      evidence_ids: [],
    };
  }

  const evidenceContext = buildEvidenceContext(evidenceRows);

  const parsed = await callGroqStructured(
    GROUNDED_CLAIM_SYSTEM_PROMPT,
    `Question: ${queryText || entityText}\n\nEvidence chunks:\n${evidenceContext}`,
  ) as GroundedClaimPayload;

  const evidenceIds = Array.from(new Set(parsed.claims.flatMap((claim) => claim.evidence_node_ids))) ?? [];
  return {
    confidence: parsed.overall_confidence ?? "none",
    summary: parsed.claims.map((claim) => claim.text).join(" ") || "No recorded rationale found for this.",
    evidence_ids: evidenceIds,
    data: parsed,
  };
}
