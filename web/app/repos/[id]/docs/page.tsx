"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";

import RepositoryChat from "../../../../components/chat/RepositoryChat";

interface DashboardPayload {
  service_count: number;
  contributor_count: number;
  languages: Record<string, number>;
}

interface ArchitectureSummary {
  node_count: number;
  edge_count: number;
  node_types: Array<{ type: string; count: number }>;
}

interface DecisionPayload {
  id: string;
  summary: string;
  confidence: string;
  question_type: string;
}

interface PortalPayload {
  dashboard: DashboardPayload;
  architecture_summary: ArchitectureSummary;
  decisions: DecisionPayload[];
}

export default function DocsPage() {
  const params = useParams<{ id: string }>();
  const repoId = params?.id;
  const [portal, setPortal] = useState<PortalPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!repoId) {
      return;
    }

    let isMounted = true;
    async function loadPortal() {
      try {
        setLoading(true);
        setError(null);
        const response = await fetch(`/api/repos/${repoId}/portal`);
        if (!response.ok) {
          throw new Error("Unable to load repository portal data.");
        }
        const payload = (await response.json()) as PortalPayload;
        if (isMounted) {
          setPortal(payload);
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

    void loadPortal();
    return () => {
      isMounted = false;
    };
  }, [repoId]);

  const languageSummary = useMemo(() => {
    const entries = Object.entries(portal?.dashboard.languages ?? {});
    return entries.length > 0 ? entries.map(([name, value]) => `${name} (${value})`).join(", ") : "No language breakdown available";
  }, [portal]);

  return (
    <div className="min-h-screen bg-zinc-50 px-6 py-10">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-zinc-500">Repository docs</p>
          <h1 className="text-3xl font-semibold text-zinc-900">Portal overview</h1>
          <p className="mt-2 text-sm text-zinc-600">A prose-style repository digest built from the dashboard, architecture, and decision data.</p>
        </div>

        {loading ? (
          <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-sm text-zinc-600">Loading portal overview...</div>
        ) : error ? (
          <div className="rounded-2xl border border-red-200 bg-white p-8 text-sm text-red-700">{error}</div>
        ) : portal ? (
          <div className="space-y-6">
            <section className="rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm">
              <h2 className="text-xl font-semibold text-zinc-900">Repository summary</h2>
              <p className="mt-4 text-sm leading-7 text-zinc-700">
                This repository currently exposes {portal.dashboard.service_count} services and {portal.dashboard.contributor_count} contributors. The language mix is centered around {languageSummary}, which gives a quick sense of the implementation footprint.
              </p>
            </section>

            <section className="rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm">
              <h2 className="text-xl font-semibold text-zinc-900">Architecture overview</h2>
              <p className="mt-4 text-sm leading-7 text-zinc-700">
                The live architecture graph contains {portal.architecture_summary.node_count} nodes and {portal.architecture_summary.edge_count} relationships. The dominant node types are {portal.architecture_summary.node_types.map((entry) => `${entry.type} (${entry.count})`).join(", ") || "not yet classified"}.
              </p>
            </section>

            <section className="rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm">
              <h2 className="text-xl font-semibold text-zinc-900">Key decisions</h2>
              <div className="mt-4 space-y-3">
                {portal.decisions.length > 0 ? portal.decisions.map((decision) => (
                  <div key={decision.id} className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
                    <div className="text-sm font-semibold text-zinc-900">{decision.question_type}</div>
                    {decision.confidence === "none" ? (
                      <p className="mt-2 text-sm font-medium text-zinc-600">No recorded rationale found</p>
                    ) : (
                      <p className="mt-2 text-sm leading-7 text-zinc-700">{decision.summary}</p>
                    )}
                    <div className="mt-3 text-xs uppercase tracking-[0.2em] text-zinc-500">Confidence: {decision.confidence}</div>
                  </div>
                )) : <p className="text-sm text-zinc-600">No decisions have been recorded yet.</p>}
              </div>
            </section>

            <RepositoryChat repoId={repoId ?? ""} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
