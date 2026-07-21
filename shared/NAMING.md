# shared/NAMING.md — Canonical Naming Reference (READ-ONLY after Phase 0)

> This file is the single source of truth for every enum value, table name, endpoint path, and env
> var used across BOTH tracks. If you are an agent working on Track A (`/ingestion`) or Track B
> (`/web`), do not rename, alias, restructure, or reinterpret anything below — copy these names
> verbatim into your code. If something you need isn't listed here, add it here first, in the same
> commit, before using it — don't invent a name in your own track's code that the other track can't see.

---

## Enum types (Postgres enums — use these exact string values in both Python and TypeScript)

```
node_type          = service | file | function | class | developer | api_endpoint | database | technology | external_service
edge_type          = depends_on | calls | imports | owns | co_changes_with | introduced_in | deprecated_in | references | authored_by | reviewed_by | linked_to
evidence_type       = commit | pull_request | issue | discussion | rfc | release
confidence_level    = grounded | inferred | none
question_type       = why_created | why_adopted | why_migrated | why_redesigned | business_flow_mapping | legacy_recovery
job_status          = queued | running | completed | failed
```

## Table names (snake_case, plural — Postgres/Supabase)

```
repos, ingestion_jobs, developers, commits, graph_nodes, graph_edges, snapshots,
evidence_nodes, evidence_embeddings, node_evidence_links, decisions, business_flows,
story_cache, ownership, risk_scores, growth_metrics, chat_sessions, chat_messages
```

## RPC function

```
match_evidence(query_embedding vector(1536), match_repo_id uuid, match_count int default 8, min_similarity float default 0.72)
  -> table(evidence_node_id uuid, chunk_text text, similarity float)
```

## API endpoint paths (all under /api, Track B implements as Next.js route handlers)

```
POST   /api/repos
GET    /api/repos/:repoId/ingestion-status
GET    /api/repos/:repoId/dashboard
GET    /api/repos/:repoId/graph
GET    /api/repos/:repoId/nodes/:nodeId
GET    /api/repos/:repoId/nodes/:nodeId/edges
GET    /api/repos/:repoId/nodes/:nodeId/circular-check
GET    /api/repos/:repoId/critical-systems
GET    /api/repos/:repoId/snapshots
GET    /api/repos/:repoId/snapshots/:snapshotId/graph
GET    /api/repos/:repoId/timeline/diff
GET    /api/repos/:repoId/technology-adoption
GET    /api/repos/:repoId/decisions
POST   /api/repos/:repoId/decisions/generate
GET    /api/repos/:repoId/legacy/:nodeId
GET    /api/repos/:repoId/business-flows
POST   /api/repos/:repoId/business-flows/generate
GET    /api/repos/:repoId/risk-center
GET    /api/repos/:repoId/developers
GET    /api/repos/:repoId/developers/:devId
GET    /api/repos/:repoId/bus-factor
POST   /api/repos/:repoId/search
POST   /api/repos/:repoId/chat
GET    /api/repos/:repoId/story
GET    /api/repos/:repoId/onboarding-path
GET    /api/repos/:repoId/health
GET    /api/repos/:repoId/growth-analytics
GET    /api/repos/:repoId/portal
```

## Env var names (identical across root/.env, ingestion/.env, web/.env.local)

```
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
SUPABASE_ANON_KEY
DATABASE_URL
LOCAL_EMBEDDING_MODEL        (default: sentence-transformers/all-MiniLM-L6-v2)
EMBEDDING_DIM                (default: 1536, pad local model vectors to this dimension)
GROQ_API_KEY
GROQ_CHAT_MODEL              (default: llama-3.1-8b-instant)
GITHUB_TOKEN
NEXT_PUBLIC_API_BASE_URL     (default: /api)
TARGET_REPO_OWNER
TARGET_REPO_NAME
TARGET_REPO_CLONE_URL
TARGET_REPO_DEFAULT_BRANCH   (default: main)
INGESTION_WORKDIR            (default: .ingestion-workdir)
```

## Task ID prefixes

```
A1-A9   = Track A (ingestion) tasks, defined in Codebase_Intelligence_Platform_Build_Spec.md §10
B1-B17  = Track B (web) tasks, defined in same doc
P0.x    = Phase 0 shared setup tasks
I1-I5   = Phase 2 integration tasks
X1-X5   = Phase 3 polish tasks
```

## Directory ownership (never cross these lines)

```
/ingestion  -> Track A only
/web        -> Track B only
/db/migrations -> append-only, either track, coordinate in same PR as any NAMING.md update
/shared     -> reference only, edited in Phase 0, treated as read-only after
```
