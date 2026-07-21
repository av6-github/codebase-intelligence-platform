// web/lib/groundingSchema.ts
// Implements Build Spec §4 — the Grounding Standard enforcement
import "server-only";

import { embedText } from "./embeddings";
import { supabase } from "./supabaseClient";

export const GROUNDED_CLAIM_SYSTEM_PROMPT = `
You are analyzing a codebase. Only make a claim if it is supported by the provided evidence chunks.
Cite the evidence_node_id for every claim. If the evidence does not support a confident answer,
set confidence to 'inferred' or 'none' rather than guessing.

Return a JSON object matching this schema:
{
  "claims": [
    {
      "text": "string (the claim)",
      "evidence_node_ids": ["uuid", "uuid"],
      "confidence": "grounded" | "inferred" | "none"
    }
  ],
  "overall_confidence": "grounded" | "inferred" | "none"
}
`;

export const groundedClaimSchema = {
  type: "object",
  properties: {
    claims: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          evidence_node_ids: { type: "array", items: { type: "string" } },
          confidence: { type: "string", enum: ["grounded", "inferred", "none"] },
        },
        required: ["text", "evidence_node_ids", "confidence"],
      },
    },
    overall_confidence: { type: "string", enum: ["grounded", "inferred", "none"] },
  },
  required: ["claims", "overall_confidence"],
} as const;

export async function retrieveEvidence(
  repoId: string,
  question: string,
  matchCount: number = 8,
  minSimilarity: number = 0.72,
): Promise<Array<{ evidence_node_id: string; chunk_text: string; similarity: number }>> {
  const embedding = await embedText(question);

  const { data, error } = await supabase.rpc("match_evidence", {
    query_embedding: embedding,  // must be length-1536 number[]
    match_repo_id: repoId,
    match_count: matchCount,
    min_similarity: minSimilarity,
  });

  if (error) throw error;
  return data || [];
}

export function requiresLLM(evidence: Array<{ similarity: number }>): boolean {
  return evidence.length > 0;
}
