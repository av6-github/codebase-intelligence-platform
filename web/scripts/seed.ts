/**
 * Seeds a representative Codebase Intelligence repository.
 *
 * Run from web/: npx tsx scripts/seed.ts
 *
 * This script now loads .env.local automatically (no need for --env-file flag).
 *
 * On macOS/Linux:
 *   npx tsx scripts/seed.ts
 * On Windows PowerShell:
 *   npx tsx scripts/seed.ts
 */
import "dotenv/config";
import { supabase } from "../lib/supabaseClient";
import type {
  ConfidenceLevel,
  EdgeType,
  EvidenceType,
  NodeType,
  QuestionType,
} from "../lib/types";

type Row = { id: string };

const nodeTypes: NodeType[] = [
  "service", "file", "function", "class", "developer", "api_endpoint", "database", "technology", "external_service",
];
const edgeTypes: EdgeType[] = [
  "depends_on", "calls", "imports", "owns", "co_changes_with", "introduced_in", "deprecated_in", "references", "authored_by", "reviewed_by", "linked_to",
];
const evidenceTypes: EvidenceType[] = ["commit", "pull_request", "issue", "discussion", "rfc", "release"];
const questionTypes: QuestionType[] = ["why_created", "why_adopted", "why_migrated", "why_redesigned", "business_flow_mapping"];
const confidenceLevels: ConfidenceLevel[] = ["grounded", "inferred", "none", "grounded", "inferred"];

function daysAgo(days: number) {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

function fakeSha(index: number) {
  return `${index.toString(16).padStart(2, "0")}${"a1b2c3d4e5f60718293a4b5c6d7e8f90".repeat(2)}`.slice(0, 40);
}

// PostgREST accepts pgvector input in its textual representation.
function fakeEmbedding(seed: number) {
  const values = Array.from({ length: 1536 }, (_, index) => {
    const value = ((seed * 97 + index * 31) % 2001) / 1000 - 1;
    return value.toFixed(3);
  });
  return `[${values.join(",")}]`;
}

async function insert<T extends Row>(table: string, rows: Record<string, unknown> | Record<string, unknown>[]): Promise<T[]> {
  const { data, error } = await supabase.from(table).insert(rows).select();
  if (error) throw new Error(`${table}: ${error.message}`);
  return data as T[];
}

async function main() {
  const { data: repo, error: repoError } = await supabase
    .from("repos")
    .upsert({
      github_owner: "acme-engineering",
      github_repo: "commerce-platform",
      default_branch: "main",
      clone_url: "https://github.com/acme-engineering/commerce-platform.git",
    }, { onConflict: "github_owner,github_repo" })
    .select()
    .single();
  if (repoError) throw new Error(`repos: ${repoError.message}`);

  const repoId = repo.id;
  const developers = await insert<Row>("developers", Array.from({ length: 10 }, (_, index) => ({
    repo_id: repoId,
    username: ["maya.chen", "liam.patel", "sofia.martin", "noah.kim", "ava.wilson", "ethan.brown", "olivia.davis", "lucas.garcia", "mia.taylor", "james.moore"][index],
    email: `engineer${index + 1}@acme.example`,
    display_name: ["Maya Chen", "Liam Patel", "Sofia Martin", "Noah Kim", "Ava Wilson", "Ethan Brown", "Olivia Davis", "Lucas Garcia", "Mia Taylor", "James Moore"][index],
    first_commit_at: daysAgo(420 - index * 8),
    last_commit_at: daysAgo(index * 3 + 1),
  })));

  await insert("ingestion_jobs", [
    { repo_id: repoId, status: "completed", stage: "analytics", progress: 100, started_at: daysAgo(15), finished_at: daysAgo(14) },
    { repo_id: repoId, status: "completed", stage: "snapshot", progress: 100, started_at: daysAgo(8), finished_at: daysAgo(8) },
    { repo_id: repoId, status: "running", stage: "embed", progress: 68, started_at: daysAgo(0.15) },
    { repo_id: repoId, status: "queued", stage: "clone", progress: 0 },
    { repo_id: repoId, status: "failed", stage: "github_crawl", progress: 42, error: "GitHub API rate limit reached", started_at: daysAgo(3), finished_at: daysAgo(3) },
  ]);

  const commitMessages = ["Initialize commerce platform", "Add checkout domain model", "Create catalog service", "Implement inventory reservation", "Add Stripe payment adapter", "Expose orders API", "Improve tax calculation", "Add audit logging", "Refactor pricing rules", "Document deployment workflow"];
  const commits = await insert<Row>("commits", Array.from({ length: 50 }, (_, index) => ({
    repo_id: repoId,
    sha: fakeSha(index + 1),
    developer_id: developers[index % developers.length].id,
    message: `${commitMessages[index % commitMessages.length]} (#${100 + index})`,
    committed_at: daysAgo(180 - index * 3),
    is_merge: index % 12 === 0,
    additions: 12 + (index * 17) % 320,
    deletions: (index * 11) % 90,
    files_changed: 1 + index % 14,
  })));

  const nodeNames = ["api-gateway", "catalog-service", "checkout-service", "order-service", "payment-service", "inventory-service", "src/api/orders.ts", "src/api/catalog.ts", "src/services/checkout.ts", "src/services/payments.ts", "createOrder", "calculateTax", "reserveInventory", "capturePayment", "OrderService", "CatalogRepository", "PaymentGateway", "InventoryAllocator", "Maya Chen", "Liam Patel", "/api/orders", "/api/checkout", "/api/catalog", "/api/payments/webhook", "orders", "products", "inventory", "payments", "PostgreSQL", "Redis", "TypeScript", "Next.js", "Supabase", "Stripe", "GitHub Actions", "Sentry", "OpenAI", "SendGrid", "feature-flags", "warehouse-api"];
  const nodes = await insert<Row>("graph_nodes", nodeNames.map((name, index) => ({
    repo_id: repoId,
    type: nodeTypes[index % nodeTypes.length],
    name,
    path: index < 18 ? `src/${name.replaceAll(" ", "-").replaceAll("/", "_")}.ts` : null,
    metadata: { language: index < 18 ? "TypeScript" : undefined, seeded: true, ordinal: index + 1 },
    first_seen_commit_id: commits[index % 18].id,
    last_seen_commit_id: commits[32 + index % 18].id,
    is_deleted: index === 38,
  })));

  await insert("graph_edges", Array.from({ length: 60 }, (_, index) => ({
    repo_id: repoId,
    src_node_id: nodes[index % nodes.length].id,
    dst_node_id: nodes[(index * 7 + 3) % nodes.length].id,
    type: edgeTypes[index % edgeTypes.length],
    weight: Number((0.4 + (index % 7) * 0.2).toFixed(1)),
    metadata: { source: index % 2 ? "static-analysis" : "git-history", seeded: true },
    valid_from_commit_id: commits[index % commits.length].id,
    valid_to_commit_id: index % 9 === 0 ? commits[Math.min(index + 5, 49)].id : null,
  })));

  await insert("snapshots", [0, 12, 24, 36, 49].map((commitIndex, index) => ({
    repo_id: repoId,
    commit_id: commits[commitIndex].id,
    tag: index === 0 ? "v0.1.0" : index === 2 ? "v0.5.0" : index === 4 ? "v1.0.0" : null,
    is_milestone: index === 2 || index === 4,
    node_count: 12 + index * 7,
    edge_count: 16 + index * 11,
    created_at: commits[commitIndex] ? daysAgo(180 - commitIndex * 3) : undefined,
  })));

  const evidence = await insert<Row>("evidence_nodes", Array.from({ length: 15 }, (_, index) => ({
    repo_id: repoId,
    type: evidenceTypes[index % evidenceTypes.length],
    external_id: `${evidenceTypes[index % evidenceTypes.length]}-${index + 1}`,
    url: `https://github.com/acme-engineering/commerce-platform/${evidenceTypes[index % evidenceTypes.length]}/${index + 1}`,
    title: `Commerce platform ${evidenceTypes[index % evidenceTypes.length].replaceAll("_", " ")} ${index + 1}`,
    body_text: `Seeded evidence describing the rationale, implementation, and rollout of commerce platform change ${index + 1}.`,
    author_developer_id: developers[index % developers.length].id,
    created_at_source: daysAgo(150 - index * 7),
    linked_commit_id: commits[index * 3].id,
    metadata: { labels: index % 2 ? ["backend"] : ["architecture", "priority"], seeded: true },
  })));

  await insert("evidence_embeddings", evidence.map((item, index) => ({
    evidence_node_id: item.id,
    chunk_index: 0,
    chunk_text: `Embedding chunk for seeded evidence ${index + 1}: commerce platform architecture and delivery context.`,
    embedding: fakeEmbedding(index + 1),
  })));

  await insert("decisions", questionTypes.map((questionType, index) => ({
    repo_id: repoId,
    node_id: nodes[index * 4].id,
    question_type: questionType,
    summary: index === 2 ? "The migration rationale is unavailable in the indexed repository evidence." : `Seeded ${questionType.replaceAll("_", " ")} analysis for ${nodeNames[index * 4]}.`,
    confidence: confidenceLevels[index],
    evidence_ids: confidenceLevels[index] === "none" ? [] : [evidence[index].id, evidence[index + 5].id],
    raw_llm_response: { model: "seed-data", grounded: confidenceLevels[index] === "grounded", generated_for: questionType },
  })));

  await insert("risk_scores", nodes.slice(0, 15).map((node, index) => ({
    node_id: node.id,
    score: Number((0.18 + index * 0.05).toFixed(2)),
    factors: { bus_factor: 1 + index % 4, change_frequency: 2 + index % 7, dependency_fanin: index % 6, seeded: true },
  })));

  const [session] = await insert<Row>("chat_sessions", { repo_id: repoId });
  await insert("chat_messages", [
    { session_id: session.id, role: "user", content: "Why was the checkout service created?", citations: [] },
    { session_id: session.id, role: "assistant", content: "It separated checkout orchestration from catalog and order processing as the payment flow grew.", citations: [evidence[0].id, evidence[6].id] },
    { session_id: session.id, role: "user", content: "Which dependencies make it risky to change?", citations: [] },
    { session_id: session.id, role: "assistant", content: "Payment, inventory, and order integrations create the largest change surface; review their contracts before deployment.", citations: [evidence[2].id, evidence[8].id] },
  ]);

  console.log(`Seeded ${repo.github_owner}/${repo.github_repo} (${repoId}).`);
}

main().catch((error) => {
  console.error("Seed failed:", error);
  process.exitCode = 1;
});
