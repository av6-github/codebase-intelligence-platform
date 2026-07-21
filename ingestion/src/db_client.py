from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Iterator

import psycopg2
from psycopg2.extras import Json, RealDictCursor

from .config import Settings


@dataclass
class Database:
    database_url: str

    @classmethod
    def from_settings(cls, settings: Settings) -> "Database":
        return cls(database_url=settings.require_database_url())

    @contextmanager
    def connect(self) -> Iterator[Any]:
        conn = psycopg2.connect(self.database_url)
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def fetch_repo(self, repo_id: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    select id, github_owner, github_repo, default_branch, clone_url
                    from repos
                    where id = %s
                    """,
                    (repo_id,),
                )
                row = cur.fetchone()
                return dict(row) if row else None

    def fetch_repo_by_name(self, owner: str, repo: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    select id, github_owner, github_repo, default_branch, clone_url
                    from repos
                    where github_owner = %s and github_repo = %s
                    """,
                    (owner, repo),
                )
                row = cur.fetchone()
                return dict(row) if row else None

    def fetch_latest_repo(self) -> dict[str, Any] | None:
        with self.connect() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    select id, github_owner, github_repo, default_branch, clone_url
                    from repos
                    order by created_at desc
                    limit 1
                    """
                )
                row = cur.fetchone()
                return dict(row) if row else None

    def fetch_latest_commit_id(self, repo_id: str) -> str | None:
        with self.connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    select id
                    from commits
                    where repo_id = %s
                    order by committed_at desc
                    limit 1
                    """,
                    (repo_id,),
                )
                row = cur.fetchone()
                return str(row[0]) if row else None

    def upsert_repo(
        self,
        *,
        github_owner: str,
        github_repo: str,
        clone_url: str,
        default_branch: str,
    ) -> str:
        with self.connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    insert into repos (github_owner, github_repo, clone_url, default_branch)
                    values (%s, %s, %s, %s)
                    on conflict (github_owner, github_repo)
                    do update set
                      clone_url = excluded.clone_url,
                      default_branch = excluded.default_branch
                    returning id
                    """,
                    (github_owner, github_repo, clone_url, default_branch),
                )
                return str(cur.fetchone()[0])

    def upsert_developer(
        self,
        *,
        repo_id: str,
        email: str,
        display_name: str | None,
        first_commit_at: str,
        last_commit_at: str,
    ) -> str:
        with self.connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    insert into developers (
                      repo_id, email, display_name, first_commit_at, last_commit_at
                    )
                    values (%s, %s, %s, %s, %s)
                    on conflict (repo_id, email)
                    do update set
                      display_name = coalesce(excluded.display_name, developers.display_name),
                      first_commit_at = least(developers.first_commit_at, excluded.first_commit_at),
                      last_commit_at = greatest(developers.last_commit_at, excluded.last_commit_at)
                    returning id
                    """,
                    (repo_id, email, display_name, first_commit_at, last_commit_at),
                )
                return str(cur.fetchone()[0])

    def upsert_commit(
        self,
        *,
        repo_id: str,
        sha: str,
        developer_id: str | None,
        message: str,
        committed_at: str,
        is_merge: bool,
        additions: int,
        deletions: int,
        files_changed: int,
    ) -> str:
        with self.connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    insert into commits (
                      repo_id, sha, developer_id, message, committed_at, is_merge,
                      additions, deletions, files_changed
                    )
                    values (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                    on conflict (repo_id, sha)
                    do update set
                      developer_id = excluded.developer_id,
                      message = excluded.message,
                      committed_at = excluded.committed_at,
                      is_merge = excluded.is_merge,
                      additions = excluded.additions,
                      deletions = excluded.deletions,
                      files_changed = excluded.files_changed
                    returning id
                    """,
                    (
                        repo_id,
                        sha,
                        developer_id,
                        message,
                        committed_at,
                        is_merge,
                        additions,
                        deletions,
                        files_changed,
                    ),
                )
                return str(cur.fetchone()[0])

    def find_or_create_graph_node(
        self,
        *,
        repo_id: str,
        node_type: str,
        name: str,
        path: str | None,
        metadata: dict[str, Any] | None = None,
        first_seen_commit_id: str | None = None,
        last_seen_commit_id: str | None = None,
    ) -> str:
        metadata = metadata or {}
        with self.connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    select id
                    from graph_nodes
                    where repo_id = %s
                      and type = %s::node_type
                      and name = %s
                      and path is not distinct from %s
                    limit 1
                    """,
                    (repo_id, node_type, name, path),
                )
                row = cur.fetchone()
                if row:
                    node_id = str(row[0])
                    cur.execute(
                        """
                        update graph_nodes
                        set metadata = %s::jsonb,
                            last_seen_commit_id = coalesce(%s, last_seen_commit_id),
                            is_deleted = false
                        where id = %s
                        """,
                        (
                            Json(metadata),
                            last_seen_commit_id,
                            node_id,
                        ),
                    )
                    return node_id

                cur.execute(
                    """
                    insert into graph_nodes (
                      repo_id, type, name, path, metadata,
                      first_seen_commit_id, last_seen_commit_id
                    )
                    values (%s, %s::node_type, %s, %s, %s::jsonb, %s, %s)
                    returning id
                    """,
                    (
                        repo_id,
                        node_type,
                        name,
                        path,
                        Json(metadata),
                        first_seen_commit_id,
                        last_seen_commit_id,
                    ),
                )
                return str(cur.fetchone()[0])

    def resolve_repo_context(
        self,
        settings: "Settings | None" = None,
        repo_id: str | None = None,
        owner: str | None = None,
        repo_name: str | None = None,
    ) -> tuple[str, str, str, "Path"]:
        """
        Resolve a repo by id, owner/name pair, or fall back to the latest repo.
        Returns (repo_id, owner, repo_name, checkout_path).
        Raises RuntimeError if no repo found or checkout missing.
        """
        # Import here to avoid circular dependency at module level
        from .clone import repo_checkout_path

        row = None
        if repo_id:
            row = self.fetch_repo(repo_id)
        elif owner and repo_name:
            row = self.fetch_repo_by_name(owner, repo_name)
        else:
            row = self.fetch_latest_repo()

        if row is None:
            raise RuntimeError("No repo found. Run A1 first or pass --repo-id.")

        resolved_repo_id = str(row["id"])
        resolved_owner = row["github_owner"]
        resolved_repo = row["github_repo"]

        if settings is None:
            from .config import Settings
            settings = Settings.load()

        checkout_path = repo_checkout_path(settings.ingestion_workdir, resolved_owner, resolved_repo)
        if not checkout_path.exists():
            raise RuntimeError(f"Checkout not found: {checkout_path}. Run A1 first.")
        return resolved_repo_id, resolved_owner, resolved_repo, checkout_path

    def find_or_create_graph_edge(
        self,
        *,
        repo_id: str,
        src_node_id: str,
        dst_node_id: str,
        edge_type: str,
        weight: float = 1,
        metadata: dict[str, Any] | None = None,
        valid_from_commit_id: str | None = None,
    ) -> str:
        metadata = metadata or {}
        with self.connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    select id, weight
                    from graph_edges
                    where repo_id = %s
                      and src_node_id = %s
                      and dst_node_id = %s
                      and type = %s::edge_type
                      and valid_to_commit_id is null
                    limit 1
                    """,
                    (repo_id, src_node_id, dst_node_id, edge_type),
                )
                row = cur.fetchone()
                if row:
                    edge_id = str(row[0])
                    cur.execute(
                        """
                        update graph_edges
                        set weight = greatest(weight, %s),
                            metadata = %s::jsonb
                        where id = %s
                        """,
                        (weight, Json(metadata), edge_id),
                    )
                    return edge_id

                cur.execute(
                    """
                    insert into graph_edges (
                      repo_id, src_node_id, dst_node_id, type, weight, metadata,
                      valid_from_commit_id
                    )
                    values (%s, %s, %s, %s::edge_type, %s, %s::jsonb, %s)
                    returning id
                    """,
                    (
                        repo_id,
                        src_node_id,
                        dst_node_id,
                        edge_type,
                        weight,
                        Json(metadata),
                        valid_from_commit_id,
                    ),
                )
                return str(cur.fetchone()[0])
