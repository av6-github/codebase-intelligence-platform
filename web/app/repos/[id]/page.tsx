"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

interface DashboardResponse {
  languages: Record<string, number>;
  service_count: number;
  contributor_count: number;
  critical_systems: Array<{ node_id: string; name: string; score: number }>;
  risk_indicators: Array<{ node_id: string; name: string; score: number; top_factor: string | null }>;
  active_development_areas: Array<{ node_id: string; name: string; recent_commit_count: number }>;
}

function DashboardPageContent() {
  const params = useParams<{ id: string }>();
  const repoId = params?.id;
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!repoId) {
      return;
    }

    let isMounted = true;
    async function loadDashboard() {
      try {
        setLoading(true);
        setError(null);
        const response = await fetch(`/api/repos/${repoId}/dashboard`);
        if (!response.ok) {
          throw new Error("Unable to load dashboard data.");
        }

        const payload = (await response.json()) as DashboardResponse;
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

    void loadDashboard();
    return () => {
      isMounted = false;
    };
  }, [repoId]);

  const pieData = useMemo(
    () => Object.entries(data?.languages ?? {}).map(([name, value]) => ({ name, value })),
    [data],
  );

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-6 py-12 text-zinc-600">
        Loading dashboard...
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-6 py-12">
        <div className="rounded-xl border border-red-200 bg-white p-8 text-center shadow-sm">
          <h2 className="text-lg font-semibold text-red-700">Unable to load dashboard</h2>
          <p className="mt-2 text-sm text-zinc-600">{error}</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-6 py-12">
        <div className="rounded-xl border border-zinc-200 bg-white p-8 text-center shadow-sm">
          <h2 className="text-lg font-semibold text-zinc-800">No dashboard data available yet</h2>
          <p className="mt-2 text-sm text-zinc-600">This repository has no visible graph data to summarize.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-50 px-6 py-10 text-zinc-900">
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-zinc-500">Repository dashboard</p>
          <h1 className="text-3xl font-semibold">Repository insights</h1>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-zinc-900">Explore the repository docs and chat experience</p>
              <p className="mt-1 text-sm text-zinc-600">Open the prose portal, ask questions, and review the latest rationale.</p>
            </div>
            <Link href={`/repos/${repoId}/docs`} className="rounded-full bg-zinc-900 px-4 py-2 text-sm font-semibold text-white">
              Open docs & chat
            </Link>
          </div>
        </div>

        <section className="grid gap-4 md:grid-cols-3">
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-zinc-500">Languages</p>
            <p className="mt-2 text-2xl font-semibold">{Object.keys(data.languages).length}</p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-zinc-500">Services</p>
            <p className="mt-2 text-2xl font-semibold">{data.service_count}</p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-zinc-500">Contributors</p>
            <p className="mt-2 text-2xl font-semibold">{data.contributor_count}</p>
          </div>
        </section>

        <section className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold">Language mix</h2>
            {pieData.length === 0 ? (
              <div className="mt-6 rounded-xl border border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-500">
                No language metadata available yet.
              </div>
            ) : (
              <div className="mt-6 h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={pieData} dataKey="value" nameKey="name" outerRadius={90} label>
                      {pieData.map((entry, index) => (
                        <Cell key={`${entry.name}-${index}`} fill={["#2563eb", "#7c3aed", "#0f766e", "#dc2626", "#ea580c"][index % 5]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value) => `${value}%`} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold">Critical systems</h2>
            {data.critical_systems.length === 0 ? (
              <div className="mt-6 rounded-xl border border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-500">
                No risk scores available yet.
              </div>
            ) : (
              <ul className="mt-4 space-y-3">
                {data.critical_systems.map((item) => (
                  <li key={item.node_id} className="flex items-center justify-between rounded-xl bg-zinc-50 px-4 py-3">
                    <span className="font-medium">{item.name}</span>
                    <span className="text-sm font-semibold text-rose-600">{item.score.toFixed(1)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold">Top risk indicators</h2>
            {data.risk_indicators.length === 0 ? (
              <div className="mt-6 rounded-xl border border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-500">
                No risk indicators available yet.
              </div>
            ) : (
              <ul className="mt-4 space-y-3">
                {data.risk_indicators.map((item) => (
                  <li key={item.node_id} className="rounded-xl bg-zinc-50 px-4 py-3">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{item.name}</span>
                      <span className="text-sm font-semibold text-amber-600">{item.score.toFixed(1)}</span>
                    </div>
                    <p className="mt-1 text-sm text-zinc-600">Top factor: {item.top_factor ?? "n/a"}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold">Active development areas</h2>
            {data.active_development_areas.length === 0 ? (
              <div className="mt-6 rounded-xl border border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-500">
                No recent activity detected in the last 90 days.
              </div>
            ) : (
              <ul className="mt-4 space-y-3">
                {data.active_development_areas.map((item) => (
                  <li key={item.node_id} className="flex items-center justify-between rounded-xl bg-zinc-50 px-4 py-3">
                    <span className="font-medium">{item.name}</span>
                    <span className="text-sm text-zinc-600">{item.recent_commit_count} commits</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

export default function RepoDashboardPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-zinc-50">Loading dashboard...</div>}>
      <DashboardPageContent />
    </Suspense>
  );
}
