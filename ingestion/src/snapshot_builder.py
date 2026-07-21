from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any

import pygit2

from .clone import repo_checkout_path
from .config import Settings
from .db_client import Database


def build_snapshots(
    *,
    db: Database,
    repo_id: str,
    checkout_path: Path,
    max_snapshots: int = 20,
) -> dict[str, int]:
    """
    Create snapshots for the Evolution Timeline feature.

    Strategy:
    1. Create one HEAD snapshot (the latest commit).
    2. Create snapshots for every git tag.
    3. Fill remainder with evenly-spaced commits to reach max_snapshots.
    4. Set is_milestone=True for tagged releases and large-refactor commits.
    5. Store node_count and edge_count for each snapshot.
    """
    counts = {"snapshots_created": 0, "milestones": 0, "skipped": 0}

    # Get the git repo
    repo = pygit2.Repository(str(checkout_path))

    # Get HEAD commit
    head = repo.head
    head_commit = head.peel(pygit2.Commit)
    head_sha = str(head_commit.id)

    # Collect candidate commits
    candidates: list[tuple[str, str, int, bool]] = []
    # (sha, tag_name_or_None, commit_time, is_tag)

    # Walk all commits ordered by time
    walker = repo.walk(head_commit.id, pygit2.GIT_SORT_TIME)
    all_commits: list[pygit2.Commit] = []
    for commit in walker:
        all_commits.append(commit)
        if len(all_commits) >= 500:
            break

    # Build sha -> commit map from DB for matching
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "select sha, id from commits where repo_id = %s",
                (repo_id,),
            )
            db_sha_to_id: dict[str, str] = {}
            for sha, commit_id in cur.fetchall():
                db_sha_to_id[sha] = str(commit_id)

    # Collect tags
    tag_shas: dict[str, str] = {}  # sha -> tag name
    for ref in repo.references.iterator(pygit2.GIT_REFERENCES_TAGS):
        try:
            obj = ref.peel(pygit2.Commit)
            tag_shas[str(obj.id)] = ref.shorthand
        except Exception:
            continue

    # Find detected large refactors (heuristic: commit with >500 files changed)
    large_refactor_shas: set[str] = set()
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                select sha from commits
                where repo_id = %s and files_changed >= 50
                """,
                (repo_id,),
            )
            for (sha,) in cur.fetchall():
                large_refactor_shas.add(sha)

    # Gather candidate snapshots: tags first, then evenly-spaced
    tagged_commits: list[tuple[str, str, bool]] = []
    spaced_commits: list[tuple[str, str, bool]] = []

    for commit in all_commits:
        sha = str(commit.id)
        is_tag = sha in tag_shas
        is_large = sha in large_refactor_shas
        is_milestone = is_tag or is_large
        tag_name = tag_shas.get(sha)
        if is_tag:
            tagged_commits.append((sha, tag_name, is_milestone))
        else:
            spaced_commits.append((sha, tag_name, is_milestone))

    # Always include HEAD
    head_included = any(c[0] == head_sha for c in tagged_commits + spaced_commits)
    if not head_included:
        tagged_commits.insert(0, (head_sha, None, False))

    # Take all tagged + evenly spaced from remaining to reach max_snapshots
    selected: list[tuple[str, str | None, bool]] = list(tagged_commits)
    remaining = max_snapshots - len(selected)

    if remaining > 0 and spaced_commits:
        step = max(len(spaced_commits) // remaining, 1)
        for i in range(0, len(spaced_commits), step):
            if len(selected) >= max_snapshots:
                break
            selected.append(spaced_commits[i])

    print(f"  Creating {len(selected)} snapshots (tags={len(tagged_commits)}, spaced={len(selected) - len(tagged_commits)})...")

    for sha, tag_name, is_milestone in selected:
        commit_id = db_sha_to_id.get(sha)
        if not commit_id:
            print(f"    Warning: commit {sha[:8]} not in DB, skipping")
            counts["skipped"] += 1
            continue

        # Count nodes and edges that were valid at this commit
        with db.connect() as conn:
            with conn.cursor() as cur:
                # Node count: nodes whose first_seen <= this commit and
                # (last_seen >= this commit or is_deleted = false)
                cur.execute(
                    """
                    select count(*)
                    from graph_nodes
                    where repo_id = %s
                      and (
                        first_seen_commit_id is null
                        or first_seen_commit_id in (
                          select id from commits where repo_id = %s and committed_at <= (
                            select committed_at from commits where id = %s
                          )
                        )
                      )
                      and (
                        is_deleted = false
                        or last_seen_commit_id is null
                        or last_seen_commit_id in (
                          select id from commits where repo_id = %s and committed_at >= (
                            select committed_at from commits where id = %s
                          )
                        )
                      )
                    """,
                    (repo_id, repo_id, commit_id, repo_id, commit_id),
                )
                node_count = cur.fetchone()[0]

                # Edge count: edges valid at this commit
                cur.execute(
                    """
                    select count(*)
                    from graph_edges
                    where repo_id = %s
                      and (
                        valid_from_commit_id is null
                        or valid_from_commit_id in (
                          select id from commits where repo_id = %s and committed_at <= (
                            select committed_at from commits where id = %s
                          )
                        )
                      )
                      and (
                        valid_to_commit_id is null
                        or valid_to_commit_id in (
                          select id from commits where repo_id = %s and committed_at >= (
                            select committed_at from commits where id = %s
                          )
                        )
                      )
                    """,
                    (repo_id, repo_id, commit_id, repo_id, commit_id),
                )
                edge_count = cur.fetchone()[0]

        # Insert snapshot (skip if already exists for this repo+commit)
        with db.connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    select id from snapshots
                    where repo_id = %s and commit_id = %s
                    limit 1
                    """,
                    (repo_id, commit_id),
                )
                if cur.fetchone():
                    counts["skipped"] += 1
                    continue

                cur.execute(
                    """
                    insert into snapshots (
                      repo_id, commit_id, tag, is_milestone, node_count, edge_count
                    )
                    values (%s, %s, %s, %s, %s, %s)
                    """,
                    (repo_id, commit_id, tag_name, is_milestone, node_count, edge_count),
                )
                counts["snapshots_created"] += 1
                if is_milestone:
                    counts["milestones"] += 1

    return counts


def resolve_repo_context(
    db: Database,
    settings: Settings,
    repo_id: str | None,
    owner: str | None,
    repo_name: str | None,
) -> tuple[str, str, str, Path]:
    row = None
    if repo_id:
        row = db.fetch_repo(repo_id)
    elif owner and repo_name:
        row = db.fetch_repo_by_name(owner, repo_name)
    else:
        row = db.fetch_latest_repo()

    if row is None:
        raise RuntimeError("No repo found. Run A1 first or pass --repo-id.")

    resolved_repo_id = str(row["id"])
    resolved_owner = row["github_owner"]
    resolved_repo = row["github_repo"]
    checkout_path = repo_checkout_path(settings.ingestion_workdir, resolved_owner, resolved_repo)
    if not checkout_path.exists():
        raise RuntimeError(f"Checkout not found: {checkout_path}. Run A1 first.")
    return resolved_repo_id, resolved_owner, resolved_repo, checkout_path


def run_a6(
    repo_id: str | None = None,
    owner: str | None = None,
    repo_name: str | None = None,
    max_snapshots: int = 20,
) -> dict[str, int]:
    settings = Settings.load()
    db = Database.from_settings(settings)
    resolved_repo_id, _, _, checkout_path = resolve_repo_context(
        db, settings, repo_id, owner, repo_name,
    )
    return build_snapshots(
        db=db,
        repo_id=resolved_repo_id,
        checkout_path=checkout_path,
        max_snapshots=max_snapshots,
    )


def main() -> None:
    parser = argparse.ArgumentParser(
        description="A6: build snapshots for Evolution Timeline from git tags and commit history."
    )
    parser.add_argument("--repo-id", help="Existing repos.id.")
    parser.add_argument("--owner", help="GitHub owner for repo lookup.")
    parser.add_argument("--repo", dest="repo_name", help="GitHub repo name for repo lookup.")
    parser.add_argument("--max-snapshots", type=int, default=20, help="Max snapshots to create (default: 20).")
    args = parser.parse_args()
    counts = run_a6(
        repo_id=args.repo_id,
        owner=args.owner,
        repo_name=args.repo_name,
        max_snapshots=args.max_snapshots,
    )
    print("A6 complete:")
    for key, value in counts.items():
        print(f"  {key}: {value}")


if __name__ == "__main__":
    main()
