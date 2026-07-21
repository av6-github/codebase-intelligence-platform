# Codebase Intelligence Platform — Build Specification (v1)

> HOW TO USE THIS DOC: This is the single source of truth for implementation. All names, types, table names, endpoint paths, and env vars defined here are CANONICAL — do not rename, alias, or restructure them in any track/task/agent session. If a section conflicts with earlier conversation, THIS DOC WINS. Two engineers (TRACK A, TRACK B) build in parallel from Phase 1 onward, isolated by directory ownership, integrating only through the shared Postgres/Supabase schema — never through direct code imports across tracks.

---

## 0. Tech Stack Lock (no substitutions)

```
DB              = Supabase (Postgres 15 + pgvector)
INGESTION (Track A) = Python 3.11
  - pygit2            (git clone/walk, local, no API)
  - tree-sitter + tree-sitter-languages (code parsing)
  - gql / httpx        (GitHub GraphQL client)
  - openai (python sdk)
  - supabase-py + psycopg2 (db writes)
API + FRONTEND (Track B) = Node.js 20 + TypeScript
  - Next.js 14 (App Router) — serves BOTH the API routes and the UI
  - @supabase/supabase-js
  - openai (node sdk)
  - Tailwind CSS + shadcn/ui
  - react-force-graph (or cytoscape.js) for graph viz
  - recharts (timelines/analytics charts)
EMBEDDING MODEL = text-embedding-3-small (1536 dims)
CHAT/SYNTHESIS MODEL = configurable via OPENAI_CHAT_MODEL env var (default: gpt-4.1)
```

Rationale locked from prior discussion: Postgres+pgvector does double duty as graph store AND vector store — one database, no extra services. Ingestion is a standalone Python pipeline, decoupled from the web app via the DB itself (see §9 job-queue pattern) — this is what lets Track A and Track B build simultaneously with zero HTTP coupling.

---

## 1. Supabase Setup (do this FIRST, before any track starts — Phase 0, either engineer)

```
STEP 1: Create project at supabase.com -> note PROJECT_URL, ANON_KEY, SERVICE_ROLE_KEY, DIRECT DB CONNECTION STRING (Settings > Database).
STEP 2: Install Supabase CLI: `npm install -g supabase`
STEP 3: `supabase init` at repo root -> creates /supabase folder (rename usage to /db per §8 structure, or configure CLI config.toml to point migrations at /db/migrations)
STEP 4: `supabase link --project-ref <ref>`
STEP 5: In Supabase SQL Editor (or via CLI migration), enable extensions:
        create extension if not exists vector;
        create extension if not exists pgcrypto;
STEP 6: Create migration file db/migrations/0001_init.sql with FULL schema from §2 below.
STEP 7: Apply: `supabase db push` (or paste SQL directly into SQL Editor for speed).
STEP 8: Create the match_evidence() RPC function from §3 (separate migration db/migrations/0002_functions.sql).
STEP 9: Disable Row Level Security on all tables for this build (single trusted backend model — no direct client DB access, everything goes through Next.js API routes which hold SERVICE_ROLE_KEY server-side only). Explicitly:
        alter table <each_table> disable row level security;
        (This is a deliberate scope simplification — do not spend build time on RLS policies.)
STEP 10: Copy keys into env files per §10. NEVER expose SERVICE_ROLE_KEY to frontend/client code — it is used only in: (a) ingestion (Python), (b) Next.js server-side API route handlers.
STEP 11: Both engineers pull the same SUPABASE_URL / keys — this is the shared state that makes parallel work possible without merge conflicts.
```

---

## 2. Database Schema (canonical — apply exactly as written)

```sql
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
```

---

## 3. Vector Search RPC (Supabase function, called by Track B)

```sql
create or replace function match_evidence(
  query_embedding vector(1536),
  match_repo_id uuid,
  match_count int default 8,
  min_similarity float default 0.72
) returns table (
  evidence_node_id uuid,
  chunk_text text,
  similarity float
) language sql stable as $$
  select ee.evidence_node_id, ee.chunk_text,
         1 - (ee.embedding <=> query_embedding) as similarity
  from evidence_embeddings ee
  join evidence_nodes en on en.id = ee.evidence_node_id
  where en.repo_id = match_repo_id
    and 1 - (ee.embedding <=> query_embedding) >= min_similarity
  order by ee.embedding <=> query_embedding
  limit match_count;
$$;
```

`min_similarity` threshold is the mechanical trigger for the Grounding Standard: if `match_evidence` returns zero rows, the caller MUST skip the LLM synthesis call and write `confidence='none', summary='No recorded rationale found'` directly — never call the LLM on empty evidence.

---

## 4. The Grounding Standard — Enforcement Spec

Applies to: Decision Intelligence, Legacy Recovery, Business Flow Explorer, Story Mode, Conversational Assistant.

```
FLOW (identical for every grounded feature):
1. Resolve target entity -> get node_id (or free-text query for chat/search).
2. Embed the question/entity via OPENAI_EMBEDDING_MODEL.
3. Call match_evidence(embedding, repo_id, match_count=8, min_similarity=0.72).
4. IF result set empty:
     -> write confidence='none', summary='No recorded rationale found for this.'
     -> DO NOT call chat model. STOP.
5. ELSE:
     -> call chat model with structured output schema (below), passing retrieved
        evidence chunks (with their evidence_node_id) as context.
     -> model MUST cite evidence_node_ids it used per claim.
     -> if model returns overall_confidence='none' anyway, respect it as-is.
6. Persist result to `decisions` / `business_flows` / `story_cache` table (cache — do not re-generate on every request; regenerate only on explicit refresh or new ingestion).
```

**Structured output JSON schema (OpenAI `response_format: json_schema`), name: `grounded_claim`:**

```json
{
  "type": "object",
  "properties": {
    "claims": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "text": { "type": "string" },
          "evidence_node_ids": { "type": "array", "items": { "type": "string" } },
          "confidence": { "type": "string", "enum": ["grounded", "inferred", "none"] }
        },
        "required": ["text", "evidence_node_ids", "confidence"]
      }
    },
    "overall_confidence": { "type": "string", "enum": ["grounded", "inferred", "none"] }
  },
  "required": ["claims", "overall_confidence"]
}
```

System prompt rule (verbatim, use in every grounded call): *"Only make a claim if it is supported by the provided evidence chunks. Cite the evidence_node_id for every claim. If the evidence does not support a confident answer, set confidence to 'inferred' or 'none' rather than guessing."*

---

## 5. Repository / Folder Structure (canonical — do not deviate)

```
codebase-intel/
  db/
    migrations/
      0001_init.sql          <- §2 schema, applied once in Phase 0
      0002_functions.sql     <- §3 RPC, applied once in Phase 0
      000N_*.sql              <- any later migration: NEW numbered file only, never edit 0001/0002
  ingestion/                  <- TRACK A OWNS EXCLUSIVELY. Track B never edits this dir.
    src/
      config.py               (env loading)
      db_client.py             (supabase-py + psycopg2 connection, shared within ingestion only)
      clone.py                 (A1)
      commit_walker.py         (A1)
      code_parser/             (A2 — one file per language grammar wrapper)
      dependency_parser.py     (A3)
      github_crawler.py        (A4)
      evidence_embedder.py     (A5)
      snapshot_builder.py      (A6)
      analytics/
        cochange.py            (A7)
        bus_factor.py          (A7)
        risk_scoring.py        (A7)
        critical_system_scoring.py (A7)
        growth_metrics.py      (A7)
      job_worker.py            (A9 — polls ingestion_jobs table)
      pipeline.py               (orchestrator calling A1-A7 in order)
    requirements.txt
  web/                         <- TRACK B OWNS EXCLUSIVELY. Track A never edits this dir.
    app/
      api/repos/[repoId]/...   (route handlers, one subfolder per endpoint group — see §6)
      (page routes, one per feature — see §7)
    components/
      graph/                   (Interactive Knowledge Graph viz)
      timeline/                (scrubber, milestone view)
      dashboard/
      chat/
    lib/
      supabaseClient.ts         (server-only, uses SERVICE_ROLE_KEY)
      openaiClient.ts
      retrievalRouter.ts         (B8 — query classification for search/chat)
      groundingSchema.ts         (mirrors §4 JSON schema in TS)
      types.ts                   (mirrors §2 enums as TS union types — MUST match exactly)
    package.json
  shared/
    NAMING.md                  <- copy of §2 enum values + §6 endpoint paths, frozen in Phase 0, read-only after
  docs/
    this-file.md
```

**Conflict-avoidance rule:** Track A only ever writes inside `/ingestion`. Track B only ever writes inside `/web`. `/db/migrations` is append-only (new files, never edits to existing ones) and touched by whichever track needs a schema change, coordinated via `/shared/NAMING.md` update in the same PR. This structurally prevents merge conflicts — two people never touch the same file.

---

## 6. API Contract (Track B implements all of these as Next.js route handlers under `web/app/api/`)

```
INGESTION CONTROL
POST   /api/repos                          body:{owner,repo}            -> creates repos row + ingestion_jobs row (status=queued). Does NOT run ingestion — Track A's job_worker.py polls and picks it up.
GET    /api/repos/:repoId/ingestion-status                              -> latest ingestion_jobs row

DASHBOARD  (Feature: Repository Intelligence Dashboard)
GET    /api/repos/:repoId/dashboard                                     -> aggregate stats (languages, service_count, contributor_count, critical_systems[], health indicators)

ARCHITECTURE / DEPENDENCY  (Features: Architecture Explorer, Dependency Explorer, Critical System Identification)
GET    /api/repos/:repoId/graph?snapshot=latest|<commit_sha>&type=      -> nodes[] + edges[]
GET    /api/repos/:repoId/nodes/:nodeId                                 -> node detail + metadata
GET    /api/repos/:repoId/nodes/:nodeId/edges?direction=in|out&type=    -> dependency list
GET    /api/repos/:repoId/nodes/:nodeId/circular-check                  -> boolean + cycle path if found
GET    /api/repos/:repoId/critical-systems                              -> ranked nodes by centrality/business score

TIMELINE / HISTORY  (Features: Evolution Timeline & Historical Snapshots, Technology Adoption Explorer)
GET    /api/repos/:repoId/snapshots                                     -> list of snapshots (milestones flagged)
GET    /api/repos/:repoId/snapshots/:snapshotId/graph                   -> full graph at that point in time
GET    /api/repos/:repoId/timeline/diff?from=<commit>&to=<commit>       -> nodes/edges added/removed/changed
GET    /api/repos/:repoId/technology-adoption                          -> technology nodes with introduced_in/deprecated_in history

DECISIONS  (Feature: Decision Intelligence)
GET    /api/repos/:repoId/decisions?nodeId=&questionType=               -> cached decisions (generate on-demand if missing, per §4 flow)
POST   /api/repos/:repoId/decisions/generate  body:{nodeId,questionType}-> force-regenerate

LEGACY  (Feature: Legacy System Understanding & Knowledge Recovery)
GET    /api/repos/:repoId/legacy/:nodeId                                -> reconstruction + recovery bundle (uses decisions + business_flows + graph, all grounded)

BUSINESS FLOWS  (Feature: Business Flow Explorer)
GET    /api/repos/:repoId/business-flows                                -> cached list
POST   /api/repos/:repoId/business-flows/generate                       -> per §4 grounded flow, confidence-labeled

RISK  (Feature: Risk Center)
GET    /api/repos/:repoId/risk-center                                   -> risk_scores joined with node info, ranked

DEVELOPER INTELLIGENCE  (Features: Developer Intelligence, Bus Factor Analysis)
GET    /api/repos/:repoId/developers                                    -> list + expertise areas
GET    /api/repos/:repoId/developers/:devId                             -> owned nodes, activity
GET    /api/repos/:repoId/bus-factor                                    -> nodes with single-owner / low-bus-factor flags

SEARCH / CHAT  (Features: Repository Search, Conversational Repository Assistant)
POST   /api/repos/:repoId/search           body:{query}                 -> routed answer + citations (single-shot, uses retrievalRouter)
POST   /api/repos/:repoId/chat             body:{sessionId?,message}    -> creates/continues chat_sessions + chat_messages, same router, follow-up aware

STORY / ONBOARDING  (Features: Repository Story Mode, AI Onboarding Mode)
GET    /api/repos/:repoId/story                                         -> cached story_cache, generate if missing
GET    /api/repos/:repoId/onboarding-path                                -> generated learning path (graph-based ordering + story context, no separate table — computed on request from graph+decisions)

HEALTH / GROWTH  (Features: Repository Health Monitoring, Growth Analytics)
GET    /api/repos/:repoId/health                                        -> rule-based indicators computed from growth_metrics + risk_scores
GET    /api/repos/:repoId/growth-analytics                              -> growth_metrics time series

PORTAL  (Feature: Project Knowledge Portal — aggregation only, no new data)
GET    /api/repos/:repoId/portal                                        -> bundled summary linking out to the above (nav/aggregation payload only)
```

---

## 7. Feature -> Implementation Map (all 21 features + portal — nothing omitted)

```
FEATURE                                   TIER  OWNER  DB TABLES USED                              ENDPOINT(S)                              FRONTEND ROUTE
Repository Intelligence Dashboard         T2    B      graph_nodes, growth_metrics, risk_scores      GET /dashboard                          /repos/[id]
Architecture Explorer                     T1    A+B    graph_nodes, graph_edges                      GET /graph                              /repos/[id]/architecture
Dependency Explorer                       T1    A+B    graph_edges                                   GET /nodes/:id/edges, /circular-check   /repos/[id]/dependencies
Evolution Timeline & Historical Snapshots T1    A+B    snapshots, graph_nodes, graph_edges            GET /snapshots, /snapshots/:id/graph    /repos/[id]/timeline
Decision Intelligence                     T1    A+B    decisions, evidence_nodes                      GET/POST /decisions                     /repos/[id]/decisions
Change Impact Analysis                    T1    A+B    graph_edges                                    GET /nodes/:id/edges (impact mode)      /repos/[id]/impact
Risk Center                               T2    A+B    risk_scores                                    GET /risk-center                        /repos/[id]/risk
Business Flow Explorer                    T2    A+B    business_flows, evidence_nodes                 GET/POST /business-flows                /repos/[id]/business-flows
Developer Intelligence                    T1    A+B    developers, ownership                          GET /developers                         /repos/[id]/developers
Bus Factor Analysis                       T1    A+B    ownership, risk_scores                         GET /bus-factor                         /repos/[id]/bus-factor
Repository Search                         T2    B      evidence_embeddings (via match_evidence)       POST /search                            /repos/[id]/search
Conversational Repository Assistant       T2    B      chat_sessions, chat_messages                   POST /chat                              /repos/[id]/chat
Interactive Knowledge Graph               T2    B      graph_nodes, graph_edges                       GET /graph                              /repos/[id]/graph (visual)
Repository Health Monitoring              T3    A+B    growth_metrics, risk_scores                    GET /health                             /repos/[id]/health
Continuous Living Documentation           T3    A+B    all (aggregates other features)                 GET /portal + feature endpoints          /repos/[id]/docs
Legacy System Understanding & Recovery    T1    A+B    decisions, business_flows, graph_nodes         GET /legacy/:nodeId                      /repos/[id]/legacy/[nodeId]
AI Onboarding Mode                        T3    B      graph_nodes, decisions, story_cache            GET /onboarding-path                    /repos/[id]/onboarding
Growth Analytics                          T2    A+B    growth_metrics                                  GET /growth-analytics                   /repos/[id]/growth
Critical System Identification            T1    A+B    graph_nodes, graph_edges                        GET /critical-systems                   /repos/[id]/critical-systems
Technology Adoption Explorer              T1    A+B    graph_nodes (type=technology)                   GET /technology-adoption                /repos/[id]/technology
Repository Story Mode                     T3    A+B    story_cache, evidence_nodes                      GET /story                              /repos/[id]/story
Project Knowledge Portal (agg. layer)     —     B      (none new)                                      GET /portal                              /repos/[id] (home/nav)
```

`OWNER = A+B` means: Track A computes/populates the underlying data (graph/analytics/evidence), Track B builds the endpoint + UI consuming it. Neither track blocks the other past Phase 1 because Track B builds against the schema directly with seed data (§9) before Track A's real pipeline is done.

---

## 7.1 Feature Functional Specs (WHAT each feature actually does — read before building its endpoint/UI)

> Each block: PURPOSE (why it exists) / USER SEES (concrete UI content) / EXAMPLE (a real input->output pair) / NOTES (grounding, edge cases, non-goals). Endpoint + table names match §6/§7 exactly — do not re-derive.

```
### Repository Intelligence Dashboard
PURPOSE   First screen after ingestion completes. Answers "what am I looking at" in <5 seconds.
USER SEES languages breakdown (pie/bar), service_count, contributor_count, list of critical_systems
          (top 5 nodes by score), 3-5 risk_indicators (from risk_scores), active development areas
          (nodes with highest recent commit frequency).
EXAMPLE   GET /dashboard -> {languages:{Go:62%,TS:31%,...}, service_count:14, contributor_count:812,
          critical_systems:[{node_id,name,score}], risk_indicators:[{node_id,name,score,top_factor}]}
NOTES     Pure aggregation query, NO LLM call. Must load fast — this is the landing page.

### Architecture Explorer
PURPOSE   Understand CURRENT structure — what services exist and how they connect right now.
USER SEES a filterable graph (services/APIs/DBs/external integrations only, functions/files hidden by
          default) with a sidebar showing selected node's direct connections.
EXAMPLE   GET /graph?snapshot=latest&type=service -> nodes:[{id,name,type:'service'}], edges:[{src,dst,type:'depends_on'}]
NOTES     Always queries at snapshot=latest (HEAD). This is the "today" view — Evolution Timeline is the "over time" view. Don't merge them.

### Dependency Explorer
PURPOSE   Answer "what breaks if I touch this" and "what does this rely on" for one specific node.
USER SEES incoming deps list, outgoing deps list, a circular-dependency warning banner if applicable,
          and a "critical dependency" flag if the node has unusually high fan-in.
EXAMPLE   GET /nodes/:id/edges?direction=in -> [{src_node_id,name,type:'calls',weight}]
          GET /nodes/:id/circular-check -> {has_cycle:true, path:[nodeA,nodeB,nodeC,nodeA]}
NOTES     weight on graph_edges = call/import frequency, used to distinguish load-bearing deps from incidental ones.

### Evolution Timeline & Historical Snapshots
PURPOSE   Answer "how did we get here" — browse milestones, then drop into any point in time and see
          the FULL graph as it existed then (not just a text diff).
USER SEES a horizontal timeline with milestone markers (tagged releases + detected large refactors),
          a scrubber; selecting a point loads that snapshot's full graph via /snapshots/:id/graph.
EXAMPLE   GET /snapshots -> [{id,commit_id,tag:'v2.0.0',is_milestone:true,created_at}]
          GET /snapshots/:id/graph -> same shape as /graph but frozen at that commit
NOTES     is_milestone=true for tagged releases OR commits where diff shape indicates a large refactor
          (heuristic in A7). Do not require this feature to look "continuous" — it is explicitly a
          browsable set of discrete points in time, not a live monitor.

### Decision Intelligence
PURPOSE   Answer "why does this exist / why was it built this way" WITH real citations, never a guess
          dressed as fact. This is the product's core differentiator — build it exactly per §4.
USER SEES a card per decision: one-paragraph summary, confidence badge (grounded/inferred/none),
          and a list of clickable evidence links (PR/issue/commit URLs). If confidence='none', the
          card says "No recorded rationale found" and shows nothing invented.
EXAMPLE   GET /decisions?nodeId=X&questionType=why_adopted ->
          {summary:"Redis was introduced to cache session lookups after latency complaints in #4821",
           confidence:'grounded', evidence_ids:[uuid1,uuid2], evidence:[{url,title,type:'issue'}]}
NOTES     MUST follow §4 flow exactly — no exceptions, no "the LLM seemed confident so we skipped the check."

### Change Impact Analysis
PURPOSE   Before making a change, show what else will be affected.
USER SEES user picks a node (file/function/service), sees ranked list of affected nodes (direct +
          1-2 hop transitive), affected API endpoints, and a risk score for the change.
EXAMPLE   GET /nodes/:id/edges?direction=out (impact mode: traverse 2 hops, not just 1)
          -> {directly_affected:[...], transitively_affected:[...], risk_score:0.72}
NOTES     Same graph_edges table as Dependency Explorer, different traversal depth (impact = outgoing,
          multi-hop; dependency explorer = both directions, 1-hop by default).

### Risk Center
PURPOSE   Centralized view of "what should we be worried about" across the whole repo.
USER SEES ranked table: node, risk score, top contributing factor (ownership concentration / high
          change frequency / high fan-in / low test coverage proxy), sortable/filterable.
EXAMPLE   GET /risk-center -> [{node_id,name,score,factors:{bus_factor:1,change_freq:'high',fanin:23}}]
NOTES     Pure read of risk_scores (computed by A7). No LLM call.

### Business Flow Explorer
PURPOSE   Map a named user-facing outcome (checkout, password reset, etc.) to the actual code that
          implements it.
USER SEES a list of detected flows, each expandable into the ordered set of nodes (services/files/
          endpoints) involved, each flow tagged with a confidence badge.
EXAMPLE   POST /business-flows/generate -> {name:"Checkout Flow", node_ids:[...], confidence:'inferred',
          description:"Inferred from route naming (/api/checkout/*) and integration test suite
          checkout_test.go; no explicit design doc found."}
NOTES     confidence defaults to 'inferred' (per §4) unless evidence_nodes explicitly discuss the flow
          by name — most repos will not have written docs per business flow, and that's expected, not a bug.

### Developer Intelligence
PURPOSE   Understand who knows what in the codebase.
USER SEES per-developer profile: nodes they own/co-own, expertise areas (inferred from ownership
          concentration by node type/path prefix), recent activity.
EXAMPLE   GET /developers/:devId -> {display_name, owned_nodes:[...], expertise_areas:['auth','payments']}
NOTES     expertise_areas = simple heuristic: top-3 path-prefix clusters by ownership_pct, no LLM needed.

### Bus Factor Analysis
PURPOSE   Flag knowledge bottlenecks — code only one person understands.
USER SEES flagged node list where a single developer holds >80% ownership_pct, sorted by risk_scores.score.
EXAMPLE   GET /bus-factor -> [{node_id,name,sole_owner:{dev_id,name},ownership_pct:0.94}]
NOTES     Pure query over `ownership` table, no LLM call.

### Repository Search
PURPOSE   One-shot natural-language question -> grounded answer, no conversation state.
USER SEES search bar; results show a synthesized answer plus source citations, same shape as Decision
          Intelligence but query-driven instead of node-driven.
EXAMPLE   POST /search {query:"where is authentication implemented?"} ->
          {answer:"...", confidence:'grounded', citations:[{node or evidence, url}]}
NOTES     Routes through retrievalRouter.ts: classify query as structural (-> graph query) vs
          historical (-> timeline query) vs "why" (-> evidence retrieval + §4 flow) vs open-ended (hybrid).

### Conversational Repository Assistant
PURPOSE   Same as Search but stateful — supports follow-ups referencing prior turns.
USER SEES standard chat UI; each assistant message renders inline citation chips.
EXAMPLE   POST /chat {sessionId, message:"why though?"} -> uses chat_messages history for context,
          re-runs retrievalRouter with conversation context appended to the query embedding input.
NOTES     Persist every turn to chat_messages including citations array, so citation UI (X3) has data to render.

### Interactive Knowledge Graph
PURPOSE   Visual backbone — most other features are this same graph, filtered/colored differently.
USER SEES full force-directed or hierarchical graph, node type = shape/icon, edge type = line style,
          click node -> side panel with tabs (overview / dependencies / decisions / ownership / risk),
          each tab just calls the corresponding endpoint already defined above for that node.
EXAMPLE   GET /graph (no type filter) -> full nodes[]+edges[] for React graph component.
NOTES     Build this component so it's REUSABLE — Architecture Explorer, Risk Center (colored by score),
          and Critical System Identification are this same component with different node filters/colors, not separate implementations.

### Repository Health Monitoring
PURPOSE   Longer-term "is this project in good shape" view.
USER SEES trend lines (growth_metrics over time) + current indicators (doc coverage proxy, dependency
          growth rate, contributor activity trend).
EXAMPLE   GET /health -> {trends:{complexity:[...], contributors:[...]}, indicators:{doc_coverage:'low'}}
NOTES     Computed from growth_metrics + risk_scores, single point-in-time computation (see Evolution
          Timeline notes re: not claiming live/continuous monitoring within a single ingestion run).

### Continuous Living Documentation
PURPOSE   The "docs" surface of the product — reads as generated documentation, not as a dashboard.
USER SEES prose-rendered pages (architecture doc, API doc, service doc) assembled FROM the other
          features' already-grounded data (Architecture Explorer + Decision Intelligence + Business
          Flows), not a separate generation pipeline.
EXAMPLE   GET /portal assembles: architecture summary (from /graph) + decisions (from /decisions) +
          business flows (from /business-flows) into doc-styled sections.
NOTES     Do NOT build a separate LLM pipeline for this — it is a presentation layer over existing
          grounded outputs. Building it separately would duplicate the grounding work and risk drift.

### Legacy System Understanding & Knowledge Recovery
PURPOSE   Same as Decision Intelligence + Business Flow Explorer, but explicitly framed for old/
          under-documented parts of the repo (nodes with sparse evidence_nodes, no recent commits by
          current active developers, or flagged by risk_scores as "orphaned").
USER SEES a "legacy node" detail page: reconstructed purpose (from Decision Intelligence), reconstructed
          business relevance (from Business Flow Explorer), ownership history (even if all owners are
          inactive), and an explicit "confidence: low / evidence sparse" banner when applicable.
EXAMPLE   GET /legacy/:nodeId -> {reconstruction:{...from decisions...}, flows:[...], former_owners:[...],
          overall_confidence:'inferred'}
NOTES     This is a COMPOSITE VIEW over decisions + business_flows + ownership, not new synthesis logic.

### AI Onboarding Mode
PURPOSE   Turn the graph + decisions into a suggested reading order for a new developer.
USER SEES ordered list of nodes to explore first with a one-line reason each, grouped into steps.
EXAMPLE   GET /onboarding-path -> {steps:[{order:1,node_id,reason:"Entry point service, most-called API"}]}
NOTES     Ordering heuristic: start from Critical System Identification's top nodes, then walk outward
          by dependency graph. Reasons can reference decisions/story_cache text but should stay short (1 line).

### Growth Analytics
PURPOSE   Quantify repo evolution over time.
USER SEES line/bar charts: service count over time, contributor count over time, complexity trend,
          velocity trend (commits/week).
EXAMPLE   GET /growth-analytics -> {series:[{period_start,period_end,service_count,contributor_count,...}]}
NOTES     Pure query over growth_metrics, no LLM call.

### Critical System Identification
PURPOSE   Rank nodes by importance so users/risk features know where to focus.
USER SEES ranked list with score breakdown (dependency centrality + usage frequency + optional
          business-impact boost if the node appears in a business_flows entry).
EXAMPLE   GET /critical-systems -> [{node_id,name,score,breakdown:{centrality:0.8,usage:0.6,business_impact:0.9}}]
NOTES     Centrality computed in A7 (graph algorithm, e.g. weighted in-degree / PageRank-style over graph_edges).

### Technology Adoption Explorer
PURPOSE   Track the stack's evolution — what got introduced, what got replaced, and (if evidenced) why.
USER SEES timeline of technology-type nodes with introduced_in/deprecated_in commit markers, and a
          link into Decision Intelligence for "why was X adopted" on each.
EXAMPLE   GET /technology-adoption -> [{node_id,name:'Redis',introduced_at,deprecated_at:null,
          decision_available:true}]
NOTES     decision_available flag just checks whether a `decisions` row exists for that node — clicking
          it navigates to the existing Decision Intelligence view, not a new synthesis path.

### Repository Story Mode
PURPOSE   Human-readable narrative of the repo's history, for a general/newcomer audience.
USER SEES a linear "story" — origin, major milestones, growth, key architectural turns, framed as
          readable prose, each beat linking back to its evidence (per §4 grounding note in this feature's row).
EXAMPLE   GET /story -> {content:[{title:"The Monolith Era", narrative:"...", evidence_ids:[...],
          confidence:'grounded'}]}
NOTES     Built from the SAME decisions/evidence data as Decision Intelligence and Evolution Timeline —
          this feature is a narrative re-rendering, not a new fact-finding pass. Cache in story_cache,
          regenerate only on request.

### Project Knowledge Portal
PURPOSE   Home/nav shell — not a feature with its own data, a landing aggregation of everything above.
USER SEES entry points into every other feature, plus the dashboard summary inline.
EXAMPLE   GET /portal -> {dashboard:{...}, quick_links:[...]}
NOTES     Build LAST. If this doesn't exist, every feature is still independently reachable via its own route.
```

---

## 8. Env Vars (canonical names — identical across both tracks' `.env` files)

```
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_ANON_KEY=
DATABASE_URL=                      # direct Postgres conn string, used by ingestion (psycopg2)
OPENAI_API_KEY=
OPENAI_EMBEDDING_MODEL=text-embedding-3-small
OPENAI_CHAT_MODEL=gpt-4.1
GITHUB_TOKEN=                      # PAT, repo:read scope, used only by ingestion/github_crawler.py
NEXT_PUBLIC_API_BASE_URL=/api      # web app internal
```

---

## 9. Integration Pattern (how Track A and Track B connect without ever calling each other's code)

```
Track B's POST /api/repos inserts rows into `repos` + `ingestion_jobs` (status='queued'). That's it — no HTTP call to Track A's code.
Track A's job_worker.py runs as an independent long-lived process (`python -m ingestion.src.job_worker`), polling:
  SELECT * FROM ingestion_jobs WHERE status='queued' ORDER BY created_at LIMIT 1
  -> sets status='running', runs pipeline.py stages (A1..A7 in order), updates `stage`/`progress` as it goes
  -> sets status='completed' or 'failed'+error on finish.
Track B polls GET /api/repos/:repoId/ingestion-status to show progress in the UI.
The database is the ONLY integration surface. This is why the two tracks can be built in fully separate agentic chat sessions with zero shared runtime context — they only need to agree on the schema in §2, which is frozen in Phase 0.
```

---

## 10. Phases & Task Breakdown (2 engineers, parallel branches)

### PHASE 0 — Foundation (either engineer, ~1 sitting, MUST finish before Phase 1 starts)

```
ID   TASK                                                          OUTPUT FILES
P0.1 Supabase project created, schema applied (§1, §2, §3)         db/migrations/0001_init.sql, 0002_functions.sql
P0.2 Repo scaffold created per §5 structure                        full folder tree, empty package.json/requirements.txt
P0.3 shared/NAMING.md written (copy of §2 enums + §6 endpoint list) shared/NAMING.md
P0.4 .env.example committed with all §8 vars (no real secrets)     .env.example (root), ingestion/.env.example, web/.env.example
P0.5 Both engineers confirm local access to same Supabase project  (no file — verification step)
```
**Branch:** `main` directly, or `setup/phase-0` merged before any track branch opens.

### PHASE 1 — Parallel Build (Track A and Track B work simultaneously, separate branches)

**TRACK A branch: `track-a/ingestion`** (only touches `/ingestion`)

```
ID   TASK                                        DEPENDS ON     FILES
A1   Git clone + commit walker                   P0             ingestion/src/clone.py, commit_walker.py
     -> populates: commits, developers
A2   Code structure parser (tree-sitter)          A1             ingestion/src/code_parser/*
     -> populates: graph_nodes(file/function/class/service), graph_edges(imports/calls)
A3   Dependency manifest parser                   A1             ingestion/src/dependency_parser.py
     -> populates: graph_nodes(technology), graph_edges(depends_on)
A4   GitHub GraphQL crawler                       P0             ingestion/src/github_crawler.py
     -> populates: evidence_nodes(pull_request/issue/discussion/release), linked_commit_id
A5   Evidence embedder                            A4             ingestion/src/evidence_embedder.py
     -> populates: evidence_embeddings (chunk + OpenAI embed)
A6   Snapshot builder                             A2,A3          ingestion/src/snapshot_builder.py
     -> populates: snapshots, graph_edges valid_from/valid_to ranges
A7   Deterministic analytics                      A1,A2,A3,A6    ingestion/src/analytics/*
     -> populates: ownership, risk_scores, growth_metrics, co-change edges, critical-system scores in graph_nodes.metadata
A8   node_evidence_links builder                  A2,A4,A5       ingestion/src/pipeline.py (linking step)
     -> populates: node_evidence_links (relevance-scored, via embedding similarity between node context and evidence)
A9   Job worker + orchestrator                    A1-A8          ingestion/src/job_worker.py, pipeline.py
     -> polls ingestion_jobs, runs stages in order A1->A2/A3(parallel)->A4->A5->A6->A7->A8, updates status
```

**TRACK B branch: `track-b/web`** (only touches `/web`)

```
ID    TASK                                              DEPENDS ON   FILES
B1    Next.js scaffold + Supabase server client          P0           web/lib/supabaseClient.ts, web/app/layout.tsx
B2    Seed script (fake data matching §2 schema exactly) P0           web/scripts/seed.ts (run manually, NOT part of app runtime)
      -> lets B build every endpoint/UI before A's pipeline is real
B3    Repos + ingestion-status endpoints               B1           web/app/api/repos/route.ts, .../ingestion-status/route.ts
B4    Dashboard endpoint + page                         B1,B2        .../dashboard/route.ts, components/dashboard/*
B5    Graph endpoint + Interactive Knowledge Graph UI   B1,B2        .../graph/route.ts, components/graph/*
      (serves: Architecture Explorer, Interactive Knowledge Graph, Critical System Identification)
B6    Dependency endpoints + UI                         B5           .../nodes/[nodeId]/edges/route.ts, .../circular-check/route.ts
B7    Timeline endpoints + scrubber UI                  B5           .../snapshots/route.ts, components/timeline/*
      (serves: Evolution Timeline & Historical Snapshots, Technology Adoption Explorer)
B8    groundingSchema.ts + retrievalRouter.ts            B1           web/lib/groundingSchema.ts, retrievalRouter.ts
      -> implements §4 flow exactly (match_evidence RPC call, threshold check, structured-output call)
B9    Decisions endpoint + UI                            B8           .../decisions/route.ts
B10   Business Flows endpoint + UI                       B8           .../business-flows/route.ts
B11   Legacy endpoint + UI                                B8,B9,B10    .../legacy/[nodeId]/route.ts
B12   Risk Center endpoint + UI                           B1,B2        .../risk-center/route.ts
B13   Developer Intelligence + Bus Factor endpoints/UI    B1,B2        .../developers/route.ts, .../bus-factor/route.ts
B14   Search + Chat endpoints/UI                          B8           .../search/route.ts, .../chat/route.ts, components/chat/*
B15   Story Mode + Onboarding endpoints/UI                B8,B9        .../story/route.ts, .../onboarding-path/route.ts
B16   Health + Growth Analytics endpoints/UI               B1,B2        .../health/route.ts, .../growth-analytics/route.ts
B17   Portal (home/nav aggregation page)                   B4-B16       .../portal/route.ts, app/repos/[id]/page.tsx
```

Track B works entirely against `B2` seed data until Track A's pipeline is producing real rows — because both write to the exact same tables, no code changes are needed to switch from seed data to real data.

### PHASE 2 — Integration (both engineers, short shared session)

```
ID    TASK
I1    Run Track A pipeline end-to-end against one real target repo; verify row counts in every table.
I2    Point Track B UI at the real repo_id; walk every route in §6, confirm no schema mismatches.
I3    Tune match_evidence min_similarity threshold against real embedding results (§3).
I4    Verify Grounding Standard: confirm at least one feature correctly returns confidence='none' on a low-evidence node, and at least one returns 'grounded' with real citations.
I5    Merge track-a/ingestion and track-b/web into main.
```

### PHASE 3 — Polish (either/both)

```
ID    TASK
X1    Loading + empty states on every frontend route.
X2    Error handling on every API route (try/catch -> proper HTTP status + message).
X3    Citation UI: every grounded claim in the UI must render its evidence_node_ids as clickable links to source URLs.
X4    Confidence badges (grounded/inferred/none) visible wherever a decision/business_flow/story claim is shown.
X5    job_worker.py resilience: retry on transient GitHub/OpenAI API errors, respect GitHub rate-limit headers.
```

---

## 11. Git Workflow

```
main                    <- protected, only Phase 0 setup + PR merges land here
setup/phase-0           <- Phase 0 work, merge first
track-a/ingestion        <- ALL of Track A's Phase 1 work, one branch, incremental commits per task ID (A1, A2, ...)
track-b/web               <- ALL of Track B's Phase 1 work, one branch, incremental commits per task ID (B1, B2, ...)
integration/phase-2       <- Phase 2 work, both engineers, merged from both branches
Rule: never touch a file outside your own directory (/ingestion for A, /web for B). If a schema change is
needed mid-build, add a NEW migration file (000N_*.sql) and update shared/NAMING.md in the same commit,
then message the other engineer — do not edit 0001_init.sql after Phase 0 is merged.
```

---

## 12. Definition of Done

```
Phase 0 done  = migrations applied, both engineers can query Supabase and see the empty schema.
Phase 1 done  = Track A: pipeline runs on a real repo and populates every table in §2 without errors.
                Track B: every endpoint in §6 returns valid JSON against seed data, every route in §7 renders.
Phase 2 done  = Track B UI shows real data end-to-end for one real target repo; I1-I5 checklist passed.
Phase 3 done  = X1-X5 checklist passed; every one of the 21 features + portal is reachable from the UI and returns non-error, evidence-labeled output.
```
