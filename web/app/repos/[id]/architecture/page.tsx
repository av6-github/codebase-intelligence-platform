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

export default function ArchitecturePage() {
  const params = useParams<{ id: string }>();
  const repoId = params?.id;
  const [data, setData] = useState<GraphPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!repoId) {
      return;
    }

    let isMounted = true;
    async function loadGraph() {
      try {
        setLoading(true);
        setError(null);
        const response = await fetch(`/api/repos/${repoId}/graph?snapshot=latest&type=service,api_endpoint,database,external_service`);
        if (!response.ok) {
          throw new Error("Unable to load architecture graph.");
        }

        const payload = (await response.json()) as GraphPayload;
        if (isMounted) {
          setData(payload);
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

    void loadGraph();
    return () => {
      isMounted = false;
    };
  }, [repoId]);

  const typeFilter = useMemo(() => "service,api_endpoint,database,external_service", []);

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center bg-zinc-50">Loading architecture graph...</div>;
  }

  if (error) {
    return <div className="flex min-h-screen items-center justify-center bg-zinc-50"><div className="rounded-xl border border-red-200 bg-white p-8">{error}</div></div>;
  }

  if (!data) {
    return <div className="flex min-h-screen items-center justify-center bg-zinc-50"><div className="rounded-xl border border-zinc-200 bg-white p-8">No graph data available.</div></div>;
  }

  return (
    <div className="min-h-screen bg-zinc-50 px-6 py-10">
      <div className="mx-auto flex max-w-7xl flex-col gap-4">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-zinc-500">Architecture view</p>
          <h1 className="text-3xl font-semibold text-zinc-900">System topology</h1>
        </div>
        <RepositoryGraph data={data} typeFilter={typeFilter} />
      </div>
    </div>
  );
}
