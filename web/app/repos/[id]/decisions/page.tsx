"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";

interface EvidenceNode {
  id: string;
  type: string | null;
  url: string | null;
  title: string | null;
}

interface DecisionRecord {
  id: string;
  repo_id: number;
  node_id: string;
  question_type: string;
  summary: string;
  confidence: "grounded" | "inferred" | "none";
  evidence_ids: string[];
  evidence_nodes: EvidenceNode[];
  generated_at: string;
}

interface GraphNode {
  id: string;
  name: string;
  type: string;
}

const QUESTION_TYPES = [
  { value: "why_created", label: "Why created" },
  { value: "why_adopted", label: "Why adopted" },
  { value: "why_migrated", label: "Why migrated" },
  { value: "why_redesigned", label: "Why redesigned" },
  { value: "business_flow_mapping", label: "Business flow" },
  { value: "legacy_recovery", label: "Legacy recovery" },
];

function badgeClasses(confidence: DecisionRecord["confidence"]) {
  switch (confidence) {
    case "grounded":
      return "bg-green-100 text-green-800 border-green-300";
    case "inferred":
      return "bg-yellow-100 text-yellow-800 border-yellow-300";
    default:
      return "bg-gray-100 text-gray-700 border-gray-300";
  }
}

function confidenceText(confidence: DecisionRecord["confidence"]) {
  switch (confidence) {
    case "grounded":
      return "Grounded";
    case "inferred":
      return "Inferred";
    default:
      return "None";
  }
}

export default function DecisionsPage() {
  const params = useParams<{ id: string }>();
  const repoId = params?.id;
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string>("");
  const [questionType, setQuestionType] = useState<string>(QUESTION_TYPES[0].value);
  const [decision, setDecision] = useState<DecisionRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!repoId) {
      return;
    }

    let isMounted = true;
    async function loadNodes() {
      try {
        const response = await fetch(`/api/repos/${repoId}/graph?snapshot=latest`);
        if (!response.ok) {
          throw new Error("Unable to load repository nodes.");
        }
        const payload = (await response.json()) as { nodes: GraphNode[] };
        if (isMounted) {
          setNodes(payload.nodes);
          if (payload.nodes[0]) {
            setSelectedNodeId(payload.nodes[0].id);
          }
        }
      } catch (err) {
        if (isMounted) {
          setError(err instanceof Error ? err.message : "Unexpected error");
        }
      }
    }

    void loadNodes();
    return () => {
      isMounted = false;
    };
  }, [repoId]);

  useEffect(() => {
    if (!repoId || !selectedNodeId) {
      return;
    }

    let isMounted = true;
    async function loadDecision() {
      try {
        setLoading(true);
        setError(null);
        const response = await fetch(`/api/repos/${repoId}/decisions?nodeId=${selectedNodeId}&questionType=${questionType}`);
        if (!response.ok) {
          throw new Error("Unable to load decision.");
        }

        const payload = (await response.json()) as DecisionRecord;
        if (isMounted) {
          setDecision(payload);
        }
      } catch (err) {
        if (isMounted) {
          setError(err instanceof Error ? err.message : "Unexpected error");
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    void loadDecision();
    return () => {
      isMounted = false;
    };
  }, [repoId, selectedNodeId, questionType]);

  const selectedNode = useMemo(() => nodes.find((node) => node.id === selectedNodeId) ?? null, [nodes, selectedNodeId]);

  return (
    <div className="min-h-screen bg-zinc-50 px-6 py-10">
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-zinc-500">Decision intelligence</p>
          <h1 className="text-3xl font-semibold text-zinc-900">Repository rationale cards</h1>
          <p className="mt-2 text-sm text-zinc-600">Each decision is grounded in evidence when available, and the confidence state is presented explicitly.</p>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="mb-2 block text-sm font-medium text-zinc-700" htmlFor="node-picker">
                Node
              </label>
              <select
                id="node-picker"
                value={selectedNodeId}
                onChange={(event) => setSelectedNodeId(event.target.value)}
                className="w-full rounded-xl border border-zinc-300 bg-white px-4 py-3 text-sm text-zinc-900"
              >
                {nodes.map((node) => (
                  <option key={node.id} value={node.id}>
                    {node.name} ({node.type})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium text-zinc-700" htmlFor="question-type-picker">
                Question type
              </label>
              <select
                id="question-type-picker"
                value={questionType}
                onChange={(event) => setQuestionType(event.target.value)}
                className="w-full rounded-xl border border-zinc-300 bg-white px-4 py-3 text-sm text-zinc-900"
              >
                {QUESTION_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {loading ? (
          <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-sm text-zinc-600">Loading decision...</div>
        ) : error ? (
          <div className="rounded-2xl border border-red-200 bg-white p-8 text-sm text-red-700">{error}</div>
        ) : decision ? (
          <div className={`rounded-3xl border p-6 shadow-sm ${decision.confidence === "grounded" ? "border-green-300 bg-green-50" : decision.confidence === "inferred" ? "border-yellow-300 bg-yellow-50" : "border-gray-300 bg-gray-50"}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className={`inline-flex rounded-full border px-3 py-1 text-sm font-semibold ${badgeClasses(decision.confidence)}`}>
                  {confidenceText(decision.confidence)}
                </div>
                <h2 className="mt-3 text-xl font-semibold text-zinc-900">{selectedNode?.name ?? "Selected node"}</h2>
                <p className="mt-1 text-sm text-zinc-600">{QUESTION_TYPES.find((type) => type.value === questionType)?.label}</p>
              </div>
              <div className="text-sm text-zinc-500">{decision.generated_at ? new Date(decision.generated_at).toLocaleString() : "Generated recently"}</div>
            </div>

            {decision.confidence === "none" ? (
              <div className="mt-6 rounded-2xl border border-gray-300 bg-white p-4 text-sm font-medium text-gray-700">
                No recorded rationale found
              </div>
            ) : (
              <>
                <div className="mt-6 rounded-2xl border border-white/70 bg-white/80 p-4 text-sm leading-7 text-zinc-700">
                  {decision.summary}
                </div>

                {decision.evidence_nodes.length > 0 ? (
                  <div className="mt-6">
                    <h3 className="text-sm font-semibold uppercase tracking-[0.2em] text-zinc-500">Evidence</h3>
                    <ul className="mt-3 space-y-2">
                      {decision.evidence_nodes.map((evidence) => (
                        <li key={evidence.id} className="rounded-xl border border-zinc-200 bg-white px-4 py-3">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <div className="text-sm font-semibold text-zinc-900">{evidence.title ?? evidence.type ?? "Evidence"}</div>
                              <div className="text-xs uppercase tracking-[0.2em] text-zinc-500">{evidence.type ?? "evidence"}</div>
                            </div>
                            {evidence.url ? (
                              <a href={evidence.url} target="_blank" rel="noreferrer" className="rounded-full bg-zinc-900 px-3 py-1 text-sm font-medium text-white">
                                Open link
                              </a>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
