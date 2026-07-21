// web/lib/types.ts
// Every enum value below matches db/migrations/0001_init.sql exactly
// DO NOT rename, add, or remove values without a DB migration

export type NodeType =
  | "service" | "file" | "function" | "class" | "developer"
  | "api_endpoint" | "database" | "technology" | "external_service";

export type EdgeType =
  | "depends_on" | "calls" | "imports" | "owns" | "co_changes_with"
  | "introduced_in" | "deprecated_in" | "references"
  | "authored_by" | "reviewed_by" | "linked_to";

export type EvidenceType =
  | "commit" | "pull_request" | "issue" | "discussion" | "rfc" | "release";

export type ConfidenceLevel = "grounded" | "inferred" | "none";

export type QuestionType =
  | "why_created" | "why_adopted" | "why_migrated" | "why_redesigned"
  | "business_flow_mapping" | "legacy_recovery";

export type JobStatus = "queued" | "running" | "completed" | "failed";

// ── API response shapes ──────────────────────────────────────────────────────

export interface Repo {
  id: string;
  github_owner: string;
  github_repo: string;
  default_branch: string;
  clone_url: string;
  created_at: string;
}

export interface IngestionJob {
  id: string;
  repo_id: string;
  status: JobStatus;
  stage: string | null;
  progress: number;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface GraphNode {
  id: string;
  type: NodeType;
  name: string;
  path: string | null;
  metadata: Record<string, any>;
  is_deleted: boolean;
}

export interface GraphEdge {
  id: string;
  src_node_id: string;
  dst_node_id: string;
  type: EdgeType;
  weight: number;
  metadata: Record<string, any>;
}

export interface DashboardData {
  languages: Record<string, number>;
  service_count: number;
  contributor_count: number;
  critical_systems: Array<{ node_id: string; name: string; score: number }>;
  risk_indicators: Array<{ node_id: string; name: string; score: number; top_factor: string }>;
}

export interface Decision {
  id: string;
  node_id: string | null;
  question_type: QuestionType;
  summary: string | null;
  confidence: ConfidenceLevel;
  evidence_ids: string[];
  evidence?: Array<{ url: string; title: string; type: EvidenceType }>;
  generated_at: string;
}

export interface SnapshotsResponse {
  id: string;
  commit_id: string;
  tag: string | null;
  is_milestone: boolean;
  node_count: number;
  edge_count: number;
  created_at: string;
}

export interface GroundedClaim {
  claims: Array<{
    text: string;
    evidence_node_ids: string[];
    confidence: ConfidenceLevel;
  }>;
  overall_confidence: ConfidenceLevel;
}
