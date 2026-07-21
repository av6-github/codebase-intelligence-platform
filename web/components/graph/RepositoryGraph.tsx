"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { BookOpen, Boxes, BrainCircuit, FileCode2, Network, ShieldAlert, Sparkles, Workflow } from "lucide-react";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false });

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

interface RepositoryGraphProps {
  data: { nodes: GraphNode[]; edges: GraphEdge[] };
  typeFilter?: string;
  selectedNodeId?: string | null;
  onNodeSelect?: (node: GraphNode) => void;
  pickerMode?: boolean;
}

const TYPE_STYLES: Record<string, { color: string; icon: typeof FileCode2 }> = {
  service: { color: "#2563eb", icon: Boxes },
  file: { color: "#6b7280", icon: FileCode2 },
  function: { color: "#7c3aed", icon: Sparkles },
  class: { color: "#dc2626", icon: BookOpen },
  developer: { color: "#0f766e", icon: BrainCircuit },
  api_endpoint: { color: "#ea580c", icon: Workflow },
  database: { color: "#0891b2", icon: Network },
  technology: { color: "#84cc16", icon: ShieldAlert },
  external_service: { color: "#f59e0b", icon: ShieldAlert },
};

const EDGE_STYLES: Record<string, { color: string; dash?: number[] }> = {
  depends_on: { color: "#64748b" },
  calls: { color: "#2563eb" },
  imports: { color: "#7c3aed", dash: [4, 4] },
  owns: { color: "#dc2626" },
  co_changes_with: { color: "#0f766e", dash: [2, 3] },
  introduced_in: { color: "#f59e0b", dash: [6, 3] },
  deprecated_in: { color: "#b91c1c" },
  references: { color: "#0891b2", dash: [1, 2] },
  authored_by: { color: "#84cc16" },
  reviewed_by: { color: "#8b5cf6" },
  linked_to: { color: "#475569" },
};

const DEFAULT_COLOR = "#94a3b8";

type TabKey = "overview" | "dependencies" | "decisions" | "ownership" | "risk";

function RepositoryGraph({ data, typeFilter, selectedNodeId, onNodeSelect, pickerMode = false }: RepositoryGraphProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>("overview");

  useEffect(() => {
    if (!selectedNodeId) {
      return;
    }
    const matched = data.nodes.find((node) => node.id === selectedNodeId) ?? null;
    setSelectedNode(matched);
  }, [data.nodes, selectedNodeId]);

  function handleNodeClick(node: GraphNode) {
    setSelectedNode(node);
    onNodeSelect?.(node);
  }

  const graphData = useMemo(() => {
    const nodes = data.nodes.map((node) => ({
      id: node.id,
      name: node.name,
      type: node.type,
      val: node.id === selectedNodeId ? 6 : 4,
      color: TYPE_STYLES[node.type]?.color ?? DEFAULT_COLOR,
    }));

    return {
      nodes,
      links: data.edges.map((edge) => ({
        source: edge.src,
        target: edge.dst,
        type: edge.type,
        color: EDGE_STYLES[edge.type]?.color ?? DEFAULT_COLOR,
        dash: EDGE_STYLES[edge.type]?.dash,
      })),
    };
  }, [data, selectedNodeId]);

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [selectedNode]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_360px]">
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-zinc-900">Architecture graph</h2>
            <p className="text-sm text-zinc-500">{pickerMode ? "Click a node to select it for impact analysis" : typeFilter ? `Filtered to ${typeFilter}` : "Full repository graph"}</p>
          </div>
          <div className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium uppercase tracking-[0.2em] text-zinc-600">
            {graphData.nodes.length} nodes
          </div>
        </div>

        <div className="h-140 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-950/95">
          <ForceGraph2D
            graphData={graphData}
            nodeCanvasObject={(node, ctx, globalScale) => {
              const typedNode = node as typeof node & { name: string; color: string; type: string };
              const size = 6 / globalScale;
              const style = TYPE_STYLES[typedNode.type] ?? { color: DEFAULT_COLOR, icon: FileCode2 };
              const Icon = style.icon;

              ctx.beginPath();
              ctx.arc(typedNode.x ?? 0, typedNode.y ?? 0, size + 2, 0, 2 * Math.PI, false);
              ctx.fillStyle = "rgba(255,255,255,0.24)";
              ctx.fill();

              ctx.beginPath();
              ctx.arc(typedNode.x ?? 0, typedNode.y ?? 0, size, 0, 2 * Math.PI, false);
              ctx.fillStyle = style.color;
              ctx.fill();

              ctx.save();
              ctx.translate((typedNode.x ?? 0) + 10, (typedNode.y ?? 0) - 10);
              ctx.fillStyle = "white";
              ctx.font = `${Math.max(10, 12 / globalScale)}px sans-serif`;
              ctx.fillText(typedNode.name, 0, 0);
              ctx.restore();

              ctx.save();
              ctx.translate((typedNode.x ?? 0) - 5, (typedNode.y ?? 0) - 6);
              ctx.fillStyle = "#ffffff";
              ctx.font = `${Math.max(10, 12 / globalScale)}px sans-serif`;
              ctx.fillText("◉", 0, 0);
              ctx.restore();

              ctx.save();
              ctx.translate((typedNode.x ?? 0) - 6, (typedNode.y ?? 0) - 6);
              ctx.fillStyle = "rgba(255,255,255,0.95)";
              ctx.font = `${Math.max(10, 12 / globalScale)}px sans-serif`;
              ctx.fillText("", 0, 0);
              ctx.restore();

              ctx.save();
              ctx.translate((typedNode.x ?? 0) - 6, (typedNode.y ?? 0) - 6);
              ctx.fillStyle = "rgba(255,255,255,0.95)";
              ctx.font = `${Math.max(10, 12 / globalScale)}px sans-serif`;
              ctx.fillText("", 0, 0);
              ctx.restore();
            }}
            linkCanvasObject={(link, ctx) => {
              const typedLink = link as typeof link & { source: string; target: string; color: string; dash?: number[] };
              const source = typedLink.source as { x?: number; y?: number };
              const target = typedLink.target as { x?: number; y?: number };
              if (!source || !target) {
                return;
              }

              ctx.beginPath();
              ctx.moveTo(source.x ?? 0, source.y ?? 0);
              ctx.lineTo(target.x ?? 0, target.y ?? 0);
              ctx.strokeStyle = typedLink.color;
              ctx.lineWidth = 1.2;
              if (typedLink.dash) {
                ctx.setLineDash(typedLink.dash);
              }
              ctx.stroke();
              ctx.setLineDash([]);
            }}
            nodeLabel={(node) => `${(node as GraphNode).name} (${(node as GraphNode).type})`}
            onNodeClick={(node) => handleNodeClick(node as GraphNode)}
            cooldownTicks={100}
            enableNodeDrag={false}
            enablePanInteraction={true}
            enableZoomInteraction={true}
          />
        </div>
      </div>

      {!pickerMode ? (
      <aside ref={containerRef} className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
        {selectedNode ? (
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium uppercase tracking-[0.2em] text-zinc-500">Selected node</p>
                <h3 className="mt-1 text-xl font-semibold text-zinc-900">{selectedNode.name}</h3>
                <p className="text-sm text-zinc-500">{selectedNode.type}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNode(null)}
                className="rounded-full border border-zinc-200 px-3 py-1 text-sm text-zinc-600"
              >
                Clear
              </button>
            </div>

            <div className="mt-4 flex gap-2">
              {(["overview", "dependencies", "decisions", "ownership", "risk"] as TabKey[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`rounded-full px-3 py-1 text-sm ${activeTab === tab ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-600"}`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div className="mt-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-600">
              {activeTab === "overview" && <p>Overview content will be wired to a dedicated endpoint soon.</p>}
              {activeTab === "dependencies" && <p>Dependency context will be loaded from the graph relationships.</p>}
              {activeTab === "decisions" && <p>Architecture decisions will appear here once the decision API is connected.</p>}
              {activeTab === "ownership" && <p>Ownership details will be plugged in later.</p>}
              {activeTab === "risk" && <p>Risk signals and alerts will be surfaced here later.</p>}
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col justify-center rounded-xl border border-dashed border-zinc-200 bg-zinc-50 p-8 text-center text-sm text-zinc-600">
            <p className="text-lg font-semibold text-zinc-800">Select a node</p>
            <p className="mt-2">Click a node in the graph to inspect its architecture details.</p>
          </div>
        )}
      </aside>
      ) : selectedNode ? (
        <aside className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-zinc-500">Selected for impact</p>
          <h3 className="mt-1 text-xl font-semibold text-zinc-900">{selectedNode.name}</h3>
          <p className="text-sm text-zinc-500">{selectedNode.type}</p>
        </aside>
      ) : (
        <aside className="rounded-2xl border border-dashed border-zinc-200 bg-zinc-50 p-8 text-center text-sm text-zinc-600">
          Click a node in the graph to analyze its impact.
        </aside>
      )}
    </div>
  );
}

export default RepositoryGraph;
