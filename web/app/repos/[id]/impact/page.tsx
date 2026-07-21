"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";

import RepositoryGraph from "../../../../components/graph/RepositoryGraph";

interface GraphNode {
  id: string;
  name: string;
  type: string;
}

interface GraphEdge {
  src: string;
  dst: string;
  type: string;
}

interface GraphPayload {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

interface ImpactResponse {
  directly_affected: Array<{ node_id: string; name: string; type: string }>;
  transitively_affected: Array<{ node_id: string; name: string; type: string }>;
  risk_score: number;
}

interface CycleCheckResponse {
  has_cycle: boolean;
  path: string[];
}

export default function ImpactPage() {
  const params = useParams<{ id: string }>();
  const repoId = params?.id;
  const [graphData, setGraphData] = useState<GraphPayload | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string>("");
  const [impact, setImpact] = useState<ImpactResponse | null>(null);
  const [cycle, setCycle] = useState<CycleCheckResponse | null>(null);
  const [graphLoading, setGraphLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!repoId) {
      return;
    }

    let isMounted = true;
    async function loadGraph() {
      try {
        setGraphLoading(true);
        setError(null);
        const response = await fetch(`/api/repos/${repoId}/graph?snapshot=latest&type=service,api_endpoint,database,external_service,technology`);
        if (!response.ok) {
          throw new Error("Unable to load graph nodes.");
        }
        const payload = (await response.json()) as GraphPayload;
        if (isMounted) {
          setGraphData(payload);
          if (payload.nodes[0]) {
            setSelectedNodeId(payload.nodes[0].id);
          }
        }
      } catch (err) {
        if (isMounted) {
          setError(err instanceof Error ? err.message : "Unexpected error");
        }
      } finally {
        if (isMounted) {
          setGraphLoading(false);
        }
      }
    }

    void loadGraph();
    return () => {
      isMounted = false;
    };
  }, [repoId]);

  useEffect(() => {
    if (!repoId || !selectedNodeId) {
      return;
    }

    let isMounted = true;
    async function loadImpact() {
      try {
        setLoading(true);
        setError(null);
        const [impactResponse, cycleResponse] = await Promise.all([
          fetch(`/api/repos/${repoId}/nodes/${selectedNodeId}/edges?mode=impact`),
          fetch(`/api/repos/${repoId}/nodes/${selectedNodeId}/circular-check`),
        ]);

        if (!impactResponse.ok || !cycleResponse.ok) {
          throw new Error("Unable to load impact analysis.");
        }

        const impactPayload = (await impactResponse.json()) as ImpactResponse;
        const cyclePayload = (await cycleResponse.json()) as CycleCheckResponse;
        if (isMounted) {
          setImpact(impactPayload);
          setCycle(cyclePayload);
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

    void loadImpact();
    return () => {
      isMounted = false;
    };
  }, [repoId, selectedNodeId]);

  const selectedNode = useMemo(
    () => graphData?.nodes.find((node) => node.id === selectedNodeId) ?? null,
    [graphData, selectedNodeId],
  );

  if (graphLoading) {
    return <div className="flex min-h-screen items-center justify-center bg-zinc-50">Loading impact explorer...</div>;
  }

  if (error && !graphData) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50">
        <div className="rounded-xl border border-red-200 bg-white p-8 text-red-700">{error}</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-50 px-6 py-10">
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-zinc-500">Impact analysis</p>
          <h1 className="text-3xl font-semibold text-zinc-900">Node impact explorer</h1>
        </div>

        {graphData ? (
          <RepositoryGraph
            data={graphData}
            typeFilter="service,api_endpoint,database,external_service,technology"
            pickerMode
            selectedNodeId={selectedNodeId}
            onNodeSelect={(node) => setSelectedNodeId(node.id)}
          />
        ) : (
          <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-sm text-zinc-600">No graph data available.</div>
        )}

        {cycle?.has_cycle && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Circular dependency warning: this node participates in a cycle.
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-sm text-zinc-600">Loading impact data...</div>
        ) : error ? (
          <div className="rounded-2xl border border-red-200 bg-white p-8 text-sm text-red-700">{error}</div>
        ) : impact ? (
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-semibold text-zinc-900">Directly affected</h2>
              {impact.directly_affected.length === 0 ? (
                <p className="mt-4 text-sm text-zinc-500">No directly affected nodes found.</p>
              ) : (
                <ul className="mt-4 space-y-3">
                  {impact.directly_affected.map((item) => (
                    <li key={item.node_id} className="rounded-xl bg-zinc-50 px-4 py-3">
                      <div className="font-medium text-zinc-900">{item.name}</div>
                      <div className="text-sm text-zinc-500">{item.type}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-semibold text-zinc-900">Transitively affected</h2>
              {impact.transitively_affected.length === 0 ? (
                <p className="mt-4 text-sm text-zinc-500">No transitive impact found.</p>
              ) : (
                <ul className="mt-4 space-y-3">
                  {impact.transitively_affected.map((item) => (
                    <li key={item.node_id} className="rounded-xl bg-zinc-50 px-4 py-3">
                      <div className="font-medium text-zinc-900">{item.name}</div>
                      <div className="text-sm text-zinc-500">{item.type}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm lg:col-span-2">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-zinc-900">Impact score</h2>
                <div className="rounded-full bg-zinc-900 px-3 py-1 text-sm font-semibold text-white">
                  {impact.risk_score.toFixed(2)}
                </div>
              </div>
              <p className="mt-3 text-sm text-zinc-600">
                {selectedNode ? `Analysis for ${selectedNode.name}` : "Select a node to inspect its impact."}
              </p>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
