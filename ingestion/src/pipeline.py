from __future__ import annotations

import argparse
import sys
import traceback
from datetime import datetime, timezone
from pathlib import Path

from .config import Settings
from .db_client import Database


def run_pipeline(
    *,
    job_id: str | None = None,
    owner: str | None = None,
    repo_name: str | None = None,
    clone_url: str | None = None,
    default_branch: str = "main",
    refresh: bool = False,
    github_token: str | None = None,
) -> dict[str, str]:
    """
    Run the full ingestion pipeline: A1 through A8 in order.
    If *job_id* is provided, updates ingestion_jobs.stage/progress as it goes.
    """
    settings = Settings.load()
    db = Database.from_settings(settings)

    stages = [
        ("clone", "A1: clone + commit walker"),
        ("parse", "A2: code structure parser"),
        ("deps", "A3: dependency manifest parser"),
        ("github_crawl", "A4: GitHub evidence crawler"),
        ("embed", "A5: evidence embedder"),
        ("snapshot", "A6: snapshot builder"),
        ("analytics", "A7: deterministic analytics"),
        ("evidence_link", "A8: node-evidence linker"),
    ]

    results: dict[str, str] = {}
    # A7 needs the checkout path — resolve it once after A1/A2
    checkout_path: Path | None = None

    def _update_status(stage: str, progress: float, msg: str) -> None:
        print(f"[{stage}] {msg}")
        if job_id:
            try:
                with db.connect() as conn:
                    with conn.cursor() as cur:
                        cur.execute(
                            "update ingestion_jobs set stage = %s, progress = %s, started_at = coalesce(started_at, %s) where id = %s",
                            (stage, progress, datetime.now(timezone.utc), job_id),
                        )
            except Exception:
                pass

    for stage_key, stage_label in stages:
        _update_status(stage_key, stages.index((stage_key, stage_label)) / len(stages), f"Running {stage_label}...")
        try:
            if stage_key == "clone":
                from .commit_walker import run_a1
                repo_id, checkout_path, _ = run_a1(
                    owner=owner, repo_name=repo_name, clone_url=clone_url,
                    default_branch=default_branch, refresh=refresh,
                )
                results[stage_key] = "ok"

            elif stage_key == "parse":
                from .code_parser.structure_parser import run_a2
                run_a2(owner=owner, repo_name=repo_name)
                results[stage_key] = "ok"

            elif stage_key == "deps":
                from .dependency_parser import run_a3
                run_a3(owner=owner, repo_name=repo_name)
                results[stage_key] = "ok"

            elif stage_key == "github_crawl":
                from .github_crawler import run_a4
                run_a4(owner=owner, repo_name=repo_name)
                results[stage_key] = "ok"

            elif stage_key == "embed":
                from .evidence_embedder import run_a5
                run_a5(owner=owner, repo_name=repo_name)
                results[stage_key] = "ok"

            elif stage_key == "snapshot":
                from .snapshot_builder import run_a6
                run_a6(owner=owner, repo_name=repo_name)
                results[stage_key] = "ok"

            elif stage_key == "analytics":
                from .analytics.deterministic_analytics import run_a7
                # Resolve repo + checkout path for A7
                repo_id, _, _, resolved_checkout = db.resolve_repo_context(
                    settings=settings, owner=owner, repo_name=repo_name,
                )
                checkout_path = resolved_checkout
                run_a7(owner=owner, repo_name=repo_name)
                results[stage_key] = "ok"

            elif stage_key == "evidence_link":
                from .node_evidence_linker import run_a8
                run_a8(owner=owner, repo_name=repo_name)
                results[stage_key] = "ok"

        except Exception as exc:
            results[stage_key] = f"error: {exc}"
            _update_status(stage_key, 1.0, f"FAILED: {stage_label} — {exc}")
            if job_id:
                try:
                    with db.connect() as conn:
                        with conn.cursor() as cur:
                            cur.execute(
                                "update ingestion_jobs set status = 'failed', error = %s, finished_at = %s where id = %s",
                                (f"{stage_label}: {exc}\n{traceback.format_exc()}", datetime.now(timezone.utc), job_id),
                            )
                except Exception:
                    pass
            raise

    _update_status("complete", 1.0, "Pipeline complete.")
    if job_id:
        try:
            with db.connect() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        "update ingestion_jobs set status = 'completed', finished_at = %s where id = %s",
                        (datetime.now(timezone.utc), job_id),
                    )
        except Exception:
            pass

    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the full Track A ingestion pipeline (A1→A8).")
    parser.add_argument("--owner"); parser.add_argument("--repo", dest="repo_name")
    parser.add_argument("--clone-url"); parser.add_argument("--default-branch", default="main")
    parser.add_argument("--refresh", action="store_true"); parser.add_argument("--job-id")
    args = parser.parse_args()
    if not args.owner or not args.repo_name:
        print("Error: --owner and --repo are required.")
        sys.exit(1)
    try:
        results = run_pipeline(job_id=args.job_id, owner=args.owner, repo_name=args.repo_name,
                                clone_url=args.clone_url, default_branch=args.default_branch, refresh=args.refresh)
        print("\nPipeline results:")
        for stage, result in results.items():
            print(f"  {stage}: {result}")
    except Exception as exc:
        print(f"\nPipeline failed: {exc}")
        sys.exit(1)


if __name__ == "__main__":
    main()
