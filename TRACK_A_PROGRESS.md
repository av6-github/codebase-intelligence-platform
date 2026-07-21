# Track A Progress Handoff

Last updated: 2026-07-20

This file is the resume point for Track A. If another LLM or engineer continues the work, read this file before reading code.

## End Objective

Build the Track A ingestion/data pipeline for the Codebase Intelligence Platform hackathon MVP.

The product goal is:

> Turn a codebase into a living system that explains what it is, why it became this way, and what happens if you change it.

Track A is responsible for producing the data that lets Track B build the UI/API features:

- Dashboard: needs `repos`, `commits`, `developers`, `graph_nodes`, `risk_scores`
- Architecture Explorer: needs `graph_nodes`, `graph_edges`
- Change Impact Analysis: needs `graph_edges`, `risk_scores`
- Evolution Timeline: needs `snapshots`, historical graph metadata
- Decision Intelligence: needs `evidence_nodes`, `evidence_embeddings`, `node_evidence_links`
- Chat/Living Docs: consume the same graph/evidence/decision data through Track B

## Scope Rules

- Track A owns `/ingestion`.
- Track B owns `/web`.
- Supabase schema is already created and must be treated as canonical.
- Do not rename tables, enums, env vars, endpoint names, or folder structure unless `shared/NAMING.md` is updated intentionally.
- The DB is the integration surface between Track A and Track B.
- `.ingestion-workdir/` is local clone/cache output and must not be committed.

## AI Provider Change

Original spec used OpenAI for embeddings and chat. The user has no OpenAI budget, so the MVP was changed:

- Embeddings: local `sentence-transformers/all-MiniLM-L6-v2`
- Stored vector dimension: still `vector(1536)` in Supabase
- Padding rule: local 384-dim embeddings must be zero-padded to 1536 before insert/query
- Chat/synthesis: Groq, Track B responsibility
- Recommended Groq model: `llama-3.1-8b-instant`

Important: Track B must use the same embedding model and same 1536 padding rule when embedding questions before calling `match_evidence()`.

## Current Task Status

| Task | Status | Owner | Notes |
|---|---|---|---|
| Env/model update | Completed | Track A/shared | Updated env examples and naming for local embeddings + Groq. |
| A1 Git clone + commit walker | Completed | Track A | User confirmed `repos`, `commits`, and `developers` populate. |
| A2 Code structure parser | Completed | Track A | Populates service/file/function/class nodes and owns/imports/calls edges. |
| A3 Dependency manifest parser | Completed | Track A | Populates technology nodes and depends_on edges from pip/js/docker manifests. |
| A4 GitHub GraphQL crawler | Completed | Track A | Fetches issues/PRs/releases via REST API, discussions via GraphQL. Populates `evidence_nodes`. |
| A5 Evidence embedder | Completed | Track A | Chunks evidence_nodes, embeds via sentence-transformers, pads to 1536, populates `evidence_embeddings`. |
| A6 Snapshot builder | Pending | Track A | Populate `snapshots` and validity ranges for graph history. |
| A7 Deterministic analytics | Completed | Track A | Computes ownership, risk_scores, critical-system metadata, co_changes_with edges. |
| A8 Node-evidence linker | Completed | Track A | Embeds graph nodes, calls match_evidence RPC, populates `node_evidence_links`. |
| A9 Job worker + pipeline | Completed | Track A | Polling worker + pipeline orchestrator that chains A1→A8 and updates job status. |

## Files Changed So Far

Shared/env:

- `.env`
- `shared/ingestion.env.example`
- `shared/web.env.example`
- `shared/NAMING.md`
- `.gitignore`

Track A:

- `ingestion/requirements.txt`
- `ingestion/src/__init__.py`
- `ingestion/src/config.py`
- `ingestion/src/db_client.py`
- `ingestion/src/clone.py`
- `ingestion/src/commit_walker.py`
- `ingestion/src/code_parser/__init__.py`
- `ingestion/src/code_parser/structure_parser.py`
- `ingestion/src/dependency_parser.py`
- `ingestion/src/github_crawler.py`

Unrelated existing file:

- `sample.md` is untracked and was not touched by this work.

## Completed Implementation Details

### Env Update

Replaced OpenAI env variables in shared examples with:

```txt
LOCAL_EMBEDDING_MODEL=sentence-transformers/all-MiniLM-L6-v2
EMBEDDING_DIM=1536
GROQ_API_KEY=
GROQ_CHAT_MODEL=llama-3.1-8b-instant
```

Added Track A repo inputs:

```txt
TARGET_REPO_OWNER=
TARGET_REPO_NAME=
TARGET_REPO_CLONE_URL=
TARGET_REPO_DEFAULT_BRANCH=main
INGESTION_WORKDIR=.ingestion-workdir
```

### A1: Git Clone + Commit Walker

Implemented:

- `ingestion/src/config.py`
  - Loads `.env`, `ingestion/.env`, and `ingestion/.env.local`
  - Has fallback env parser if `python-dotenv` is unavailable
  - Exposes `Settings`

- `ingestion/src/db_client.py`
  - Postgres connection helper
  - Repo fetch/upsert helpers
  - Developer upsert
  - Commit upsert
  - Graph helper methods used later by A2

- `ingestion/src/clone.py`
  - Computes local checkout path
  - Clones or opens repo
  - Fetches origin
  - Checks out default branch

- `ingestion/src/commit_walker.py`
  - Walks commits oldest to newest
  - Extracts author name/email, commit message, timestamp, merge flag
  - Computes additions/deletions/files changed from git diff stats
  - Upserts `developers`
  - Upserts `commits`
  - CLI entry point: `python -m ingestion.src.commit_walker`

User confirmed A1 worked because `repos`, `commits`, and `developers` were being populated.

### A2: Code Structure Parser

Implemented:

- `ingestion/src/code_parser/structure_parser.py`

Current behavior:

- Finds code files under the cloned repo
- Ignores `.git`, `node_modules`, venvs, build dirs, caches, etc.
- Parses Python via `ast`
- Parses JS/TS conservatively via regex
- Creates `service` nodes using top-level directory heuristic
- Creates `file` nodes for code files
- Creates `function` and `class` nodes
- Creates `owns` edges:
  - service -> file
  - file -> function/class
- Creates `imports` edges when local imports can be resolved to another parsed file
- Creates `calls` edges for same-file function calls
- Uses one DB connection plus preloaded node/edge caches to avoid the very slow first version

Important caveats:

- A2 is intentionally MVP-pragmatic, not a perfect compiler.
- Python import resolution supports nested package roots like `backend/app`.
- JS/TS parsing is heuristic, not tree-sitter yet.
- `imports` only links local files, not external packages. External packages belong in A3 as `technology` nodes.
- `calls` currently only links same-file calls when the called function/class was parsed in that file.

## Tests Run

General compile:

```bash
ingestion/venv/bin/python -m compileall ingestion/src
```

Passed.

A1 DB smoke:

```bash
ingestion/venv/bin/python - <<'PY'
from ingestion.src.config import Settings
from ingestion.src.db_client import Database
s = Settings.load()
db = Database.from_settings(s)
with db.connect() as conn:
    with conn.cursor() as cur:
        cur.execute("select count(*) from repos")
        print("repos_count:", cur.fetchone()[0])
PY
```

User got:

```txt
repos_count: 0
```

Then user ran A1 and confirmed tables were being populated.

A2 run used:

```bash
ingestion/venv/bin/python -m ingestion.src.code_parser.structure_parser \
  --owner fastapi \
  --repo full-stack-fastapi-template
```

Final A2 output:

```txt
A2 complete:
  services: 5
  files: 142
  functions: 453
  classes: 31
  owns_edges: 142
  imports_edges: 75
  calls_edges: 249
```

DB verification after A2:

```txt
nodes
('service', 5)
('file', 142)
('function', 430)
('class', 31)

edges
('calls', 202)
('imports', 75)
('owns', 603)
```

Difference between run counts and DB counts is expected because DB stores unique node/edge rows and the run counter counts parsed observations.

## How To Re-Test Completed Work

### Test A1

Run against a chosen repo:

```bash
ingestion/venv/bin/python -m ingestion.src.commit_walker \
  --owner OWNER \
  --repo REPO \
  --clone-url https://github.com/OWNER/REPO.git \
  --default-branch main \
  --refresh
```

Verify in Supabase:

```sql
select count(*) from repos;
select count(*) from developers;
select count(*) from commits;

select sha, message, additions, deletions, files_changed
from commits
order by committed_at desc
limit 5;
```

### Test A2

Run:

```bash
ingestion/venv/bin/python -m ingestion.src.code_parser.structure_parser \
  --owner OWNER \
  --repo REPO
```

Verify in Supabase:

```sql
select type, count(*)
from graph_nodes
group by type
order by type;

select type, count(*)
from graph_edges
group by type
order by type;

select type, name, path
from graph_nodes
where type in ('service', 'file', 'function', 'class')
limit 20;

select gn1.type as src_type, gn1.name as src, ge.type as edge, gn2.type as dst_type, gn2.name as dst
from graph_edges ge
join graph_nodes gn1 on gn1.id = ge.src_node_id
join graph_nodes gn2 on gn2.id = ge.dst_node_id
limit 20;
```

### A3: Dependency Manifest Parser

Implemented:

- `ingestion/src/dependency_parser.py`

Supported manifest types:

- Python: `requirements.txt`, `pyproject.toml`
- Node.js: `package.json`
- Docker: `docker-compose.yml`, `docker-compose.yaml`, `compose.yaml`, `compose.yml`, `Dockerfile`, `dockerfile`

Current behavior:

1. Finds all manifest files under the cloned repo (respecting IGNORED_DIRS).
2. Preloads existing `service` nodes from DB (same heuristic as A2).
3. Parses each manifest and creates `technology` nodes with metadata:
   - `source_file`: path to manifest relative to checkout
   - `version`: extracted version string (package.json only currently)
   - `dependency_group`: "dependencies", "devDependencies", "peerDependencies", "dev", "image", "base_image", "optional"
   - `raw`: raw manifest line
4. Creates `depends_on` edges linking the service (top-level dir) → technology node.
5. Uses the same `GraphWriter` cache from A2 for deduplication.
6. CLI entry point: `python -m ingestion.src.dependency_parser`

Parsing details:

- `requirements.txt`: regex-based, extracts package name before version specifier
- `pyproject.toml`: section-based TOML scraper for `[project]`, `[tool.poetry.dependencies]`, `[tool.poetry.dev-dependencies]`, `[project.optional-dependencies]`
- `package.json`: JSON parse for `dependencies`, `devDependencies`, `peerDependencies`
- `docker-compose*.yml` / `compose*.yml`: regex scrape for `image:` lines
- `Dockerfile` / `dockerfile`: regex scrape for `FROM` lines

Caveats:

- `pyproject.toml` parsing is a simple TOML scraper, not a full TOML parser. It handles `[project]` dependencies format but may miss some edge cases.
- `poetry.lock`, `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml` are NOT parsed (lockfile parsing deferred).
- `bun.lockb` is a binary format and not supported.
- `Pipfile` / `Pipfile.lock` are listed as recognized manifests but have no dedicated parser yet (deferred).
- Service heuristic matches A2's top-level-directory approach - a dependency in root `pyproject.toml` links to the `repo_name` service.

#### How to test A3

```bash
ingestion/venv/bin/python -m ingestion.src.dependency_parser \
  --owner fastapi \
  --repo full-stack-fastapi-template
```

Verify:

```sql
-- Count technology nodes and edges
select count(*) from graph_nodes where type = 'technology';
select count(*) from graph_edges where type = 'depends_on';

-- Sample technology nodes
select name, metadata
from graph_nodes
where type = 'technology'
order by name
limit 30;

-- Sample depends_on edges
select gn1.name as service_name, ge.type, gn2.name as tech_name, ge.metadata
from graph_edges ge
join graph_nodes gn1 on gn1.id = ge.src_node_id
join graph_nodes gn2 on gn2.id = ge.dst_node_id
where ge.type = 'depends_on'
limit 20;

-- Check distinct dependency groups
select metadata->>'dependency_group' as grp, count(*)
from graph_nodes
where type = 'technology'
group by grp
order by count(*) desc;
```

## Later Pending Tasks In Detail

### A4 GitHub GraphQL Crawler

Objective:

Populate `evidence_nodes`.

Inputs needed:

- `GITHUB_TOKEN`
- Repo owner/name

Evidence types:

- `pull_request`
- `issue`
- `discussion` if feasible
- `release`
- optionally `commit` evidence for important commits

Store:

- `external_id`: PR number, issue number, release tag, or sha
- `url`
- `title`
- `body_text`
- `created_at_source`
- `linked_commit_id` when a PR/commit can be linked
- `metadata`: labels, merged state, author login, etc.

### A5 Evidence Embedder

Objective:

Populate `evidence_embeddings`.

Implementation requirements:

- Use `sentence-transformers/all-MiniLM-L6-v2`
- Chunk `title + body_text`
- Embed each chunk locally
- Zero-pad vector to 1536 dims
- Insert into `evidence_embeddings`

Create helper:

- `ingestion/src/local_embeddings.py`

Required behavior:

- Load model once
- Return `list[float]` length 1536
- Same helper must be used later by A8

### A6 Snapshot Builder

Objective:

Populate `snapshots` for timeline demo.

MVP acceptable approach:

- Create at least one latest snapshot from HEAD
- Create snapshots for tags if present
- Optionally create a few time-spaced snapshots from commit history
- Fill `node_count`, `edge_count`

More advanced:

- Use commit ranges and `valid_from_commit_id` / `valid_to_commit_id`

### A7 Deterministic Analytics

Objective:

Populate analytics needed by Dashboard and Impact Analysis.

MVP required:

- `ownership`
- `risk_scores`
- critical-system score in `graph_nodes.metadata`
- maybe `co_changes_with` edges if simple enough

Risk score factors can be simple:

- dependency fan-in
- recent change frequency
- single-owner concentration
- file/function size proxy if available

Do not spend time on full `growth_metrics` unless ahead of schedule.

### A8 Node Evidence Linker

Objective:

Populate `node_evidence_links`.

Approach:

- Build node context from node name/path/type/metadata
- Embed node context with same local embedding helper
- Compare against evidence embeddings
- Insert high-relevance links

This is important for Decision Intelligence.

### A9 Job Worker + Pipeline

Objective:

Make ingestion run from queued jobs.

Behavior:

- Poll `ingestion_jobs where status='queued'`
- Mark `running`
- Run A1 -> A2 -> A3 -> A4 -> A5 -> A6 -> A7 -> A8
- Update `stage` and `progress`
- Mark `completed` or `failed`

CLI:

```bash
ingestion/venv/bin/python -m ingestion.src.job_worker
```

## Known Issues / Caveats

- A1 and A2 currently write through direct Postgres and are correct but not fully optimized for huge repos.
- A2 was optimized after an initial slow version by using one connection plus preloaded caches.
- A2 can be rerun safely; it tries not to duplicate existing nodes/edges.
- No unique DB constraint exists on `graph_nodes` or `graph_edges`, so deduplication is currently application-level.
- If interrupted mid-run, rerun the same command. The preloaded cache should skip existing rows.
- `ingestion/venv` already exists and has `pygit2` and `psycopg2-binary`.
- `python-dotenv` may not be installed in the existing venv, but `config.py` has a fallback parser.
- `sentence-transformers` may need installation before A5.

## Resume Instructions For Another LLM

1. Read this file first.
2. Read the three original spec files in `/home/atharv-vedant/Downloads` if product context is needed.
3. Do not touch `/web` while working Track A.
4. Continue with A4 (GitHub GraphQL crawler) unless the user asks otherwise.
5. Build one task completely, then provide exact test steps.
6. Update this file after every task with:
   - status
   - files changed
   - commands run
   - DB verification queries
   - known caveats
   - next task
7. Preserve the local embeddings + Groq decision unless the user explicitly changes it.
