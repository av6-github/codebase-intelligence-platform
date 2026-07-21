from __future__ import annotations

import logging
from typing import Sequence

logger = logging.getLogger(__name__)

_MODEL_NAME = "sentence-transformers/all-MiniLM-L6-v2"
_MODEL_DIM = 384  # actual output dim of all-MiniLM-L6-v2
_TARGET_DIM = 1536  # what the pgvector column expects
_model: object | None = None


def _load_model() -> object:
    global _model
    if _model is not None:
        return _model
    try:
        from sentence_transformers import SentenceTransformer

        logger.info("Loading embedding model %s ...", _MODEL_NAME)
        _model = SentenceTransformer(_MODEL_NAME)
        logger.info("Embedding model loaded (dim=%d).", _MODEL_DIM)
        return _model
    except ImportError as exc:
        raise RuntimeError(
            "sentence-transformers not installed. Run: pip install sentence-transformers"
        ) from exc


def embed_texts(texts: Sequence[str], batch_size: int = 32) -> list[list[float]]:
    """
    Embed a batch of texts and return zero-padded vectors of length _TARGET_DIM.
    """
    if not texts:
        return []
    model = _load_model()
    # encode returns numpy array (n_texts, _MODEL_DIM)
    embeddings = model.encode(
        list(texts),
        batch_size=batch_size,
        show_progress_bar=False,
        normalize_embeddings=False,
    )
    # pad each embedding to _TARGET_DIM
    results: list[list[float]] = []
    for vec in embeddings:
        padded = list(float(v) for v in vec)
        if len(padded) < _TARGET_DIM:
            padded.extend([0.0] * (_TARGET_DIM - len(padded)))
        results.append(padded)
    return results


def embed_text(text: str) -> list[float]:
    """Convenience: embed a single text."""
    return embed_texts([text])[0]
