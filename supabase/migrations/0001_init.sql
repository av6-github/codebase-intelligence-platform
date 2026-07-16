-- === EXTENSIONS ===
create extension if not exists vector;
create extension if not exists pgcrypto;

-- === ENUMS (canonical names — used verbatim in both Python and TS code) ===
create type node_type as enum (
  'service','file','function','class','developer',
  'api_endpoint','database','technology','external_service'
);
create type edge_type as enum (
  'depends_on','calls','imports','owns','co_changes_with',
  'introduced_in','deprecated_in','references','authored_by',
  'reviewed_by','linked_to'
);
create type evidence_type as enum (
  'commit','pull_request','issue','discussion','rfc','release'
);
create type confidence_level as enum ('grounded','inferred','none');
create type question_type as enum (
  'why_created','why_adopted','why_migrated','why_redesigned',
  'business_flow_mapping','legacy_recovery'
);
create type job_status as enum ('queued','running','completed','failed');

-- === CORE ===
create table repos (
  id uuid primary key default gen_random_uuid(),
  github_owner text not null,
  github_repo text not null,
  default_branch text not null default 'main',
  clone_url text not null,
  created_at timestamptz not null default now(),
  unique(github_owner, github_repo)
);

create table ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  repo_id uuid not null references repos(id) on delete cascade,
  status job_status not null default 'queued',
  stage text, -- 'clone'|'parse'|'github_crawl'|'embed'|'snapshot'|'analytics'
  progress numeric default 0,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);

create table developers (
  id uuid primary key default gen_random_uuid(),
  repo_id uuid not null references repos(id) on delete cascade,
  username text,
  email text,
  display_name text,
  first_commit_at timestamptz,
  last_commit_at timestamptz,
  unique(repo_id, email)
);

create table commits (
  id uuid primary key default gen_random_uuid(),
  repo_id uuid not null references repos(id) on delete cascade,
  sha text not null,
  developer_id uuid references developers(id),
  message text,
  committed_at timestamptz not null,
  is_merge boolean default false,
  additions int, deletions int, files_changed int,
  unique(repo_id, sha)
);

-- === GRAPH ===
create table graph_nodes (
  id uuid primary key default gen_random_uuid(),
  repo_id uuid not null references repos(id) on delete cascade,
  type node_type not null,
  name text not null,
  path text,
  metadata jsonb default '{}',
  first_seen_commit_id uuid references commits(id),
  last_seen_commit_id uuid references commits(id),
  is_deleted boolean default false,
  created_at timestamptz not null default now()
);
create index idx_graph_nodes_repo_type on graph_nodes(repo_id, type);

create table graph_edges (
  id uuid primary key default gen_random_uuid(),
  repo_id uuid not null references repos(id) on delete cascade,
  src_node_id uuid not null references graph_nodes(id) on delete cascade,
  dst_node_id uuid not null references graph_nodes(id) on delete cascade,
  type edge_type not null,
  weight numeric default 1,
  metadata jsonb default '{}',
  valid_from_commit_id uuid references commits(id),
  valid_to_commit_id uuid references commits(id), -- null = still valid at HEAD
  created_at timestamptz not null default now()
);
create index idx_graph_edges_repo_src on graph_edges(repo_id, src_node_id);
create index idx_graph_edges_repo_dst on graph_edges(repo_id, dst_node_id);
create index idx_graph_edges_type on graph_edges(repo_id, type);

create table snapshots (
  id uuid primary key default gen_random_uuid(),
  repo_id uuid not null references repos(id) on delete cascade,
  commit_id uuid not null references commits(id),
  tag text,
  is_milestone boolean default false,
  node_count int, edge_count int,
  created_at timestamptz not null default now()
);
create index idx_snapshots_repo on snapshots(repo_id, created_at);

-- === EVIDENCE / GROUNDING ===
create table evidence_nodes (
  id uuid primary key default gen_random_uuid(),
  repo_id uuid not null references repos(id) on delete cascade,
  type evidence_type not null,
  external_id text not null, -- PR#, issue#, sha, release tag
  url text, title text, body_text text,
  author_developer_id uuid references developers(id),
  created_at_source timestamptz,
  linked_commit_id uuid references commits(id),
  metadata jsonb default '{}',
  unique(repo_id, type, external_id)
);
create index idx_evidence_repo_type on evidence_nodes(repo_id, type);

create table evidence_embeddings (
  id uuid primary key default gen_random_uuid(),
  evidence_node_id uuid not null references evidence_nodes(id) on delete cascade,
  chunk_index int not null default 0,
  chunk_text text not null,
  embedding vector(1536) not null,
  created_at timestamptz not null default now()
);
create index idx_evidence_embeddings_vec on evidence_embeddings
  using ivfflat (embedding vector_cosine_ops) with (lists=100);

create table node_evidence_links (
  id uuid primary key default gen_random_uuid(),
  node_id uuid not null references graph_nodes(id) on delete cascade,
  evidence_node_id uuid not null references evidence_nodes(id) on delete cascade,
  relevance numeric,
  unique(node_id, evidence_node_id)
);

-- === SYNTHESIS OUTPUTS (grounded, cached) ===
create table decisions (
  id uuid primary key default gen_random_uuid(),
  repo_id uuid not null references repos(id) on delete cascade,
  node_id uuid references graph_nodes(id),
  question_type question_type not null,
  summary text,
  confidence confidence_level not null default 'none',
  evidence_ids uuid[] default '{}',
  raw_llm_response jsonb,
  generated_at timestamptz not null default now()
);
create index idx_decisions_repo_node on decisions(repo_id, node_id);

create table business_flows (
  id uuid primary key default gen_random_uuid(),
  repo_id uuid not null references repos(id) on delete cascade,
  name text not null, description text,
  node_ids uuid[] default '{}',
  confidence confidence_level not null default 'inferred',
  evidence_ids uuid[] default '{}',
  generated_at timestamptz not null default now()
);

create table story_cache (
  id uuid primary key default gen_random_uuid(),
  repo_id uuid not null references repos(id) on delete cascade,
  content jsonb not null, -- [{title, narrative, evidence_ids, confidence}]
  generated_at timestamptz not null default now()
);

-- === DETERMINISTIC ANALYTICS (computed by Track A, no LLM) ===
create table ownership (
  id uuid primary key default gen_random_uuid(),
  node_id uuid not null references graph_nodes(id) on delete cascade,
  developer_id uuid not null references developers(id) on delete cascade,
  commit_count int not null default 0,
  last_commit_at timestamptz,
  ownership_pct numeric,
  unique(node_id, developer_id)
);

create table risk_scores (
  id uuid primary key default gen_random_uuid(),
  node_id uuid not null references graph_nodes(id) on delete cascade,
  score numeric not null,
  factors jsonb default '{}', -- {bus_factor, change_freq, dependency_fanin, ...}
  computed_at timestamptz not null default now(),
  unique(node_id)
);

create table growth_metrics (
  id uuid primary key default gen_random_uuid(),
  repo_id uuid not null references repos(id) on delete cascade,
  period_start date not null, period_end date not null,
  service_count int, contributor_count int, loc int,
  complexity_score numeric, velocity numeric,
  unique(repo_id, period_start, period_end)
);

-- === CONVERSATIONAL ===
create table chat_sessions (
  id uuid primary key default gen_random_uuid(),
  repo_id uuid not null references repos(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table chat_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references chat_sessions(id) on delete cascade,
  role text not null, -- 'user'|'assistant'
  content text not null,
  citations uuid[] default '{}', -- evidence_node ids
  created_at timestamptz not null default now()
);