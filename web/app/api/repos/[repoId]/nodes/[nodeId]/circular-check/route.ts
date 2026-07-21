import { NextResponse } from "next/server";

import { supabase } from "@/lib/supabaseClient";
import { isValidUuid } from "@/lib/validateIds";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ repoId: string; nodeId: string }> },
) {
  try {
    const { repoId, nodeId } = await params;

    if (!isValidUuid(repoId)) {
      return NextResponse.json({ error: "A valid repoId is required." }, { status: 400 });
    }

    if (!isValidUuid(nodeId)) {
      return NextResponse.json({ error: "A valid nodeId is required." }, { status: 400 });
    }

    const { data: edges, error } = await supabase
      .from("graph_edges")
      .select("src_node_id, dst_node_id")
      .eq("repo_id", repoId)
      .is("valid_to_commit_id", null);

    if (error) {
      return NextResponse.json(
        { error: "Failed to fetch graph edges for cycle detection.", details: error.message },
        { status: 500 },
      );
    }

    const adjacency = new Map<string, string[]>();
    for (const edge of edges ?? []) {
      const from = String(edge.src_node_id);
      const to = String(edge.dst_node_id);
      if (!adjacency.has(from)) {
        adjacency.set(from, []);
      }
      adjacency.get(from)?.push(to);
    }

    const visited = new Set<string>();
    const stackSet = new Set<string>();
    let cyclePath: string[] = [];

    function dfs(current: string, stack: string[]): boolean {
      visited.add(current);
      stack.push(current);
      stackSet.add(current);

      for (const neighbor of adjacency.get(current) ?? []) {
        if (!stackSet.has(neighbor)) {
          if (!visited.has(neighbor) && dfs(neighbor, stack)) {
            return true;
          }
        } else {
          const cycleStart = stack.indexOf(neighbor);
          cyclePath = stack.slice(cycleStart).concat(neighbor);
          return true;
        }
      }

      stack.pop();
      stackSet.delete(current);
      return false;
    }

    const hasCycle = dfs(nodeId, []);
    const path = hasCycle ? cyclePath : [];

    return NextResponse.json(
      {
        has_cycle: hasCycle,
        path,
      },
      { status: 200 },
    );
  } catch (error) {
    return NextResponse.json(
      { error: "Unexpected server error." },
      { status: 500 },
    );
  }
}
