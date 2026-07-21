from __future__ import annotations

import argparse
import sys
import time
import traceback
from datetime import datetime, timezone

from .config import Settings
from .db_client import Database


def poll_and_work(
    *,
    poll_interval: int = 10,
    one_shot: bool = False,
) -> None:
    """Poll ingestion_jobs for queued jobs and run the pipeline for each."""
    settings = Settings.load()
    db = Database.from_settings(settings)

    while True:
        job = None
        try:
            with db.connect() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        select j.id, j.repo_id, r.github_owner, r.github_repo, r.clone_url, r.default_branch
                        from ingestion_jobs j
                        join repos r on r.id = j.repo_id
                        where j.status = 'queued'
                        order by j.created_at
                        limit 1
                        """
                    )
                    row = cur.fetchone()
                    if row:
                        job = {
                            "id": str(row[0]),
                            "repo_id": str(row[1]),
                            "owner": row[2],
                            "repo": row[3],
                            "clone_url": row[4],
                            "default_branch": row[5] or "main",
                        }
                        cur.execute(
                            "update ingestion_jobs set status = 'running', started_at = %s where id = %s",
                            (datetime.now(timezone.utc), job["id"]),
                        )
        except Exception as exc:
            print(f"Worker: DB poll error: {exc}")
            time.sleep(poll_interval)
            continue

        if job:
            print(f"\nWorker: picked up job {job['id']} for {job['owner']}/{job['repo']}")
            try:
                from .pipeline import run_pipeline

                results = run_pipeline(
                    job_id=job["id"],
                    owner=job["owner"],
                    repo_name=job["repo"],
                    clone_url=job["clone_url"],
                    default_branch=job["default_branch"],
                    refresh=False,
                )
                print(f"Worker: job {job['id']} complete. Results: {results}")
            except Exception as exc:
                print(f"Worker: job {job['id']} FAILED: {exc}")
                traceback.print_exc()
        else:
            if one_shot:
                print("Worker: no queued jobs found (one-shot mode).")
                break
            # Wait before polling again
            time.sleep(poll_interval)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="A9: poll ingestion_jobs and run the ingestion pipeline."
    )
    parser.add_argument(
        "--poll-interval",
        type=int,
        default=10,
        help="Seconds between polls (default: 10).",
    )
    parser.add_argument(
        "--one-shot",
        action="store_true",
        help="Process one job and exit.",
    )
    args = parser.parse_args()

    print(f"Worker starting (poll_interval={args.poll_interval}s, one_shot={args.one_shot})...")
    poll_and_work(
        poll_interval=args.poll_interval,
        one_shot=args.one_shot,
    )


if __name__ == "__main__":
    main()
