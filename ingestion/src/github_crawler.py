from __future__ import annotations

import argparse
import json
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from .clone import repo_checkout_path
from .config import Settings
from .db_client import Database

# ── GitHub REST API helpers ───────────────────────────────────────────────────

GITHUB_API = "https://api.github.com"


def _headers(token: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }


def _rate_limit_wait(client: httpx.Client, token: str) -> None:
    """Check rate-limit headers and sleep if needed."""
    resp = client.get(f"{GITHUB_API}/rate_limit", headers=_headers(token))
    if resp.status_code != 200:
        return
    data = resp.json()
    remaining = data.get("resources", {}).get("core", {}).get("remaining", 1)
    reset_at = data.get("resources", {}).get("core", {}).get("reset", 0)
    if remaining < 5:
        wait = max(reset_at - int(time.time()), 0) + 2
        print(f"  Rate limit near ({remaining} remaining), sleeping {wait}s...")
        time.sleep(wait)


def fetch_paginated(
    client: httpx.Client,
    url: str,
    token: str,
    max_pages: int = 20,
    params: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Fetch all pages from a GitHub REST API endpoint, respecting rate limits."""
    results: list[dict[str, Any]] = []
    page = 1
    while page <= max_pages:
        _rate_limit_wait(client, token)
        req_params = (params or {}) | {"page": page, "per_page": 100}
        resp = client.get(url, headers=_headers(token), params=req_params)
        if resp.status_code == 404:
            break
        if resp.status_code == 409 and "empty" in resp.text.lower():
            # repo has no items of this type
            break
        if resp.status_code in (403, 429):
            print(f"  Rate limited at page {page}, waiting 60s...")
            time.sleep(60)
            continue
        if resp.status_code != 200:
            print(f"  Warning: {url} returned {resp.status_code}")
            break
        data = resp.json()
        if isinstance(data, dict) and "items" in data:
            # search endpoint format
            items = data["items"]
        elif isinstance(data, list):
            items = data
        else:
            items = []
        if not items:
            break
        results.extend(items)
        page += 1
    return results


# ── Fetching ──────────────────────────────────────────────────────────────────

def fetch_issues(
    client: httpx.Client,
    owner: str,
    repo: str,
    token: str,
    state: str = "all",
) -> list[dict[str, Any]]:
    """Fetch issues (excluding pull requests)."""
    url = f"{GITHUB_API}/repos/{owner}/{repo}/issues"
    results = fetch_paginated(client, url, token, params={
        "state": state,
        "filter": "all",
    })
    # GitHub's issues endpoint returns both issues and PRs;
    # filter out anything that has a 'pull_request' key
    return [r for r in results if "pull_request" not in r]


def fetch_pull_requests(
    client: httpx.Client,
    owner: str,
    repo: str,
    token: str,
    state: str = "all",
) -> list[dict[str, Any]]:
    """Fetch pull requests."""
    url = f"{GITHUB_API}/repos/{owner}/{repo}/pulls"
    return fetch_paginated(client, url, token, params={"state": state})


def fetch_releases(
    client: httpx.Client,
    owner: str,
    repo: str,
    token: str,
) -> list[dict[str, Any]]:
    """Fetch releases."""
    url = f"{GITHUB_API}/repos/{owner}/{repo}/releases"
    return fetch_paginated(client, url, token)


def fetch_discussions_graphql(
    owner: str,
    repo: str,
    token: str,
    client: httpx.Client,
) -> list[dict[str, Any]]:
    """
    Fetch discussions via GitHub GraphQL API.
    Returns list of discussion dicts normalized to look like issue/PR dicts.
    Discussions are optional — if GraphQL fails, return empty list.
    """
    query = """
    query($owner: String!, $repo: String!, $cursor: String) {
      repository(owner: $owner, name: $repo) {
        discussions(first: 50, after: $cursor, orderBy: {field: CREATED_AT, direction: DESC}) {
          pageInfo { hasNextPage endCursor }
          nodes {
            number
            title
            body
            url
            createdAt
            author { login }
            category { name }
          }
        }
      }
    }
    """
    results: list[dict[str, Any]] = []
    cursor: str | None = None
    has_next = True

    while has_next:
        variables: dict[str, Any] = {"owner": owner, "repo": repo, "cursor": cursor}
        resp = client.post(
            "https://api.github.com/graphql",
            headers=_headers(token),
            json={"query": query, "variables": variables},
        )
        if resp.status_code != 200:
            # Discussions API may not be enabled for this repo; silently skip
            break
        data = resp.json()
        if "errors" in data:
            # May be disabled or not available
            break
        repo_data = (data.get("data") or {}).get("repository")
        if not repo_data:
            break
        discussions = (repo_data.get("discussions") or {})
        nodes = discussions.get("nodes") or []
        for node in nodes:
            if node:
                results.append({
                    "number": node["number"],
                    "title": node["title"] or "",
                    "body": node["body"] or "",
                    "html_url": node["url"],
                    "created_at": node["createdAt"],
                    "user": {"login": (node.get("author") or {}).get("login")} if node.get("author") else None,
                    "category": (node.get("category") or {}).get("name") if node.get("category") else None,
                    "_type": "discussion",
                })
        page_info = discussions.get("pageInfo") or {}
        has_next = bool(page_info.get("hasNextPage"))
        cursor = page_info.get("endCursor")

    return results


# ── Persist to evidence_nodes ─────────────────────────────────────────────────

def persist_issues(
    db: Database,
    repo_id: str,
    items: list[dict[str, Any]],
    developer_map: dict[str, str],
) -> int:
    """Insert issues as evidence_nodes(type='issue'). Returns count inserted."""
    count = 0
    with db.connect() as conn:
        with conn.cursor() as cur:
            for item in items:
                external_id = str(item["number"])
                url = item.get("html_url", "")
                title = item.get("title") or ""
                body = item.get("body") or ""
                created_at = item.get("created_at")
                author_login = (item.get("user") or {}).get("login")
                author_dev_id = developer_map.get(author_login) if author_login else None
                labels = [lab["name"] for lab in (item.get("labels") or [])]
                state = item.get("state")

                cur.execute(
                    """
                    insert into evidence_nodes (
                      repo_id, type, external_id, url, title, body_text,
                      author_developer_id, created_at_source, metadata
                    )
                    values (%s, 'issue', %s, %s, %s, %s, %s, %s, %s::jsonb)
                    on conflict (repo_id, type, external_id)
                    do update set
                      title = excluded.title,
                      body_text = excluded.body_text,
                      author_developer_id = coalesce(excluded.author_developer_id, evidence_nodes.author_developer_id),
                      metadata = excluded.metadata
                    returning id
                    """,
                    (
                        repo_id,
                        external_id,
                        url or f"https://github.com/issues/{external_id}",
                        title,
                        body,
                        author_dev_id,
                        created_at,
                        json.dumps({"labels": labels, "state": state}),
                    ),
                )
                if cur.fetchone():
                    count += 1
    return count


def persist_pull_requests(
    db: Database,
    repo_id: str,
    items: list[dict[str, Any]],
    developer_map: dict[str, str],
    commit_sha_map: dict[str, str],
) -> int:
    """Insert PRs as evidence_nodes(type='pull_request'). Returns count inserted."""
    count = 0
    with db.connect() as conn:
        with conn.cursor() as cur:
            for item in items:
                external_id = str(item["number"])
                url = item.get("html_url", "")
                title = item.get("title") or ""
                body = item.get("body") or ""
                created_at = item.get("created_at")
                merged_at = item.get("merged_at")
                author_login = (item.get("user") or {}).get("login")
                author_dev_id = developer_map.get(author_login) if author_login else None
                merge_commit_sha = item.get("merge_commit_sha")
                linked_commit_id = commit_sha_map.get(merge_commit_sha) if merge_commit_sha else None
                labels = [lab["name"] for lab in (item.get("labels") or [])]
                state = item.get("state")
                if merged_at:
                    state = "merged"

                cur.execute(
                    """
                    insert into evidence_nodes (
                      repo_id, type, external_id, url, title, body_text,
                      author_developer_id, linked_commit_id, created_at_source, metadata
                    )
                    values (%s, 'pull_request', %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                    on conflict (repo_id, type, external_id)
                    do update set
                      title = excluded.title,
                      body_text = excluded.body_text,
                      author_developer_id = coalesce(excluded.author_developer_id, evidence_nodes.author_developer_id),
                      linked_commit_id = coalesce(excluded.linked_commit_id, evidence_nodes.linked_commit_id),
                      metadata = excluded.metadata
                    returning id
                    """,
                    (
                        repo_id,
                        external_id,
                        url or f"https://github.com/pull/{external_id}",
                        title,
                        body,
                        author_dev_id,
                        linked_commit_id,
                        created_at,
                        json.dumps({"labels": labels, "state": state, "merged_at": merged_at}),
                    ),
                )
                if cur.fetchone():
                    count += 1
    return count


def persist_releases(
    db: Database,
    repo_id: str,
    items: list[dict[str, Any]],
    developer_map: dict[str, str],
    commit_sha_map: dict[str, str],
) -> int:
    """Insert releases as evidence_nodes(type='release'). Returns count inserted."""
    count = 0
    with db.connect() as conn:
        with conn.cursor() as cur:
            for item in items:
                external_id = item.get("tag_name") or item.get("name") or str(item["id"])
                url = item.get("html_url", "")
                title = (item.get("name") or item.get("tag_name") or "")
                body = item.get("body") or ""
                created_at = item.get("created_at") or item.get("published_at")
                author_login = (item.get("author") or {}).get("login")
                author_dev_id = developer_map.get(author_login) if author_login else None
                target_sha = item.get("target_commitish")
                linked_commit_id = commit_sha_map.get(target_sha) if target_sha else None
                prerelease = item.get("prerelease", False)
                draft = item.get("draft", False)

                cur.execute(
                    """
                    insert into evidence_nodes (
                      repo_id, type, external_id, url, title, body_text,
                      author_developer_id, linked_commit_id, created_at_source, metadata
                    )
                    values (%s, 'release', %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                    on conflict (repo_id, type, external_id)
                    do update set
                      title = excluded.title,
                      body_text = excluded.body_text,
                      author_developer_id = coalesce(excluded.author_developer_id, evidence_nodes.author_developer_id),
                      linked_commit_id = coalesce(excluded.linked_commit_id, evidence_nodes.linked_commit_id),
                      metadata = excluded.metadata
                    returning id
                    """,
                    (
                        repo_id,
                        external_id,
                        url,
                        title,
                        body,
                        author_dev_id,
                        linked_commit_id,
                        created_at,
                        json.dumps({"prerelease": prerelease, "draft": draft}),
                    ),
                )
                if cur.fetchone():
                    count += 1
    return count


def persist_discussions(
    db: Database,
    repo_id: str,
    items: list[dict[str, Any]],
    developer_map: dict[str, str],
) -> int:
    """Insert discussions as evidence_nodes(type='discussion'). Returns count inserted."""
    count = 0
    with db.connect() as conn:
        with conn.cursor() as cur:
            for item in items:
                external_id = str(item["number"])
                url = item.get("html_url", "")
                title = item.get("title") or ""
                body = item.get("body") or ""
                created_at = item.get("created_at")
                author_login = (item.get("user") or {}).get("login")
                author_dev_id = developer_map.get(author_login) if author_login else None
                category = item.get("category")

                cur.execute(
                    """
                    insert into evidence_nodes (
                      repo_id, type, external_id, url, title, body_text,
                      author_developer_id, created_at_source, metadata
                    )
                    values (%s, 'discussion', %s, %s, %s, %s, %s, %s, %s::jsonb)
                    on conflict (repo_id, type, external_id)
                    do update set
                      title = excluded.title,
                      body_text = excluded.body_text,
                      author_developer_id = coalesce(excluded.author_developer_id, evidence_nodes.author_developer_id),
                      metadata = excluded.metadata
                    returning id
                    """,
                    (
                        repo_id,
                        external_id,
                        url,
                        title,
                        body,
                        author_dev_id,
                        created_at,
                        json.dumps({"category": category}),
                    ),
                )
                if cur.fetchone():
                    count += 1
    return count


# ── Developer + commit mapping helpers ────────────────────────────────────────

def load_developer_map(db: Database, repo_id: str) -> dict[str, str]:
    """Return map of login/email -> developer_id for linking evidence authors."""
    mapping: dict[str, str] = {}
    with db.connect() as conn:
        with conn.cursor() as cur:
            # username takes priority, then email
            cur.execute(
                """
                select id, username, email
                from developers
                where repo_id = %s
                """,
                (repo_id,),
            )
            for dev_id, username, email in cur.fetchall():
                dev_id = str(dev_id)
                if username:
                    mapping[username.lower()] = dev_id
                if email:
                    mapping[email.lower()] = dev_id
    return mapping


def load_commit_sha_map(db: Database, repo_id: str) -> dict[str, str]:
    """Return map of sha -> commit_id for linking evidence to commits."""
    mapping: dict[str, str] = {}
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "select id, sha from commits where repo_id = %s",
                (repo_id,),
            )
            for commit_id, sha in cur.fetchall():
                mapping[sha] = str(commit_id)
    return mapping


# ── Resolve repo context (same pattern as A2/A3) ──────────────────────────────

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


# ── Main entry point ──────────────────────────────────────────────────────────

def crawl_and_persist(
    *,
    db: Database,
    repo_id: str,
    owner: str,
    repo_name: str,
    token: str,
) -> dict[str, int]:
    print(f"Crawling evidence for {owner}/{repo_name}...")

    developer_map = load_developer_map(db, repo_id)
    commit_sha_map = load_commit_sha_map(db, repo_id)
    print(f"  Developers in DB: {len(developer_map)}")
    print(f"  Commits in DB: {len(commit_sha_map)}")

    counts: dict[str, int] = {}

    with httpx.Client(timeout=30.0) as client:
        # Issues
        print("  Fetching issues...")
        issues = fetch_issues(client, owner, repo_name, token)
        counts["issues"] = persist_issues(db, repo_id, issues, developer_map)
        print(f"    -> {len(issues)} fetched, {counts['issues']} upserted")

        # Pull Requests
        print("  Fetching pull requests...")
        prs = fetch_pull_requests(client, owner, repo_name, token)
        counts["pull_requests"] = persist_pull_requests(db, repo_id, prs, developer_map, commit_sha_map)
        print(f"    -> {len(prs)} fetched, {counts['pull_requests']} upserted")

        # Releases
        print("  Fetching releases...")
        releases = fetch_releases(client, owner, repo_name, token)
        counts["releases"] = persist_releases(db, repo_id, releases, developer_map, commit_sha_map)
        print(f"    -> {len(releases)} fetched, {counts['releases']} upserted")

        # Discussions (via GraphQL — optional, won't fail if unavailable)
        print("  Fetching discussions (GraphQL)...")
        discussions = fetch_discussions_graphql(owner, repo_name, token, client)
        counts["discussions"] = persist_discussions(db, repo_id, discussions, developer_map)
        print(f"    -> {len(discussions)} fetched, {counts['discussions']} upserted")

    return counts


def run_a4(
    repo_id: str | None = None,
    owner: str | None = None,
    repo_name: str | None = None,
) -> dict[str, int]:
    settings = Settings.load()
    db = Database.from_settings(settings)

    if not settings.github_token:
        raise RuntimeError("GITHUB_TOKEN is required for A4. Set it in ingestion/.env.local.")

    resolved_repo_id, resolved_owner, resolved_repo, _ = resolve_repo_context(
        db, settings, repo_id, owner, repo_name,
    )
    return crawl_and_persist(
        db=db,
        repo_id=resolved_repo_id,
        owner=resolved_owner,
        repo_name=resolved_repo,
        token=settings.github_token,
    )


def main() -> None:
    parser = argparse.ArgumentParser(
        description="A4: crawl GitHub for PRs/issues/releases/discussions and populate evidence_nodes."
    )
    parser.add_argument("--repo-id", help="Existing repos.id to crawl.")
    parser.add_argument("--owner", help="GitHub owner for repo lookup.")
    parser.add_argument("--repo", dest="repo_name", help="GitHub repo name for repo lookup.")
    args = parser.parse_args()
    counts = run_a4(repo_id=args.repo_id, owner=args.owner, repo_name=args.repo_name)
    print("A4 complete:")
    for key, value in counts.items():
        print(f"  {key}: {value}")


if __name__ == "__main__":
    main()
