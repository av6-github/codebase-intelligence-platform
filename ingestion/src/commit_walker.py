from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Iterable

import pygit2

from .clone import clone_or_open_repo, repo_checkout_path
from .config import Settings
from .db_client import Database


@dataclass(frozen=True)
class CommitRecord:
    sha: str
    author_name: str | None
    author_email: str
    message: str
    committed_at: str
    is_merge: bool
    additions: int
    deletions: int
    files_changed: int


def iso_from_git_time(signature: pygit2.Signature) -> str:
    return datetime.fromtimestamp(signature.time, UTC).isoformat()


def commit_stats(repo: pygit2.Repository, commit: pygit2.Commit) -> tuple[int, int, int]:
    if not commit.parents:
        diff = commit.tree.diff_to_tree(swap=True)
    else:
        diff = repo.diff(commit.parents[0], commit)
    stats = diff.stats
    return stats.insertions, stats.deletions, stats.files_changed


def iter_commits(repo: pygit2.Repository, branch: str | None = None) -> Iterable[CommitRecord]:
    head = repo.head.target
    if branch:
        for refname in (f"refs/heads/{branch}", f"refs/remotes/origin/{branch}"):
            if refname in repo.references:
                head = repo.references[refname].target
                break

    walker = repo.walk(head, pygit2.GIT_SORT_TIME | pygit2.GIT_SORT_REVERSE)
    for commit in walker:
        additions, deletions, files_changed = commit_stats(repo, commit)
        email = (commit.author.email or f"unknown-{commit.id}@local").strip().lower()
        yield CommitRecord(
            sha=str(commit.id),
            author_name=(commit.author.name or "").strip() or None,
            author_email=email,
            message=commit.message or "",
            committed_at=iso_from_git_time(commit.committer),
            is_merge=len(commit.parents) > 1,
            additions=additions,
            deletions=deletions,
            files_changed=files_changed,
        )


def ingest_commits(
    *,
    db: Database,
    repo_id: str,
    checkout_path: Path,
    default_branch: str,
) -> int:
    repo = pygit2.Repository(str(checkout_path))
    count = 0
    for record in iter_commits(repo, default_branch):
        developer_id = db.upsert_developer(
            repo_id=repo_id,
            email=record.author_email,
            display_name=record.author_name,
            first_commit_at=record.committed_at,
            last_commit_at=record.committed_at,
        )
        db.upsert_commit(
            repo_id=repo_id,
            sha=record.sha,
            developer_id=developer_id,
            message=record.message,
            committed_at=record.committed_at,
            is_merge=record.is_merge,
            additions=record.additions,
            deletions=record.deletions,
            files_changed=record.files_changed,
        )
        count += 1
    return count


def run_a1(
    *,
    repo_id: str | None = None,
    owner: str | None = None,
    repo_name: str | None = None,
    clone_url: str | None = None,
    default_branch: str | None = None,
    refresh: bool = False,
) -> tuple[str, Path, int]:
    settings = Settings.load()
    db = Database.from_settings(settings)

    if repo_id:
        repo_row = db.fetch_repo(repo_id)
        if repo_row is None:
            raise RuntimeError(f"No repos row found for repo_id={repo_id}")
        owner = repo_row["github_owner"]
        repo_name = repo_row["github_repo"]
        clone_url = repo_row["clone_url"]
        default_branch = repo_row["default_branch"]
    else:
        owner = owner or settings.target_repo_owner
        repo_name = repo_name or settings.target_repo_name
        clone_url = clone_url or settings.target_repo_clone_url
        default_branch = default_branch or settings.target_repo_default_branch
        if not owner or not repo_name or not clone_url:
            raise RuntimeError(
                "Provide --repo-id or set TARGET_REPO_OWNER, TARGET_REPO_NAME, and TARGET_REPO_CLONE_URL."
            )
        repo_id = db.upsert_repo(
            github_owner=owner,
            github_repo=repo_name,
            clone_url=clone_url,
            default_branch=default_branch,
        )

    checkout_path = repo_checkout_path(settings.ingestion_workdir, owner, repo_name)
    clone_or_open_repo(
        clone_url=clone_url,
        checkout_path=checkout_path,
        default_branch=default_branch or "main",
        refresh=refresh,
    )
    commit_count = ingest_commits(
        db=db,
        repo_id=repo_id,
        checkout_path=checkout_path,
        default_branch=default_branch or "main",
    )
    return repo_id, checkout_path, commit_count


def main() -> None:
    parser = argparse.ArgumentParser(description="A1: clone a repo and ingest commits/developers.")
    parser.add_argument("--repo-id", help="Existing repos.id to ingest.")
    parser.add_argument("--owner", help="GitHub owner, used when --repo-id is omitted.")
    parser.add_argument("--repo", dest="repo_name", help="GitHub repo, used when --repo-id is omitted.")
    parser.add_argument("--clone-url", help="Git clone URL, used when --repo-id is omitted.")
    parser.add_argument("--default-branch", default=None)
    parser.add_argument("--refresh", action="store_true", help="Delete and reclone the local checkout.")
    args = parser.parse_args()

    repo_id, checkout_path, commit_count = run_a1(
        repo_id=args.repo_id,
        owner=args.owner,
        repo_name=args.repo_name,
        clone_url=args.clone_url,
        default_branch=args.default_branch,
        refresh=args.refresh,
    )
    print(f"A1 complete: repo_id={repo_id} checkout={checkout_path} commits_upserted={commit_count}")


if __name__ == "__main__":
    main()
