# Codebase Intelligence Platform — Hackathon MVP Build Specification

> Derived from `Codebase_Intelligence_Platform_Build_Spec.md` and `Feature_Task_Cross_Reference.md`.
> This document does not redesign the product. It re-scopes it for **2 developers, 7 days, OpenAI
> Build Week judging**. All schema, tables, enums, the vector search RPC, folder structure, Track A /
> Track B separation, ingestion architecture, endpoint names, route paths, API contracts, naming
> conventions, the Grounding Standard, the evidence model, and the graph model are UNCHANGED and
> apply exactly as written in the original Build Spec. Only scope, priority, sequencing, and
> mandatory-vs-optional status change.

---

## 0. Core Narrative (what every feature must serve)

> "Turn a codebase into a living system that explains what it is, why it became this way, and what
> happens if you change it."

Three questions. Everything mandatory in this MVP exists to answer one of them:

| Question | Feature(s) |
|---|---|
| What exists today? | Repository Intelligence Dashboard, Architecture Explorer |
| Why does it exist? | Decision Intelligence (**primary differentiator**) |
| What happens if I modify it? | Change Impact Analysis |
| (the bridge between all three) | Evolution Timeline & Historical Snapshots |
| (the interface over all of it) | Repository Copilot (Chat) |
| (the presentation layer over all of it) | Continuous Living Documentation |

If a build decision doesn't serve one of these three questions, it doesn't happen this week.

---

## 1. Hard Constraints (unchanged from original spec)

Do NOT modify: database schema, Supabase schema, table definitions, enum definitions, the
`match_evidence()` vector search RPC, the folder structure (`ingestion/`, `web/`, `db/`, `shared/`),
Track A / Track B separation, the ingestion architecture, existing endpoint names, route paths, API
contracts, naming conventions, the Grounding Standard (§4 of the original spec), the evidence model,
or the graph model. Every task ID, endpoint, and table referenced below is copied verbatim from the
original Build Spec and Cross-Reference doc — nothing is renamed or re-derived.

What this doc changes: which of those already-designed tasks get built this week, in what order, and
what "done" means for a 7-day judged demo instead of a production system.

---

## 2. MVP Mandatory Features (in priority order)

### 🥇 Priority 1 — Decision Intelligence
The product's core differentiator. Gets first claim on both developers' time whenever there's a
conflict. Built exactly per the original spec's §4 Grounding Standard — no shortcuts on the
grounded/inferred/none flow, since a fabricated "why" is worse than no demo at all.
- Tables: `decisions`, `evidence_nodes`, `evidence_embeddings`
- Endpoint: `GET/POST /api/repos/:repoId/decisions`
- Tasks: A4 → A5 → A8 (data) · B8 → B9 (product)

### 🥈 Priority 2 — Repository Intelligence Dashboard
Entry point. Must load fast, must look impressive in the first 5 seconds of the demo.
- Tables: `graph_nodes`, `developers`, `commits`, `risk_scores`
- Endpoint: `GET /api/repos/:repoId/dashboard`
- Tasks: A1 → A7 (data) · B1 → B2 → B3 → B4 (product)

### 🥈 Priority 2 — Architecture Explorer
"What exists today." Reuses the Interactive Knowledge Graph component, filtered to
service/API/database/external-integration nodes.
- Tables: `graph_nodes`, `graph_edges`
- Endpoint: `GET /api/repos/:repoId/graph?snapshot=latest&type=`
- Tasks: A2 → A3 (data) · B5 (product)

### 🥉 Priority 3 — Evolution Timeline & Historical Snapshots
The bridge between "what exists" and "why." Milestone scrubber + point-in-time graph reconstruction.
- Tables: `snapshots`, `graph_nodes`, `graph_edges`
- Endpoints: `GET /api/repos/:repoId/snapshots`, `GET /api/repos/:repoId/snapshots/:snapshotId/graph`
- Tasks: A6 (data) · B7 (product)

### 🥉 Priority 3 — Change Impact Analysis
"What happens if I modify it." Reuses Dependency Explorer's edge traversal at 2-hop depth — no new
data model, just a different query mode on the same endpoint.
- Tables: `graph_edges`
- Endpoint: `GET /api/repos/:repoId/nodes/:nodeId/edges` (impact mode: outgoing, multi-hop)
- Tasks: A2 → A7 (data) · B6 (product)

### Priority 4 — Repository Copilot (Chat)
NOT a standalone chatbot. It is a thin orchestration layer that classifies a question and routes it
into whichever of the above four features already answers it, then renders that feature's existing
grounded/structured output inline in the chat thread. No new synthesis logic, no new grounding path —
it calls `retrievalRouter.ts` (already scoped in the original spec) and the same endpoints above.

| Example question | Routes to |
|---|---|
| "Why was Redis added?" | Decision Intelligence |
| "What did the architecture look like before Redis?" | Evolution Timeline |
| "What breaks if I remove Redis?" | Change Impact Analysis |
| "Explain this repository to a new engineer." | Continuous Living Documentation |

- Tables: `chat_sessions`, `chat_messages` (plus whatever the routed-to feature reads)
- Endpoint: `POST /api/repos/:repoId/chat`
- Tasks: B8 (router, shared with Decision Intelligence) → B14 (product)

### Priority 5 — Continuous Living Documentation
A presentation layer, not a new pipeline. Assembles Dashboard + Architecture Explorer + Decision
Intelligence output into doc-styled prose sections. Build LAST — if it's thin or missing, every
underlying feature is still independently demoable.
- Endpoint: `GET /api/repos/:repoId/portal` (reuses existing aggregation-only endpoint)
- Tasks: B17, scoped down to assemble only the five features above (no business-flow or story-mode
  sections, since those are Phase 2 — see §3).

---

## 3. Phase 2 / Stretch Goals (kept in the spec, not removed, not built this week)

These remain fully designed in the original spec and Cross-Reference doc and can be picked up
unmodified after Build Week. Do not spend hackathon time on any of them unless every Priority 1–5
feature above is demo-ready with time to spare:

- Developer Intelligence
- Bus Factor Analysis
- Repository Health Monitoring
- Growth Analytics
- Technology Adoption Explorer
- Repository Story Mode
- Dedicated Business Flow Explorer (and its dependent: Legacy System Understanding & Recovery)
- AI Onboarding Mode

Corresponding tasks not scheduled this week: A7's `growth_metrics.py` sub-step, B10, B11, B12, B13,
B15, B16. If Track A finishes early, A7's growth/bus-factor sub-scoring can be stubbed rather than
skipped so the tables aren't empty if a judge clicks around — but no UI is built for them.

---

## 4. 7-Day Schedule (2 developers, same Track A / Track B split as the original spec)

Task IDs below are identical to the original spec's §10 — this is a subset and reordering, not new
work.

### Day 1 — Foundation
- **Both:** P0.1–P0.5 (Supabase schema applied exactly as-is, repo scaffold, `shared/NAMING.md`, env
  files, confirm shared Supabase access). This must finish before anything else starts.
- **Track A:** Start A1 (clone + commit walker).
- **Track B:** Start B1 (Next.js scaffold) and B2 (seed script matching the schema exactly, so Track
  B never blocks on Track A's pipeline being real).

### Day 2 — Structural data + first UI
- **Track A:** Finish A1 → A2 (tree-sitter structure parser) → A3 (dependency manifest parser).
- **Track B:** B3 (repos + ingestion-status endpoints) → B4 (Dashboard). Dashboard is built and
  demoable against seed data today, independent of Track A's real progress.

### Day 3 — Architecture Explorer + evidence pipeline begins
- **Track A:** A4 (GitHub GraphQL crawler) → A5 (evidence embedder). This is the critical path for
  Decision Intelligence — start it early even though its UI comes later.
- **Track B:** B5 (Graph endpoint + Interactive Knowledge Graph UI, filtered for Architecture
  Explorer). Same component will be reused for Change Impact Analysis on Day 4.

### Day 4 — Timeline + Impact Analysis
- **Track A:** A6 (snapshot builder) → A7 (deterministic analytics — risk scores and critical-system
  scores only; skip the growth-metrics sub-step per §3).
- **Track B:** B6 (dependency/impact endpoints, reusing B5's graph work) → B7 (timeline endpoints +
  scrubber UI).

### Day 5 — Decision Intelligence (highest-priority feature gets a full day)
- **Track A:** A8 (node_evidence_links — relevance-scored linking between evidence and graph nodes,
  the direct input to Decision Intelligence).
- **Track B:** B8 (`groundingSchema.ts` + `retrievalRouter.ts`, implementing the original spec's §4
  flow exactly — this is not negotiable, it's what makes the demo's answers trustworthy) → B9
  (Decisions endpoint + UI). Both developers pair on B9/A8 handoff if either track runs ahead.

### Day 6 — Integration, Chat orchestrator, Living Documentation
- **Both:** I1–I5 from the original spec's Phase 2 (run the pipeline end-to-end against one real
  demo repo, point the UI at real data, verify the Grounding Standard actually returns both
  `'grounded'` and `'none'` on appropriate nodes).
- **Track A:** A9 (job worker hardening — retries on GitHub/OpenAI rate limits) so the live ingestion
  doesn't stall mid-demo.
- **Track B:** B14 (Search + Chat, wired as the orchestrator described in §2 Priority 4) → B17
  (Portal, scoped to Living Documentation only per §2 Priority 5).

### Day 7 — Polish + demo rehearsal
- **Both:** Subset of the original spec's Phase 3 polish checklist — only what's visible in the demo
  path: loading/empty states (X1) and citation UI (X3) on Decision Intelligence, Timeline,
  Architecture Explorer, and Chat; error handling (X2) on the same four; confidence badges (X4)
  wherever a decision is shown. Skip X5 unless Day 6 revealed real instability.
- **Both:** Full run-through of the demo flow (§5) at least twice, on the actual target repo, timed.

---

## 5. Demo Flow (judging-optimized narrative)

1. **Dashboard** — land on the repo, see it summarized in seconds ("what am I looking at").
2. **Architecture Explorer** — click into the live graph, show services and dependencies ("what
   exists today").
3. **Evolution Timeline** — scrub back to an earlier milestone, show the graph reshaping ("how did
   we get here").
4. **Decision Intelligence** — click a technology node (e.g., a cache or queue), show the grounded
   "why was this adopted" card with real citations. This is the moment that should land with judges.
5. **Change Impact Analysis** — pick that same node, show the blast radius if it were removed
   ("what happens if I touch this").
6. **Chat** — ask "Why was X added?" then "What breaks if I remove it?" then "Explain this repo to a
   new engineer" in the same chat thread, showing it route live into steps 4, 5, and Living
   Documentation without leaving the conversation.
7. **Continuous Living Documentation** — close by showing the assembled doc view, reinforcing that
   everything above is one coherent system, not five separate tools.

---

## 6. Definition of Done (hackathon version)

```
Day 1 done  = schema applied, both engineers see empty tables in Supabase, scaffolds exist.
Day 4 done  = Dashboard, Architecture Explorer, Timeline, and Impact Analysis all render against
              real data for at least one target repo (seed data acceptable for anything Track A
              hasn't caught up on yet).
Day 5 done  = Decision Intelligence returns real grounded answers (with citations) for at least one
              adopted technology in the demo repo, and correctly returns confidence='none' for at
              least one low-evidence node.
Day 6 done  = Chat correctly routes all four example questions in §2 to the right underlying
              feature; Living Documentation page renders and links into all four.
Day 7 done  = Demo flow (§5) runs start-to-finish twice without an error state, on the actual repo
              being demoed, in under the judging time limit.
```

If Day 5 is at risk, the schedule protects it explicitly: Decision Intelligence must not slip past
Day 5, even if Timeline or Impact Analysis have to absorb the delay, because it is the feature the
entire narrative and judging pitch depends on.
