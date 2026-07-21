# Feature <-> Task Cross-Reference (Full Detail)

> PURPOSE OF THIS DOC: A single self-contained reference tying the COMPLETE functional description of
> every feature to the EXACT task IDs from `Codebase_Intelligence_Platform_Build_Spec.md` that build it.
> Nothing is abbreviated here — every feature carries its full purpose, capabilities, outputs, user
> experience, example I/O, grounding behavior, and value statement, immediately followed by the task
> IDs, endpoints, tables, and dependency order that implement it. Feed this alongside the Build Spec;
> together they give an LLM both the "why/what" and the "how/where" for every feature with no gaps.
> All table names, endpoint paths, and task IDs are copied verbatim from the Build Spec — canonical,
> do not rename.

---

```
==================================================================================================
FEATURE: Repository Intelligence Dashboard
==================================================================================================
TIER: T2 (Medium Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Provide a high-level understanding of the repository immediately after analysis completes. This is
  the first screen a user sees and must answer "what am I looking at" within seconds, before they dive
  into any specific feature.

CAPABILITIES / WHAT USERS SEE
  - Repository overview (name, owner, primary languages with percentage breakdown)
  - Service count (distinct 'service'-type nodes)
  - Contributor count (distinct developers)
  - Critical systems list (top-ranked nodes by importance score, pulled from Critical System
    Identification's scoring)
  - Repository health indicators (summary pulled from Repository Health Monitoring's computed indicators)
  - Active development areas (nodes with highest recent commit frequency)
  - Risk indicators (top few entries from Risk Center's risk_scores, surfaced as a summary)

VALUE
  Acts as the entry point into the entire platform — every other feature is one click away from here.

EXAMPLE I/O
  GET /dashboard ->
  {
    languages: { Go: 62%, TypeScript: 31%, ... },
    service_count: 14,
    contributor_count: 812,
    critical_systems: [ { node_id, name, score } ],
    risk_indicators: [ { node_id, name, score, top_factor } ],
    active_development_areas: [ { node_id, name, recent_commit_count } ]
  }

GROUNDING / LLM BEHAVIOR
  None. Pure aggregation query over already-computed tables. No LLM call — must load fast since this
  is the landing page.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: graph_nodes, developers, commits, growth_metrics, risk_scores
ENDPOINT: GET /dashboard
TASK IDS (data, Track A):
  A1 - Git clone + commit walker -> populates commits, developers (feeds contributor_count)
  A7 - Deterministic analytics -> populates risk_scores, critical-system scores (feeds risk_indicators,
       critical_systems)
TASK IDS (product, Track B):
  B4 - Dashboard endpoint + page (the feature itself)
  Prerequisites for B4: B1 (Next.js scaffold + Supabase client), B2 (seed script, so B4 can be built
       and tested before A1/A7 produce real data), B3 (repos + ingestion-status endpoints, so the
       dashboard knows when data is ready to show)
DEPENDENCY ORDER: P0 -> A1, B1, B2, B3 (parallel) -> A7 -> B4


==================================================================================================
FEATURE: Architecture Explorer
==================================================================================================
TIER: T1 (High Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Help users understand the CURRENT structure of the software system — this is explicitly the
  "today" view, as opposed to Evolution Timeline which is the same kind of graph but browsable across
  history. Keep these two conceptually and technically separate: Architecture Explorer always queries
  the graph at snapshot=latest (HEAD).

CAPABILITIES / WHAT USERS SEE
  - Service visualization
  - Component relationships
  - API relationships
  - Database relationships
  - External integrations
  - Dependency mapping
  - A filterable graph (by default limited to services/APIs/databases/external integrations — files
    and individual functions hidden unless the user drills in) with a sidebar showing the selected
    node's direct connections

USER EXPERIENCE
  Users navigate through services and understand how everything connects, using the same visual
  graph component as Interactive Knowledge Graph, just pre-filtered to structural/service-level nodes.

EXAMPLE I/O
  GET /graph?snapshot=latest&type=service ->
  { nodes: [ { id, name, type: 'service' } ], edges: [ { src, dst, type: 'depends_on' } ] }

GROUNDING / LLM BEHAVIOR
  None. Pure graph query, no LLM call.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: graph_nodes, graph_edges
ENDPOINT: GET /graph?snapshot=latest&type=
TASK IDS (data, Track A):
  A2 - Code structure parser (tree-sitter) -> populates graph_nodes (file/function/class/service) and
       graph_edges (imports/calls) — the primary structural data for this feature
  A3 - Dependency manifest parser -> populates graph_nodes (technology) and graph_edges (depends_on) —
       needed for the "external integrations" and technology-linked parts of the view
TASK IDS (product, Track B):
  B5 - Graph endpoint + Interactive Knowledge Graph UI (this feature reuses that same component,
       filtered to type=service/api_endpoint/database/external_service)
DEPENDENCY ORDER: P0 -> A2, A3 (parallel with B1-B4) -> B5


==================================================================================================
FEATURE: Dependency Explorer
==================================================================================================
TIER: T1 (High Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Reveal relationships between software components at the level of a single node — answer "what
  breaks if I touch this" and "what does this rely on."

CAPABILITIES / WHAT USERS SEE
  - Incoming dependencies
  - Outgoing dependencies
  - Circular dependency detection
  - Dependency chain exploration
  - Critical dependency identification (flagged when a node has unusually high fan-in)
  - A per-node detail page with incoming deps list, outgoing deps list, a circular-dependency warning
    banner if applicable, and a "critical dependency" flag

VALUE
  Helps developers understand system coupling before making changes.

EXAMPLE I/O
  GET /nodes/:id/edges?direction=in -> [ { src_node_id, name, type: 'calls', weight } ]
  GET /nodes/:id/circular-check -> { has_cycle: true, path: [nodeA, nodeB, nodeC, nodeA] }

GROUNDING / LLM BEHAVIOR
  None. `weight` on graph_edges represents call/import frequency, used to distinguish load-bearing
  dependencies from incidental ones — purely computed, no LLM call.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: graph_edges, graph_nodes
ENDPOINT: GET /nodes/:id/edges?direction=in|out&type=, GET /nodes/:id/circular-check
TASK IDS (data, Track A):
  A2 - Code structure parser -> the call/import edges this feature reads directly
  A7 - Deterministic analytics -> co-change edges (implicit/hidden dependencies not visible from
       static imports alone), used to enrich "critical dependency" flagging
TASK IDS (product, Track B):
  B6 - Dependency endpoints + UI (the feature itself), depends on B5's graph endpoint groundwork
DEPENDENCY ORDER: P0 -> A2 -> A7 -> B5 -> B6


==================================================================================================
FEATURE: Evolution Timeline & Historical Snapshots
==================================================================================================
[MERGED FEATURE — originally two separate spec items ("Evolution Timeline" and "Historical
Snapshots") that described the same underlying time-series graph data at two zoom levels: a
milestone-browsing view and a point-in-time reconstruction view. Combined into one feature with two
sub-views rather than duplicated as two features.]

TIER: T1 (High Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Show how the codebase evolved over time (milestone view), AND allow users to inspect the system as
  it existed at any specific point in that history by reconstructing the full graph at that commit
  (snapshot view) — not just a text diff.

CAPABILITIES / WHAT USERS SEE
  - Timeline navigation across architectural milestones
  - Technology adoption history
  - Service creation history
  - Service retirement history
  - Refactor tracking
  - Full historical reconstruction: architecture, dependency graphs, ownership views, and technology
    stack views, all as they existed at any selected point in time
  - A horizontal timeline UI with milestone markers (tagged releases + detected large refactors) and
    a scrubber; selecting a point loads that snapshot's full graph

VALUE
  Makes repository history both browsable at a high level (milestones) and inspectable in full detail
  (point-in-time graph reconstruction) — users can understand how and why the system changed.

EXAMPLE I/O
  GET /snapshots -> [ { id, commit_id, tag: 'v2.0.0', is_milestone: true, created_at } ]
  GET /snapshots/:id/graph -> same shape as /graph but frozen at that commit

GROUNDING / LLM BEHAVIOR
  None for the graph reconstruction itself (pure data query). `is_milestone=true` is set for tagged
  releases OR commits where diff shape indicates a large refactor (a heuristic computed in A7, not an
  LLM judgment call). Explicitly: this feature must not be presented as a live/continuous monitor —
  it is a browsable set of discrete points in time, faithfully reconstructed, which is a different and
  more honest claim than "continuous."

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: snapshots, graph_nodes, graph_edges, commits
ENDPOINT: GET /snapshots, GET /snapshots/:id/graph
TASK IDS (data, Track A):
  A1 - Git clone + commit walker -> commit timestamps and ordering, the backbone of the timeline
  A2 - Code structure parser -> needed at each snapshot point, not just HEAD
  A3 - Dependency manifest parser -> needed at each snapshot point for tech-stack history
  A6 - Snapshot builder -> materializes full graph snapshots at tags/intervals and sets
       valid_from_commit_id / valid_to_commit_id ranges on graph_edges (this is the core task for
       this feature)
TASK IDS (product, Track B):
  B7 - Timeline endpoints + scrubber UI (the feature itself)
DEPENDENCY ORDER: P0 -> A1 -> A2, A3 (parallel) -> A6 -> B7


==================================================================================================
FEATURE: Decision Intelligence
==================================================================================================
[MERGED FEATURE — originally two separate spec items ("Decision Intelligence" and "Decision
Timeline") that described the same explanation content at two zoom levels: individual lookup and
chronological packaging. Combined into one feature with both a lookup view and a timeline view.]

TIER: T1 (High Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Explain the reasoning behind technical decisions, grounded in real evidence per the Grounding
  Standard (Build Spec §4) — this is the platform's core product differentiator and must never
  present inference as fact.

QUESTIONS IT ANSWERS
  - Why was a service created?
  - Why was a technology adopted?
  - Why was a migration performed?
  - Why was a redesign necessary?

CAPABILITIES / OUTPUTS
  - Decision summaries with linked source evidence (PRs, issues, RFCs, commits)
  - Explicit confidence/evidence-strength indicator per decision (grounded / inferred / none)
  - Chronological decision timeline with tradeoff summaries
  - Clear "no recorded rationale found" fallback when evidence doesn't exist — this fallback is a
    hard-coded control-flow branch, not a hope that the model behaves honestly

WHAT USERS SEE
  A card per decision: one-paragraph summary, a confidence badge, and a list of clickable evidence
  links (PR/issue/commit URLs). If confidence='none', the card explicitly says "No recorded rationale
  found" and shows nothing invented.

VALUE
  Captures organizational memory without fabricating it — the single feature most responsible for
  the platform's differentiation from generic code-search or RAG-over-repo tools.

EXAMPLE I/O
  GET /decisions?nodeId=X&questionType=why_adopted ->
  {
    summary: "Redis was introduced to cache session lookups after latency complaints in #4821",
    confidence: 'grounded',
    evidence_ids: [uuid1, uuid2],
    evidence: [ { url, title, type: 'issue' } ]
  }

GROUNDING / LLM BEHAVIOR (must follow exactly, no exceptions)
  1. Resolve node_id.
  2. Embed the question/entity via OPENAI_EMBEDDING_MODEL.
  3. Call match_evidence(embedding, repo_id, match_count=8, min_similarity=0.72).
  4. If result set empty -> write confidence='none', summary='No recorded rationale found for this.'
     and DO NOT call the chat model.
  5. Else -> call chat model with the `grounded_claim` structured-output JSON schema, passing
     retrieved evidence chunks (with evidence_node_id) as context; the model must cite
     evidence_node_ids per claim.
  6. Persist to `decisions` table (cache — regenerate only on explicit refresh or new ingestion).

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: decisions, evidence_nodes, evidence_embeddings, node_evidence_links
ENDPOINT: GET/POST /decisions
TASK IDS (data, Track A):
  A4 - GitHub GraphQL crawler -> populates evidence_nodes (pull_request/issue/discussion/release)
  A5 - Evidence embedder -> populates evidence_embeddings (chunked + OpenAI-embedded)
  A8 - node_evidence_links builder -> links graph nodes to relevant evidence via embedding similarity
TASK IDS (product, Track B):
  B8 - groundingSchema.ts + retrievalRouter.ts (implements the exact flow above; foundation for
       every grounded feature, build this once and reuse everywhere)
  B9 - Decisions endpoint + UI (the feature itself)
DEPENDENCY ORDER: P0 -> A4 -> A5 -> A8 -> B8 -> B9


==================================================================================================
FEATURE: Change Impact Analysis
==================================================================================================
TIER: T1 (High Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Predict the consequences of modifying software before the change is made.

INPUTS
  Files, functions, services, modules (any graph_node).

OUTPUTS
  Affected systems, affected APIs, affected workflows, risk indicators, dependency impacts.

WHAT USERS SEE
  User picks a node, sees a ranked list of affected nodes (direct + 1-2 hop transitive), affected API
  endpoints, and a risk score for the change.

VALUE
  Reduces accidental breakage.

EXAMPLE I/O
  GET /nodes/:id/edges?direction=out (impact mode: traverse 2 hops instead of 1) ->
  { directly_affected: [...], transitively_affected: [...], risk_score: 0.72 }

GROUNDING / LLM BEHAVIOR
  None. Same graph_edges table as Dependency Explorer, just a deeper/differently-directed traversal
  (impact = outgoing, multi-hop; Dependency Explorer = both directions, 1-hop by default). No LLM call.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: graph_edges, risk_scores
ENDPOINT: GET /nodes/:id/edges (impact mode)
TASK IDS (data, Track A):
  A2 - Code structure parser -> the call graph this feature traverses
  A7 - Deterministic analytics -> risk_scores, used to compute the change's risk_score
TASK IDS (product, Track B):
  B6 - Dependency endpoints + UI (impact mode is an additional query parameter on the same endpoint
       task as Dependency Explorer — do not build a separate endpoint/task for this)
DEPENDENCY ORDER: P0 -> A2 -> A7 -> B6


==================================================================================================
FEATURE: Risk Center
==================================================================================================
TIER: T2 (Medium Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Provide a centralized risk-management view across the whole repository.

CAPABILITIES
  High-risk modules, ownership risks, dependency risks, change frequency analysis, stability
  indicators — all ranked in one place.

WHAT USERS SEE
  A ranked, sortable/filterable table: node, risk score, top contributing factor (ownership
  concentration / high change frequency / high fan-in / low test-coverage proxy).

VALUE
  Makes risk visible before incidents occur.

EXAMPLE I/O
  GET /risk-center -> [ { node_id, name, score, factors: { bus_factor: 1, change_freq: 'high', fanin: 23 } } ]

GROUNDING / LLM BEHAVIOR
  None. Pure read of the risk_scores table (computed entirely by A7). No LLM call.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: risk_scores
ENDPOINT: GET /risk-center
TASK IDS (data, Track A):
  A7 - Deterministic analytics -> risk_scores computation (bus factor + change frequency + fan-in
       factors combined into a single score with a `factors` breakdown)
TASK IDS (product, Track B):
  B12 - Risk Center endpoint + UI (the feature itself)
DEPENDENCY ORDER: P0 -> A1, A2 -> A7 -> B12


==================================================================================================
FEATURE: Business Flow Explorer
==================================================================================================
TIER: T2 (Medium Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Map technical systems to real user outcomes.

EXAMPLES OF FLOWS
  User registration, checkout flow, password reset, subscription renewal, refund processing.

WHAT USERS SEE
  A list of detected flows, each expandable into the ordered set of nodes (services/files/endpoints)
  involved, each flow tagged with a confidence badge.

VALUE
  Bridges technical and business understanding.

EXAMPLE I/O
  POST /business-flows/generate ->
  {
    name: "Checkout Flow",
    node_ids: [...],
    confidence: 'inferred',
    description: "Inferred from route naming (/api/checkout/*) and integration test suite
                  checkout_test.go; no explicit design doc found."
  }

GROUNDING / LLM BEHAVIOR
  Follows the same flow as Decision Intelligence (Build Spec §4). Flow-to-code mapping must be tied
  to concrete evidence (named modules, handler paths, integration test suites) rather than inferred
  purely from variable/function naming; where the mapping is inferred rather than directly evidenced,
  it is explicitly labeled as such. Confidence defaults to 'inferred' unless evidence_nodes explicitly
  discuss the flow by name — most repos will not have written docs per business flow, and that is
  expected, not a bug or a failure of the pipeline.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: business_flows, evidence_nodes, graph_nodes
ENDPOINT: GET/POST /business-flows
TASK IDS (data, Track A):
  A2 - Code structure parser -> route/handler/endpoint nodes that flows are built from
  A4 - GitHub crawler -> evidence for grounding, where it exists
  A5 - Evidence embedder -> makes that evidence retrievable
  A8 - node_evidence_links -> connects flow-relevant nodes to their supporting evidence
TASK IDS (product, Track B):
  B8 - grounding flow/retrieval router (reused, not rebuilt)
  B10 - Business Flows endpoint + UI (the feature itself)
DEPENDENCY ORDER: P0 -> A2 -> A4 -> A5 -> A8 -> B8 -> B10


==================================================================================================
FEATURE: Developer Intelligence
==================================================================================================
TIER: T1 (High Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Understand repository ownership and expertise.

CAPABILITIES
  Contributor mapping, ownership visualization, expertise identification, knowledge concentration
  analysis.

WHAT USERS SEE
  A per-developer profile: nodes they own/co-own, expertise areas (inferred from ownership
  concentration by node type/path prefix), recent activity.

VALUE
  Helps teams understand who knows what.

EXAMPLE I/O
  GET /developers/:devId -> { display_name, owned_nodes: [...], expertise_areas: ['auth', 'payments'] }

GROUNDING / LLM BEHAVIOR
  None. expertise_areas is a simple heuristic — top-3 path-prefix clusters by ownership_pct — no LLM
  needed.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: developers, ownership
ENDPOINT: GET /developers, GET /developers/:devId
TASK IDS (data, Track A):
  A1 - Git clone + commit walker -> populates developers, commits
  A7 - Deterministic analytics -> populates ownership table (commit_count, ownership_pct per node)
TASK IDS (product, Track B):
  B13 - Developer Intelligence + Bus Factor endpoints/UI (the feature itself; built together with
        Bus Factor Analysis since they share the same underlying ownership data)
DEPENDENCY ORDER: P0 -> A1 -> A7 -> B13


==================================================================================================
FEATURE: Bus Factor Analysis
==================================================================================================
TIER: T1 (High Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Identify knowledge bottlenecks — code that only one person understands.

CAPABILITIES
  Single-owner detection, critical knowledge concentration, expertise risk scoring.

WHAT USERS SEE
  A flagged node list where a single developer holds more than 80% ownership_pct, sorted by
  risk_scores.score.

VALUE
  Protects organizations from knowledge loss.

EXAMPLE I/O
  GET /bus-factor -> [ { node_id, name, sole_owner: { dev_id, name }, ownership_pct: 0.94 } ]

GROUNDING / LLM BEHAVIOR
  None. Pure query over the ownership table, no LLM call.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: ownership, risk_scores
ENDPOINT: GET /bus-factor
TASK IDS (data, Track A):
  A7 - Deterministic analytics -> ownership + risk_scores (same task as Developer Intelligence's data)
TASK IDS (product, Track B):
  B13 - Developer Intelligence + Bus Factor endpoints/UI (same task, this endpoint is the second half
        of it)
DEPENDENCY ORDER: P0 -> A1 -> A7 -> B13


==================================================================================================
FEATURE: Repository Search
==================================================================================================
TIER: T2 (Medium Evidence Density)          OWNER: Track B (product only; consumes Track A's evidence data)

PURPOSE
  Enable natural-language exploration of the repository, one-shot (no conversation state — contrast
  with the Conversational Repository Assistant below).

EXAMPLE QUERIES
  Where is authentication implemented? Which service handles payments? Why was caching introduced?
  What depends on Redis?

WHAT USERS SEE
  A search bar; results show a synthesized answer plus source citations, in the same shape as
  Decision Intelligence's output but query-driven instead of node-driven.

VALUE
  Makes repository knowledge instantly accessible.

EXAMPLE I/O
  POST /search { query: "where is authentication implemented?" } ->
  { answer: "...", confidence: 'grounded', citations: [ { node or evidence, url } ] }

GROUNDING / LLM BEHAVIOR
  Routes through retrievalRouter.ts: the query is classified as structural (-> graph query),
  historical (-> timeline query), a "why" question (-> evidence retrieval + the Grounding Standard
  flow), or open-ended (-> hybrid of the above). Whichever branch is taken, the same "no evidence,
  no fabricated answer" discipline from Decision Intelligence applies.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: evidence_embeddings (via match_evidence RPC), graph_nodes, graph_edges
ENDPOINT: POST /search
TASK IDS (data, Track A):
  A5 - Evidence embedder -> the embeddings this feature searches over
  A8 - node_evidence_links -> improves relevance of retrieved evidence relative to graph entities
TASK IDS (product, Track B):
  B8 - retrievalRouter.ts (foundation, shared with Decision Intelligence/Business Flow/Chat)
  B14 - Search + Chat endpoints/UI (the feature itself, built together with the Conversational
        Assistant since they share the router)
DEPENDENCY ORDER: P0 -> A5 -> A8 -> B8 -> B14


==================================================================================================
FEATURE: Conversational Repository Assistant
==================================================================================================
TIER: T2 (Medium Evidence Density)          OWNER: Track B (product only; consumes Track A's evidence data)

PURPOSE
  Allow users to interact with the repository through dialogue, with memory of the conversation so
  far — this is Repository Search's routing logic made stateful.

CAPABILITIES
  Context-aware conversations, follow-up questions, historical reasoning, architecture explanations
  — all subject to the same Grounding Standard as every other grounded feature.

WHAT USERS SEE
  A standard chat UI; each assistant message renders inline citation chips linking back to sources.

VALUE
  Creates a natural interface to repository knowledge.

EXAMPLE I/O
  POST /chat { sessionId, message: "why though?" } -> uses chat_messages history for context,
  re-runs retrievalRouter with conversation context appended to the query embedding input.

GROUNDING / LLM BEHAVIOR
  Identical discipline to Decision Intelligence/Search — every assistant turn that makes a claim must
  cite evidence_node_ids or explicitly say it doesn't know. Every turn (both user and assistant) is
  persisted to chat_messages including the citations array, so the citation UI has data to render.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: chat_sessions, chat_messages, evidence_embeddings (via match_evidence RPC)
ENDPOINT: POST /chat
TASK IDS (data, Track A):
  A5 - Evidence embedder (same underlying data as Search)
  A8 - node_evidence_links (same underlying data as Search)
TASK IDS (product, Track B):
  B8 - retrievalRouter.ts (shared)
  B14 - Search + Chat endpoints/UI (same task as Repository Search — build both together)
DEPENDENCY ORDER: P0 -> A5 -> A8 -> B8 -> B14


==================================================================================================
FEATURE: Interactive Knowledge Graph
==================================================================================================
TIER: T2 (Medium Evidence Density, but structurally foundational)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Provide visual exploration of repository relationships — this is the visual backbone of the entire
  product. Most other graph-shaped features are this same component, filtered or colored differently.

ENTITIES
  Services, files, developers, APIs, databases, issues, pull requests, technologies.

WHAT USERS SEE
  A full force-directed or hierarchical graph; node type maps to shape/icon, edge type maps to line
  style; clicking a node opens a side panel with tabs (overview / dependencies / decisions / ownership
  / risk), where each tab simply calls the corresponding endpoint already defined for that node
  elsewhere in this document.

VALUE
  Transforms repository knowledge into a navigable graph.

EXAMPLE I/O
  GET /graph (no type filter) -> full nodes[] + edges[] for the graph component.

GROUNDING / LLM BEHAVIOR
  None directly — this is a rendering layer. IMPORTANT BUILD NOTE: build this component ONCE, as a
  reusable piece. Architecture Explorer, Risk Center (colored by score), and Critical System
  Identification are this same component with different node filters/colors — they must not be
  separately implemented.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: graph_nodes, graph_edges (all types)
ENDPOINT: GET /graph
TASK IDS (data, Track A):
  A2 - Code structure parser -> most node/edge types
  A3 - Dependency manifest parser -> technology nodes/edges
TASK IDS (product, Track B):
  B5 - Graph endpoint + Interactive Knowledge Graph UI (the reusable component itself; every other
       feature that "shows a graph" reuses this task's output rather than being a new task)
DEPENDENCY ORDER: P0 -> A2 -> A3 -> B5


==================================================================================================
FEATURE: Repository Health Monitoring
==================================================================================================
TIER: T3 (Low Evidence Density — narrative/aggregation layer)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Continuously evaluate repository condition over the longer term.

INDICATORS
  Growth trends, complexity trends, contributor activity, documentation coverage, dependency growth.

WHAT USERS SEE
  Trend lines (growth_metrics over time) plus current indicators (doc coverage proxy, dependency
  growth rate, contributor activity trend).

VALUE
  Provides long-term project visibility.

EXAMPLE I/O
  GET /health -> { trends: { complexity: [...], contributors: [...] }, indicators: { doc_coverage: 'low' } }

GROUNDING / LLM BEHAVIOR
  None. Computed entirely from growth_metrics + risk_scores. Single point-in-time computation per
  ingestion run — explicitly not framed as continuous live monitoring within a single build/demo
  cycle (see Evolution Timeline's honesty note, same principle applies here).

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: growth_metrics, risk_scores
ENDPOINT: GET /health
TASK IDS (data, Track A):
  A7 - Deterministic analytics -> growth_metrics + risk_scores, the full data source for this feature
TASK IDS (product, Track B):
  B16 - Health + Growth Analytics endpoints/UI (the feature itself, built together with Growth
        Analytics since they share growth_metrics)
DEPENDENCY ORDER: P0 -> A1, A2 -> A7 -> B16


==================================================================================================
FEATURE: Continuous Living Documentation
==================================================================================================
TIER: T3 (Low Evidence Density — presentation layer)          OWNER: Track B (product only; no new ingestion work)

PURPOSE
  Automatically maintain project documentation as the repository evolves, without requiring manual
  maintenance.

CAPABILITIES
  Living architecture documentation, living API documentation, living service documentation,
  historical change records, automatically updated onboarding guides, continuously updated
  dependency maps.

MAINTAINER EXPERIENCE
  Repository creators see the same intelligence interface available to users, ensuring documentation
  stays aligned with reality.

WHAT USERS SEE
  Prose-rendered pages (architecture doc, API doc, service doc) assembled FROM the other features'
  already-grounded data (Architecture Explorer + Decision Intelligence + Business Flows) — not a
  separately generated document.

VALUE
  Eliminates documentation drift.

EXAMPLE I/O
  GET /portal assembles: architecture summary (from /graph) + decisions (from /decisions) + business
  flows (from /business-flows) into doc-styled sections.

GROUNDING / LLM BEHAVIOR
  IMPORTANT BUILD NOTE: do NOT build a separate LLM synthesis pipeline for this feature. It is
  strictly a presentation/aggregation layer over Architecture Explorer + Decision Intelligence +
  Business Flow Explorer's already-grounded outputs. Building a separate pipeline would duplicate the
  grounding work already done elsewhere and risk the documentation drifting from the underlying
  features it's supposed to reflect.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: (none new — reads graph_nodes/graph_edges via /graph, decisions via /decisions,
  business_flows via /business-flows)
ENDPOINT: GET /portal (doc-styled render mode)
TASK IDS (data, Track A): none new — fully dependent on A2-A8 outputs already built for other features
TASK IDS (product, Track B):
  B17 - Portal (home/nav aggregation page), which this feature is a render-mode of; depends on
        B5 (architecture data), B9 (decisions), B10 (business flows) already being complete
DEPENDENCY ORDER: B5, B9, B10 -> B17


==================================================================================================
FEATURE: Legacy System Understanding & Knowledge Recovery
==================================================================================================
[MERGED FEATURE — originally two separate spec items ("Legacy System Understanding" and "Legacy
Knowledge Recovery") that both addressed recovering lost context in old, under-documented systems.
Combined into one feature with two sub-capabilities rather than duplicated as two features.]

TIER: T1 (High Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Help developers understand old, poorly documented systems and recover organizational understanding
  that would otherwise be lost.

PROBLEMS SOLVED
  Missing documentation, departed developers, monolithic systems, obscure business logic, forgotten
  architectural decisions.

CAPABILITIES
  - Understanding: legacy architecture reconstruction, legacy business-flow explanation, legacy
    dependency visualization, legacy terminology interpretation, legacy service mapping,
    modernization insights
  - Recovery: historical context reconstruction, reasoning recovery, ownership recovery, system
    purpose recovery — all subject to the Grounding Standard, with explicit "unrecoverable" states
    where no evidence trail exists

WHAT USERS SEE
  A "legacy node" detail page for nodes flagged as sparse-evidence / no-active-owner / orphaned:
  reconstructed purpose (via Decision Intelligence), reconstructed business relevance (via Business
  Flow Explorer), ownership history (even if all owners are inactive), and an explicit "confidence:
  low / evidence sparse" banner when applicable.

VALUE
  Transforms difficult-to-maintain systems into understandable ones, without pretending to know what
  isn't actually knowable.

EXAMPLE I/O
  GET /legacy/:nodeId ->
  { reconstruction: {...from decisions...}, flows: [...], former_owners: [...], overall_confidence: 'inferred' }

GROUNDING / LLM BEHAVIOR
  IMPORTANT BUILD NOTE: this is a COMPOSITE VIEW over decisions + business_flows + ownership — it
  does not introduce new synthesis logic. It reuses the exact same Grounding Standard flow (Build
  Spec §4) already implemented for Decision Intelligence and Business Flow Explorer.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: decisions, business_flows, graph_nodes, ownership, evidence_nodes
ENDPOINT: GET /legacy/:nodeId
TASK IDS (data, Track A):
  A4 - GitHub crawler -> evidence for reconstruction
  A5 - Evidence embedder -> retrieval over that evidence
  A7 - Deterministic analytics -> orphan/sparse-evidence flagging (part of risk scoring)
  A8 - node_evidence_links -> connects legacy nodes to whatever evidence does exist
TASK IDS (product, Track B):
  B8 - grounding flow (reused)
  B9 - Decisions endpoint (reused for reconstruction)
  B10 - Business Flows endpoint (reused for flow mapping)
  B11 - Legacy composite endpoint + UI (the feature itself, assembling B9+B10+ownership data)
DEPENDENCY ORDER: P0 -> A4 -> A5 -> A7 -> A8 -> B8 -> B9 -> B10 -> B11


==================================================================================================
FEATURE: AI Onboarding Mode
==================================================================================================
TIER: T3 (Low Evidence Density — synthesis/personalization layer)          OWNER: Track B (product only)

PURPOSE
  Accelerate new developer ramp-up.

CAPABILITIES
  Personalized learning paths, recommended exploration order, critical concepts, repository
  walkthroughs.

WHAT USERS SEE
  An ordered list of nodes to explore first, with a one-line reason each, grouped into steps.

VALUE
  Reduces onboarding from weeks to days.

EXAMPLE I/O
  GET /onboarding-path -> { steps: [ { order: 1, node_id, reason: "Entry point service, most-called API" } ] }

GROUNDING / LLM BEHAVIOR
  Ordering heuristic: start from Critical System Identification's top-ranked nodes, then walk outward
  by the dependency graph. Reasons can reference decisions/story_cache text but should stay to one
  line — this feature is computed ordering (deterministic) with optional short LLM-authored captions
  pulled from already-grounded decision text, not a new fact-finding pass.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: graph_nodes, graph_edges, decisions (for reason text)
ENDPOINT: GET /onboarding-path
TASK IDS (data, Track A):
  A7 - Deterministic analytics -> critical system scores that seed the path ordering
  A8 - node_evidence_links -> supports pulling decision text into reasons
TASK IDS (product, Track B):
  B8 - grounding flow (reused for reason text)
  B9 - Decisions endpoint (reused, source of reason text)
  B15 - Story Mode + Onboarding endpoints/UI (the feature itself, built together with Story Mode)
DEPENDENCY ORDER: P0 -> A7 -> A8 -> B8 -> B9 -> B15


==================================================================================================
FEATURE: Growth Analytics
==================================================================================================
TIER: T2 (Medium Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Understand repository evolution quantitatively.

METRICS
  Service growth, team growth, complexity growth, technology adoption trends, development velocity
  trends.

WHAT USERS SEE
  Line/bar charts: service count over time, contributor count over time, complexity trend, velocity
  trend (commits/week).

VALUE
  Provides strategic insight.

EXAMPLE I/O
  GET /growth-analytics -> { series: [ { period_start, period_end, service_count, contributor_count, ... } ] }

GROUNDING / LLM BEHAVIOR
  None. Pure query over the growth_metrics table, no LLM call.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: growth_metrics
ENDPOINT: GET /growth-analytics
TASK IDS (data, Track A):
  A7 - Deterministic analytics -> growth_metrics computation (same task as Health Monitoring's data)
TASK IDS (product, Track B):
  B16 - Health + Growth Analytics endpoints/UI (same task as Health Monitoring — build together)
DEPENDENCY ORDER: P0 -> A1, A2 -> A7 -> B16


==================================================================================================
FEATURE: Critical System Identification
==================================================================================================
TIER: T1 (High Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Highlight the most important components in the repository.

CAPABILITIES
  Dependency-based importance scoring, usage-based importance scoring, business-impact scoring.

WHAT USERS SEE
  A ranked list with a score breakdown (dependency centrality + usage frequency + optional
  business-impact boost if the node appears in a business_flows entry).

VALUE
  Helps prioritize engineering effort.

EXAMPLE I/O
  GET /critical-systems -> [ { node_id, name, score, breakdown: { centrality: 0.8, usage: 0.6, business_impact: 0.9 } } ]

GROUNDING / LLM BEHAVIOR
  None. Centrality is computed in A7 via a graph algorithm (weighted in-degree / PageRank-style scoring
  over graph_edges) — no LLM involvement.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: graph_nodes, graph_edges
ENDPOINT: GET /critical-systems
TASK IDS (data, Track A):
  A2 - Code structure parser -> the graph this scoring runs over
  A7 - Deterministic analytics -> the centrality/usage/business-impact scoring itself
TASK IDS (product, Track B):
  B5 - Graph endpoint + reusable graph component (this feature is a ranked/filtered view of that
       same component, not a separate build)
DEPENDENCY ORDER: P0 -> A2 -> A7 -> B5


==================================================================================================
FEATURE: Technology Adoption Explorer
==================================================================================================
TIER: T1 (High Evidence Density)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Track technology evolution across the repository's lifetime.

CAPABILITIES
  Technology introduction history, technology replacement history, adoption reasoning, usage mapping.

WHAT USERS SEE
  A timeline of technology-type nodes with introduced_in/deprecated_in commit markers, and a link
  into Decision Intelligence for "why was X adopted" on each entry.

VALUE
  Explains stack evolution.

EXAMPLE I/O
  GET /technology-adoption -> [ { node_id, name: 'Redis', introduced_at, deprecated_at: null, decision_available: true } ]

GROUNDING / LLM BEHAVIOR
  decision_available is a simple boolean check for whether a `decisions` row exists for that node —
  clicking it navigates to the existing Decision Intelligence view; this feature does not implement
  its own separate synthesis path for the "why."

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: graph_nodes (type=technology), snapshots, decisions
ENDPOINT: GET /technology-adoption
TASK IDS (data, Track A):
  A3 - Dependency manifest parser -> technology nodes
  A6 - Snapshot builder -> introduced_in/deprecated_in via edge validity ranges over time
TASK IDS (product, Track B):
  B7 - Timeline endpoints + UI (same task as Evolution Timeline — this feature is a filtered view of it)
  B9 - Decisions endpoint (linked to, not rebuilt, for the "why" drill-down)
DEPENDENCY ORDER: P0 -> A3 -> A6 -> B7 -> B9 (link only)


==================================================================================================
FEATURE: Repository Story Mode
==================================================================================================
TIER: T3 (Low Evidence Density — narrative layer)          OWNER: Track A (data) + Track B (product)

PURPOSE
  Present the repository as a narrative for a general/newcomer audience.

CAPABILITIES
  Project origin story, major milestones, growth journey, architectural evolution story, decision
  history story.

WHAT USERS SEE
  A linear "story" — origin, major milestones, growth, key architectural turns — framed as readable
  prose, each beat linking back to its evidence.

VALUE
  Creates a human-readable understanding of software evolution.

EXAMPLE I/O
  GET /story ->
  { content: [ { title: "The Monolith Era", narrative: "...", evidence_ids: [...], confidence: 'grounded' } ] }

GROUNDING / LLM BEHAVIOR
  Every beat in the story links back to real evidence (the same commits/PRs/decisions surfaced
  elsewhere in the product), not free-standing prose. IMPORTANT BUILD NOTE: this feature is built from
  the SAME decisions/evidence data as Decision Intelligence and Evolution Timeline — it is a narrative
  re-rendering, not a new fact-finding pass. Cached in story_cache; regenerated only on explicit request.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: story_cache, evidence_nodes, decisions, snapshots
ENDPOINT: GET /story
TASK IDS (data, Track A):
  A4 - GitHub crawler -> evidence
  A5 - Evidence embedder -> retrieval over that evidence
  A6 - Snapshot builder -> milestones to narrate around
  A8 - node_evidence_links -> evidence-to-node connections used to ground each story beat
TASK IDS (product, Track B):
  B8 - grounding flow (reused)
  B9 - Decisions endpoint (reused as source material)
  B15 - Story Mode + Onboarding endpoints/UI (the feature itself, built together with Onboarding)
DEPENDENCY ORDER: P0 -> A4 -> A5 -> A6 -> A8 -> B8 -> B9 -> B15


==================================================================================================
FEATURE: Project Knowledge Portal  (aggregation layer — not independently ranked)
==================================================================================================
TIER: — (not scored on evidence density; it generates no new claims of its own)          OWNER: Track B (product only)

PURPOSE
  Serve as the single source of truth / home-and-navigation shell for a repository.

CAPABILITIES
  Documentation hub, architectural knowledge hub, historical knowledge hub, decision knowledge hub —
  all as links/aggregated summaries into the features that actually produce that content.

VALUE
  Consolidates fragmented information into one entry point.

WHAT USERS SEE
  Entry points into every other feature, plus the dashboard summary inline.

EXAMPLE I/O
  GET /portal -> { dashboard: {...}, quick_links: [...] }

GROUNDING / LLM BEHAVIOR
  None of its own. IMPORTANT BUILD NOTE: build this LAST. If it doesn't exist yet, every feature must
  still be independently reachable via its own route — this feature has zero data of its own and is
  purely a convenience layer over everything already built.

----- IMPLEMENTATION CROSS-REFERENCE -----
DB TABLES USED: none new
ENDPOINT: GET /portal
TASK IDS (data, Track A): none — depends entirely on other tasks' outputs
TASK IDS (product, Track B):
  B17 - Portal (home/nav aggregation page), depends on B4, B5, B6, B7, B9, B10, B11, B12, B13, B14,
        B15, B16 all being functionally complete first
DEPENDENCY ORDER: B4-B16 (all) -> B17
```

---

## How the three documents fit together

```
Codebase_Intelligence_Platform_Product_Spec.md   -> WHY: vision, feature ranking rationale, grounding
                                                     principle, positioning statement. Read first for intent.
Codebase_Intelligence_Platform_Build_Spec.md      -> HOW: DB schema (full DDL), API contract, folder
                                                     structure, env vars, Supabase setup, phase/task
                                                     tables, condensed functional specs (§7.1).
Feature_Task_Cross_Reference.md (this file)        -> WHAT + WHERE, fused: for every single feature,
                                                     the complete purpose/capabilities/outputs/value/
                                                     UX/example/grounding-behavior text, immediately
                                                     followed by the exact task IDs, tables, endpoints,
                                                     and dependency order that build it. Use this as
                                                     the primary scoping document when starting a new
                                                     Codex session focused on one feature or one task ID.
```
