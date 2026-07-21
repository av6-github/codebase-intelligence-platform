"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";

import RepositoryGraph from "../../../../components/graph/RepositoryGraph";

interface Snapshot {
  id: string;
  commit_id: string;
  tag: string | null;
  is_milestone: boolean;
  created_at: string;
}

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

export default function TimelinePage() {
  const params = useParams<{ id: string }>();
  const repoId = params?.id;
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
  const [graphData, setGraphData] = useState<GraphPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [graphLoading, setGraphLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [graphError, setGraphError] = useState<string | null>(null);

  useEffect(() => {
    if (!repoId) {
      return;
    }

    let isMounted = true;
    async function loadSnapshots() {
      try {
        setLoading(true);
        const response = await fetch(`/api/repos/${repoId}/snapshots`);
        if (!response.ok) {
          throw new Error("Unable to load snapshots.");
        }

        const payload = (await response.json()) as Snapshot[];
        if (isMounted) {
          setSnapshots(payload);
          if (payload.length > 0) {
            setSelectedSnapshotId(payload[payload.length - 1].id);
          }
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

    void loadSnapshots();
    return () => {
      isMounted = false;
    };
  }, [repoId]);

  useEffect(() => {
    if (!repoId || !selectedSnapshotId) {
      return;
    }

    let isMounted = true;
    async function loadSnapshotGraph() {
      try {
        setGraphLoading(true);
        setGraphError(null);
        const response = await fetch(`/api/repos/${repoId}/snapshots/${selectedSnapshotId}/graph`);
        if (!response.ok) {
          throw new Error("Unable to load snapshot graph.");
        }

        const payload = (await response.json()) as GraphPayload;
        if (isMounted) {
          setGraphData(payload);
        }
      } catch (err) {
        if (isMounted) {
          setGraphError(err instanceof Error ? err.message : "Unexpected error");
          setGraphData(null);
        }
      } finally {
        if (isMounted) {
          setGraphLoading(false);
        }
      }
    }

    void loadSnapshotGraph();
    return () => {
      isMounted = false;
    };
  }, [repoId, selectedSnapshotId]);

  const selectedSnapshot = useMemo(
    () => snapshots.find((snapshot) => snapshot.id === selectedSnapshotId) ?? null,
    [snapshots, selectedSnapshotId],
  );

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center bg-zinc-50">Loading timeline...</div>;
  }

  if (error) {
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
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-zinc-500">Architecture timeline</p>
          <h1 className="text-3xl font-semibold text-zinc-900">Browse system states over time</h1>
          <p className="mt-2 text-sm text-zinc-600">
            This view shows discrete historical snapshots of the architecture, not a live feed.
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-zinc-900">Snapshot scrubber</h2>
            <div className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium uppercase tracking-[0.2em] text-zinc-600">
              {snapshots.length} points in time
            </div>
          </div>

          {loading ? (
            <div className="rounded-xl border border-dashed border-zinc-200 p-6 text-sm text-zinc-500">Loading snapshots...</div>
          ) : snapshots.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-200 p-6 text-sm text-zinc-500">No snapshots are available for this repository.</div>
          ) : (
            <>
              <div className="flex flex-col gap-3">
                <input
                  type="range"
                  min={0}
                  max={snapshots.length - 1}
                  step={1}
                  value={snapshots.findIndex((snapshot) => snapshot.id === selectedSnapshotId)}
                  onChange={(event) => {
                    const index = Number(event.target.value);
                    setSelectedSnapshotId(snapshots[index]?.id ?? null);
                  }}
                  className="w-full"
                />
                <div className="flex items-center justify-between text-sm text-zinc-500">
                  <span>{snapshots[0]?.created_at ? new Date(snapshots[0].created_at).toLocaleDateString() : "Start"}</span>
                  <span>{selectedSnapshot?.tag ?? selectedSnapshot?.commit_id ?? "Selected snapshot"}</span>
                  <span>{snapshots[snapshots.length - 1]?.created_at ? new Date(snapshots[snapshots.length - 1].created_at).toLocaleDateString() : "End"}</span>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {snapshots.map((snapshot, index) => (
                  <button
                    key={snapshot.id}
                    type="button"
                    onClick={() => setSelectedSnapshotId(snapshot.id)}
                    className={`rounded-full px-3 py-2 text-sm ${selectedSnapshotId === snapshot.id ? "bg-zinc-900 text-white" : snapshot.is_milestone ? "bg-amber-100 text-amber-800" : "bg-zinc-100 text-zinc-600"}`}
                  >
                    {snapshot.tag ?? `Snapshot ${index + 1}`}
                    {snapshot.is_milestone ? " • milestone" : ""}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {selectedSnapshot && (
          <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-zinc-900">Snapshot view</h3>
                <p className="text-sm text-zinc-600">
                  {selectedSnapshot.tag ?? "Unnamed snapshot"} · {new Date(selectedSnapshot.created_at).toLocaleString()}
                </p>
              </div>
              <div className="rounded-full border border-zinc-200 px-3 py-1 text-sm text-zinc-600">
                {selectedSnapshot.is_milestone ? "Milestone" : "Historical state"}
              </div>
            </div>
            {graphLoading ? (
              <div className="rounded-xl border border-dashed border-zinc-200 p-8 text-sm text-zinc-500">Loading snapshot graph...</div>
            ) : graphError ? (
              <div className="rounded-xl border border-red-200 bg-red-50 p-8 text-sm text-red-700">{graphError}</div>
            ) : graphData ? (
              <RepositoryGraph data={graphData} typeFilter="service,api_endpoint,database,external_service" />
            ) : (
              <div className="rounded-xl border border-dashed border-zinc-200 p-8 text-sm text-zinc-500">No graph data available for this snapshot.</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
