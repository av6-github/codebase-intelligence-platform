from __future__ import annotations

import argparse
import json
from collections import defaultdict
from pathlib import Path
from typing import Any

import pygit2

from psycopg2.extras import Json

from ..config import Settings
from ..db_client import Database


# ── Ownership (git-log-based per file) ───────────────────────────────────────

def compute_ownership(
    db: Database,
    repo_id: str,
    checkout_path: Path,
) -> int:
    """
    Compute ownership percentages by running `git log --follow` per file node.
    Uses pygit2 to walk the history of each file and count commits by author.
    """
    with db.connect() as conn:
        with conn.cursor() as cur:
            # Clear existing ownership for this repo's nodes
            cur.execute(
                "delete from ownership where node_id in (select id from graph_nodes where repo_id = %s)",
                (repo_id,),
            )
            # Get file-type nodes
            cur.execute(
                "select id, path from graph_nodes where repo_id = %s and type = 'file' and path is not null",
                (repo_id,),
            )
            file_nodes = [(str(r[0]), r[1]) for r in cur.fetchall()]

    if not file_nodes:
        return 0

    repo = pygit2.Repository(str(checkout_path))

    # Preload developer map: email -> developer_id
    dev_email_map: dict[str, str] = {}
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute("select id, email from developers where repo_id = %s", (repo_id,))
            for dev_id, email in cur.fetchall():
                dev_email_map[email.lower()] = str(dev_id)

    count = 0
    for node_id, file_path in file_nodes:
        # Walk git log for this file (limited to 100 commits for performance)
        author_counts: dict[str, int] = defaultdict(int)
        try:
            walker = repo.walk(
                repo.head.target,
                pygit2.GIT_SORT_TIME,
            )
            # Filter: only commits touching this path
            seen = 0
            for commit in walker:
                if seen >= 100:
                    break
                # Check if this commit touched the file
                if commit.parents:
                    diff = repo.diff(commit.parents[0], commit)
                else:
                    diff = commit.tree.diff_to_tree(swap=True)

                touched = False
                for patch in diff:
                    if patch.delta.new_file.path == file_path or patch.delta.old_file.path == file_path:
                        touched = True
                        break
                if touched:
                    email = (commit.author.email or "").strip().lower()
                    if email:
                        author_counts[email] += 1
                    seen += 1
        except Exception:
            # File may not exist in HEAD or other git errors — skip gracefully
            pass

        if not author_counts:
            continue

        total = sum(author_counts.values())
        for email, commits in author_counts.items():
            dev_id = dev_email_map.get(email)
            if not dev_id:
                # Try to find by partial match
                for known_email, known_id in dev_email_map.items():
                    if email.split("@")[0] == known_email.split("@")[0]:
                        dev_id = known_id
                        break
            if not dev_id:
                # Create a minimal developer record
                with db.connect() as conn:
                    with conn.cursor() as cur:
                        cur.execute(
                            "insert into developers (repo_id, email) values (%s, %s) on conflict (repo_id, email) do nothing returning id",
                            (repo_id, email),
                        )
                        row = cur.fetchone()
                        if row:
                            dev_id = str(row[0])
                            dev_email_map[email] = dev_id
            if not dev_id:
                continue

            pct = round(commits / total, 4)
            with db.connect() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """insert into ownership (node_id, developer_id, commit_count, ownership_pct)
                           values (%s, %s, %s, %s)
                           on conflict (node_id, developer_id) do nothing""",
                        (node_id, dev_id, commits, pct),
                    )
                    count += 1

    return count


# ── Risk Scores ───────────────────────────────────────────────────────────────

def compute_risk_scores(
    db: Database,
    repo_id: str,
) -> int:
    """
    Compute risk scores using data from ownership (bus factor), graph edges (fan-in),
    and per-node commit recency from git log.
    """
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute("delete from risk_scores where node_id in (select id from graph_nodes where repo_id = %s)", (repo_id,))
            cur.execute("select id from graph_nodes where repo_id = %s", (repo_id,))
            node_ids = [str(r[0]) for r in cur.fetchall()]
            if not node_ids:
                return 0

    # Fan-in from graph_edges
    fan_in: dict[str, int] = defaultdict(int)
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute("select dst_node_id, count(*) from graph_edges where repo_id = %s group by dst_node_id", (repo_id,))
            for dst_id, cnt in cur.fetchall():
                fan_in[str(dst_id)] = cnt

    # Bus factor from ownership (1 - max ownership concentration)
    bus_factor: dict[str, float] = {}
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "select node_id, max(ownership_pct) from ownership where node_id = any(%s::uuid[]) group by node_id",
                (node_ids,),
            )
            for nid, max_pct in cur.fetchall():
                bus_factor[str(nid)] = 1.0 - float(max_pct or 0)

    # Change frequency: count commits per node by counting ownership entries
    change_freq: dict[str, float] = {}
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "select node_id, sum(commit_count) from ownership where node_id = any(%s::uuid[]) group by node_id",
                (node_ids,),
            )
            commit_counts: dict[str, int] = {}
            for nid, cnt in cur.fetchall():
                commit_counts[str(nid)] = cnt
            max_cc = max(commit_counts.values()) if commit_counts else 1
            for nid, cnt in commit_counts.items():
                change_freq[nid] = round(cnt / max(max_cc, 1), 4)

    max_fan = max(fan_in.values()) if fan_in else 1
    count = 0

    with db.connect() as conn:
        with conn.cursor() as cur:
            for node_id in node_ids:
                bf = bus_factor.get(node_id, 0.0)
                cf = change_freq.get(node_id, 0.0)
                fi = fan_in.get(node_id, 0)
                fi_norm = round(fi / max(max_fan, 1), 4)
                score = round(bf * 0.4 + cf * 0.3 + fi_norm * 0.3, 4)
                score = min(score, 1.0)
                factors = {"bus_factor": round(bf, 4), "change_freq": cf, "dependency_fanin": fi, "fanin_normalized": fi_norm}
                cur.execute(
                    "insert into risk_scores (node_id, score, factors) values (%s, %s, %s::jsonb) on conflict (node_id) do nothing",
                    (node_id, score, json.dumps(factors)),
                )
                count += 1
    return count


# ── Critical System Scores ────────────────────────────────────────────────────

def compute_critical_system_scores(db: Database, repo_id: str) -> int:
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute("select id from graph_nodes where repo_id = %s", (repo_id,))
            node_ids = [str(r[0]) for r in cur.fetchall()]
            if not node_ids:
                return 0
            cur.execute(
                """
                select dst_node_id,
                       count(*) filter (where type = 'depends_on') as dep_count,
                       count(*) filter (where type = 'calls') as call_count,
                       count(*) filter (where type = 'imports') as import_count
                from graph_edges where repo_id = %s group by dst_node_id
                """,
                (repo_id,),
            )
            centrality: dict[str, float] = {}
            max_c = 1.0
            for dst_id, dep_c, call_c, import_c in cur.fetchall():
                score = dep_c * 5 + call_c * 3 + import_c * 1
                centrality[str(dst_id)] = float(score)
                if score > max_c:
                    max_c = float(score)

            count = 0
            for node_id in node_ids:
                raw = centrality.get(node_id, 0.0)
                normalized = round(raw / max(max_c, 1), 4)
                cur.execute(
                    "update graph_nodes set metadata = metadata || %s::jsonb where id = %s",
                    (Json({"critical_system_score": normalized}), node_id),
                )
                count += 1
    return count


# ── Co-Change Edges ───────────────────────────────────────────────────────────

def compute_co_change_edges(db: Database, repo_id: str) -> int:
    """Create co_changes_with edges between files in the same top-level directory."""
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                select gn1.id as node_a, gn2.id as node_b, gn1.path as path_a, gn2.path as path_b
                from graph_nodes gn1 join graph_nodes gn2 on gn1.repo_id = gn2.repo_id
                where gn1.repo_id = %s and gn1.type = 'file' and gn2.type = 'file'
                  and gn1.id < gn2.id and gn1.path is not null and gn2.path is not null
                  and split_part(gn1.path, '/', 1) = split_part(gn2.path, '/', 1)
                """,
                (repo_id,),
            )
            pairs = cur.fetchall()
            if not pairs:
                return 0
            count = 0
            for node_a, node_b, path_a, path_b in pairs:
                cur.execute(
                    "select id from graph_edges where repo_id = %s and src_node_id = %s and dst_node_id = %s and type = 'co_changes_with' limit 1",
                    (repo_id, node_a, node_b),
                )
                if cur.fetchone():
                    continue
                cur.execute(
                    "insert into graph_edges (repo_id, src_node_id, dst_node_id, type, weight, metadata) values (%s, %s, %s, 'co_changes_with', 0.5, %s::jsonb)",
                    (repo_id, node_a, node_b, json.dumps({"source": "a7_directory_co_change", "paths": [path_a, path_b]})),
                )
                count += 1
    return count


# ── Language Breakdown (for Dashboard) ────────────────────────────────────────

def compute_language_breakdown(db: Database, repo_id: str) -> dict[str, float]:
    """Return language percentages from file nodes metadata."""
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                select metadata->>'language' as lang, count(*)
                from graph_nodes where repo_id = %s and type = 'file' and metadata->>'language' is not null
                group by lang order by count(*) desc
                """,
                (repo_id,),
            )
            rows = cur.fetchall()
    if not rows:
        return {}
    total = sum(r[1] for r in rows)
    return {str(r[0]): round(r[1] / total * 100, 1) for r in rows}


# ── Runner ────────────────────────────────────────────────────────────────────

def run_analytics(*, db: Database, repo_id: str, checkout_path: Path) -> dict[str, Any]:
    counts: dict[str, Any] = {}

    print("  Computing language breakdown...")
    counts["languages"] = compute_language_breakdown(db, repo_id)
    print(f"    -> {counts['languages']}")

    print("  Computing ownership (git log per file)...")
    counts["ownership_rows"] = compute_ownership(db, repo_id, checkout_path)
    print(f"    -> {counts['ownership_rows']} ownership rows")

    print("  Computing risk scores...")
    counts["risk_scores"] = compute_risk_scores(db, repo_id)
    print(f"    -> {counts['risk_scores']} risk scores")

    print("  Computing critical-system scores...")
    counts["critical_systems"] = compute_critical_system_scores(db, repo_id)
    print(f"    -> {counts['critical_systems']} nodes scored")

    print("  Computing co-change edges...")
    counts["co_change_edges"] = compute_co_change_edges(db, repo_id)
    print(f"    -> {counts['co_change_edges']} co-change edges")

    return counts


def run_a7(repo_id: str | None = None, owner: str | None = None, repo_name: str | None = None) -> dict[str, Any]:
    settings = Settings.load()
    db = Database.from_settings(settings)
    resolved_repo_id, _, _, checkout_path = db.resolve_repo_context(
        settings=settings, repo_id=repo_id, owner=owner, repo_name=repo_name,
    )
    return run_analytics(db=db, repo_id=resolved_repo_id, checkout_path=checkout_path)


def main() -> None:
    import argparse
    parser = argparse.ArgumentParser(description="A7: compute deterministic analytics.")
    parser.add_argument("--repo-id")
    parser.add_argument("--owner")
    parser.add_argument("--repo", dest="repo_name")
    args = parser.parse_args()
    counts = run_a7(repo_id=args.repo_id, owner=args.owner, repo_name=args.repo_name)
    print("A7 complete:")
    for key, value in counts.items():
        print(f"  {key}: {value}")


if __name__ == "__main__":
    main()
