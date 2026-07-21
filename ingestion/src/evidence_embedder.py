from __future__ import annotations

import argparse
import re
from pathlib import Path
from typing import Any

from .clone import repo_checkout_path
from .config import Settings
from .db_client import Database
from .local_embeddings import embed_texts

# ── Chunking ──────────────────────────────────────────────────────────────────

# Simple sentence-boundary-aware chunking for MVP.
# Splits on sentence boundaries, groups into chunks of roughly MAX_CHARS.
MAX_CHARS = 800
OVERLAP = 100


def chunk_text(text: str, max_chars: int = MAX_CHARS, overlap: int = OVERLAP) -> list[str]:
    """Split text into overlapping chunks at sentence boundaries."""
    if not text or not text.strip():
        return []

    # split on sentence boundaries
    sentences = re.split(r"(?<=[.!?])\s+", text)
    sentences = [s.strip() for s in sentences if s.strip()]

    chunks: list[str] = []
    current: list[str] = []
    current_len = 0

    for sentence in sentences:
        if current_len + len(sentence) > max_chars and current:
            chunks.append(" ".join(current))
            # overlap: keep last sentence if it fits
            if overlap > 0 and len(current[-1]) < overlap:
                current = [current[-1]]
                current_len = len(current[-1]) + 1
            else:
                current = []
                current_len = 0
        current.append(sentence)
        current_len += len(sentence) + 1  # +1 for space

    if current:
        chunks.append(" ".join(current))

    # If we still have no chunks (e.g. single huge sentence), force-split
    if not chunks and text.strip():
        chunks = [text[i : i + max_chars] for i in range(0, len(text), max_chars - overlap)]

    return chunks


# ── Persist ───────────────────────────────────────────────────────────────────

def embed_and_persist(
    *,
    db: Database,
    repo_id: str,
    batch_size: int = 32,
) -> dict[str, int]:
    """
    Read evidence_nodes, chunk + embed, insert into evidence_embeddings.
    Skips evidence nodes that already have embeddings.
    """
    counts = {"evidence_nodes_processed": 0, "chunks_embedded": 0, "skipped": 0}

    # Fetch ALL evidence nodes (we'll handle dedup at the chunk level)
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                select en.id, en.title, en.body_text
                from evidence_nodes en
                where en.repo_id = %s
                order by en.created_at_source desc
                """,
                (repo_id,),
            )
            rows = cur.fetchall()

    if not rows:
        print("  No evidence nodes found. Run A4 first.")
        return counts

    print(f"  Found {len(rows)} evidence nodes total.")

    # Build chunks with their evidence_node_id
    all_chunks: list[tuple[str, int, str]] = []  # (evidence_node_id, chunk_index, chunk_text)
    evidence_ids_to_embed: set[str] = set()

    for evidence_id, title, body in rows:
        full_text = f"{title or ''}\n\n{body or ''}"
        chunks = chunk_text(full_text)
        if not chunks:
            chunks = [title or "(empty)"]
        evidence_ids_to_embed.add(str(evidence_id))
        for idx, chunk in enumerate(chunks):
            all_chunks.append((str(evidence_id), idx, chunk))

    counts["evidence_nodes_processed"] = len(evidence_ids_to_embed)
    total_chunks = len(all_chunks)
    print(f"  Total chunks to embed: {total_chunks}")

    if not all_chunks:
        return counts

    # Remove old embeddings for these evidence nodes so re-runs are clean
    with db.connect() as conn:
        with conn.cursor() as cur:
            # Delete in batches to avoid query size issues
            ev_ids = list(evidence_ids_to_embed)
            for i in range(0, len(ev_ids), 500):
                batch_ids = ev_ids[i : i + 500]
                cur.execute(
                    "delete from evidence_embeddings where evidence_node_id = any(%s::uuid[])",
                    (batch_ids,),
                )
            counts["skipped"] = cur.rowcount
    if counts["skipped"]:
        print(f"  Cleared {counts['skipped']} existing embeddings for clean re-insert.")

    # Embed in batches
    for start in range(0, total_chunks, batch_size):
        batch = all_chunks[start : start + batch_size]
        batch_texts = [c[2] for c in batch]
        print(f"    Embedding batch {start // batch_size + 1}/{(total_chunks + batch_size - 1) // batch_size} ({len(batch_texts)} chunks)...")

        vectors = embed_texts(batch_texts, batch_size=batch_size)

        # Insert into evidence_embeddings (simple insert, no conflict clause needed)
        with db.connect() as conn:
            with conn.cursor() as cur:
                for (evidence_id, chunk_idx, chunk_txt), vector in zip(batch, vectors):
                    cur.execute(
                        """
                        insert into evidence_embeddings (
                          evidence_node_id, chunk_index, chunk_text, embedding
                        )
                        values (%s, %s, %s, %s::vector)
                        """,
                        (evidence_id, chunk_idx, chunk_txt, vector),
                    )
                    counts["chunks_embedded"] += 1

    return counts


# ── Resolve repo context ──────────────────────────────────────────────────────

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


def run_a5(
    repo_id: str | None = None,
    owner: str | None = None,
    repo_name: str | None = None,
    batch_size: int = 32,
) -> dict[str, int]:
    settings = Settings.load()
    db = Database.from_settings(settings)
    resolved_repo_id, _, _, _ = resolve_repo_context(
        db, settings, repo_id, owner, repo_name,
    )
    return embed_and_persist(
        db=db,
        repo_id=resolved_repo_id,
        batch_size=batch_size,
    )


def main() -> None:
    parser = argparse.ArgumentParser(
        description="A5: chunk + embed evidence_nodes into evidence_embeddings."
    )
    parser.add_argument("--repo-id", help="Existing repos.id.")
    parser.add_argument("--owner", help="GitHub owner for repo lookup.")
    parser.add_argument("--repo", dest="repo_name", help="GitHub repo name for repo lookup.")
    parser.add_argument("--batch-size", type=int, default=32, help="Embedding batch size (default 32).")
    args = parser.parse_args()
    counts = run_a5(
        repo_id=args.repo_id,
        owner=args.owner,
        repo_name=args.repo_name,
        batch_size=args.batch_size,
    )
    print("A5 complete:")
    for key, value in counts.items():
        print(f"  {key}: {value}")


if __name__ == "__main__":
    main()
