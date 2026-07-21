from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any

from .config import Settings
from .db_client import Database
from .local_embeddings import embed_texts


def build_node_context(
    name: str,
    node_type: str,
    path: str | None,
    metadata: dict[str, Any] | None,
) -> str:
    """Build a searchable text context for a graph node."""
    parts = [f"type: {node_type}", f"name: {name}"]
    if path:
        parts.append(f"path: {path}")
    if metadata:
        for key in ("language", "dependency_group", "source_file", "version"):
            if key in metadata:
                parts.append(f"{key}: {metadata[key]}")
    return "\n".join(parts)


def link_nodes_to_evidence(
    *,
    db: Database,
    repo_id: str,
    min_similarity: float = 0.65,
    batch_size: int = 32,
    max_evidence_per_node: int = 10,
) -> dict[str, int]:
    """
    Compute relevance scores between graph_nodes and evidence_nodes via embedding
    similarity, and populate node_evidence_links.
    """
    counts = {"nodes_processed": 0, "links_created": 0, "nodes_skipped": 0}

    # 1. Fetch target nodes
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                select id, type::text, name, path, metadata
                from graph_nodes
                where repo_id = %s
                  and type in ('service', 'technology', 'file', 'function', 'class')
                order by
                  case type::text
                    when 'service' then 1 when 'technology' then 2
                    when 'file' then 3 when 'class' then 4 when 'function' then 5
                  end
                """,
                (repo_id,),
            )
            nodes = [
                {"id": str(r[0]), "type": r[1], "name": r[2], "path": r[3],
                 "metadata": r[4] if isinstance(r[4], dict) else {}}
                for r in cur.fetchall()
            ]

    if not nodes:
        print("  No nodes to link.")
        return counts

    print(f"  Linking {len(nodes)} nodes to evidence...")

    # 2. Batch-embed all node contexts
    contexts = [build_node_context(n["name"], n["type"], n["path"], n["metadata"]) for n in nodes]
    print(f"  Embedding {len(contexts)} node contexts...")
    all_vectors = embed_texts(contexts, batch_size=batch_size)

    # 3. For each node, find matching evidence — keep ONE connection open for all match_evidence calls
    total = len(nodes)
    with db.connect() as conn:
        for idx, (node, vector) in enumerate(zip(nodes, all_vectors)):
            if (idx + 1) % 100 == 0:
                print(f"    Progress: {idx + 1}/{total} nodes ({counts['links_created']} links)...")

            node_id = node["id"]

            # Skip if already linked
            with conn.cursor() as cur:
                cur.execute("select count(*) from node_evidence_links where node_id = %s", (node_id,))
                if cur.fetchone()[0] > 0:
                    counts["nodes_skipped"] += 1
                    continue

            # Call match_evidence RPC
            matches: list[tuple[str, float]] = []
            try:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        select evidence_node_id, similarity
                        from match_evidence(
                          query_embedding := %s::vector,
                          match_repo_id := %s,
                          match_count := %s,
                          min_similarity := %s
                        )
                        """,
                        (vector, repo_id, max_evidence_per_node, min_similarity),
                    )
                    matches = [(str(r[0]), float(r[1])) for r in cur.fetchall()]
            except Exception as e:
                print(f"    Warning: match_evidence failed for node {node_id[:8]}: {e}")
                counts["nodes_skipped"] += 1
                continue

            if not matches:
                counts["nodes_skipped"] += 1
                continue

            # Group by evidence_node_id, take max similarity
            evidence_scores: dict[str, float] = {}
            for ev_id, sim in matches:
                if ev_id not in evidence_scores or sim > evidence_scores[ev_id]:
                    evidence_scores[ev_id] = sim

            # Insert links
            with conn.cursor() as cur:
                for ev_id, relevance in evidence_scores.items():
                    try:
                        cur.execute(
                            """insert into node_evidence_links (node_id, evidence_node_id, relevance)
                               values (%s, %s, %s)
                               on conflict (node_id, evidence_node_id) do update
                                 set relevance = greatest(node_evidence_links.relevance, excluded.relevance)""",
                            (node_id, ev_id, round(relevance, 4)),
                        )
                        counts["links_created"] += 1
                    except Exception:
                        # edge already exists or other constraint
                        pass

            counts["nodes_processed"] += 1

    # Re-count skipped properly
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """select count(*) from graph_nodes gn
                   where gn.repo_id = %s
                     and gn.type in ('service', 'technology', 'file', 'function', 'class')
                     and not exists (select 1 from node_evidence_links nel where nel.node_id = gn.id)""",
                (repo_id,),
            )
            counts["nodes_skipped"] = cur.fetchone()[0]

    return counts


def run_a8(
    repo_id: str | None = None, owner: str | None = None, repo_name: str | None = None,
    min_similarity: float = 0.65, batch_size: int = 32,
) -> dict[str, int]:
    settings = Settings.load()
    db = Database.from_settings(settings)
    resolved_repo_id, _, _, _ = db.resolve_repo_context(
        settings=settings, repo_id=repo_id, owner=owner, repo_name=repo_name,
    )
    return link_nodes_to_evidence(db=db, repo_id=resolved_repo_id, min_similarity=min_similarity, batch_size=batch_size)


def main() -> None:
    parser = argparse.ArgumentParser(description="A8: link graph_nodes to evidence_nodes via embedding similarity.")
    parser.add_argument("--repo-id"); parser.add_argument("--owner"); parser.add_argument("--repo", dest="repo_name")
    parser.add_argument("--min-similarity", type=float, default=0.65)
    parser.add_argument("--batch-size", type=int, default=32)
    args = parser.parse_args()
    counts = run_a8(repo_id=args.repo_id, owner=args.owner, repo_name=args.repo_name,
                     min_similarity=args.min_similarity, batch_size=args.batch_size)
    print("A8 complete:")
    for key, value in counts.items():
        print(f"  {key}: {value}")


if __name__ == "__main__":
    main()
