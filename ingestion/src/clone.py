from __future__ import annotations

import shutil
from pathlib import Path

import pygit2


def repo_checkout_path(workdir: Path, owner: str, repo: str) -> Path:
    return workdir / owner / repo


def clone_or_open_repo(
    *,
    clone_url: str,
    checkout_path: Path,
    default_branch: str,
    refresh: bool = False,
) -> pygit2.Repository:
    checkout_path.parent.mkdir(parents=True, exist_ok=True)

    if refresh and checkout_path.exists():
        shutil.rmtree(checkout_path)

    if not checkout_path.exists():
        repo = pygit2.clone_repository(clone_url, str(checkout_path))
    else:
        repo = pygit2.Repository(str(checkout_path))
        for remote in repo.remotes:
            if remote.name == "origin":
                remote.fetch()
                break

    _checkout_branch(repo, default_branch)
    return repo


def _checkout_branch(repo: pygit2.Repository, default_branch: str) -> None:
    branch_ref = f"refs/remotes/origin/{default_branch}"
    local_ref = f"refs/heads/{default_branch}"

    if branch_ref in repo.references:
        target = repo.references[branch_ref].target
        if local_ref not in repo.references:
            repo.create_branch(default_branch, repo[target])
        repo.checkout(local_ref)
        repo.set_head(local_ref)
