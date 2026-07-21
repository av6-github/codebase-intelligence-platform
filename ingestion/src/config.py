from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

try:
    from dotenv import load_dotenv
except ModuleNotFoundError:
    load_dotenv = None


PROJECT_ROOT = Path(__file__).resolve().parents[2]
INGESTION_ROOT = Path(__file__).resolve().parents[1]


def _load_env_files() -> None:
    for env_path in (PROJECT_ROOT / ".env", INGESTION_ROOT / ".env", INGESTION_ROOT / ".env.local"):
        if load_dotenv is not None:
            load_dotenv(env_path)
        else:
            _load_env_file_fallback(env_path)


def _load_env_file_fallback(env_path: Path) -> None:
    if not env_path.exists():
        return
    for raw_line in env_path.read_text().splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


def _optional(name: str, default: str | None = None) -> str | None:
    value = os.getenv(name, default)
    if value is None:
        return None
    value = value.strip()
    return value or None


def _required(name: str) -> str:
    value = _optional(name)
    if value is None:
        raise RuntimeError(f"Missing required environment variable: {name}")
    return value


@dataclass(frozen=True)
class Settings:
    supabase_url: str | None
    supabase_service_role_key: str | None
    database_url: str | None
    github_token: str | None
    local_embedding_model: str
    embedding_dim: int
    target_repo_owner: str | None
    target_repo_name: str | None
    target_repo_clone_url: str | None
    target_repo_default_branch: str
    ingestion_workdir: Path

    @classmethod
    def load(cls) -> "Settings":
        _load_env_files()
        workdir = Path(_optional("INGESTION_WORKDIR", ".ingestion-workdir") or ".ingestion-workdir")
        if not workdir.is_absolute():
            workdir = PROJECT_ROOT / workdir

        return cls(
            supabase_url=_optional("SUPABASE_URL"),
            supabase_service_role_key=_optional("SUPABASE_SERVICE_ROLE_KEY"),
            database_url=_optional("DATABASE_URL"),
            github_token=_optional("GITHUB_TOKEN"),
            local_embedding_model=_optional(
                "LOCAL_EMBEDDING_MODEL",
                "sentence-transformers/all-MiniLM-L6-v2",
            )
            or "sentence-transformers/all-MiniLM-L6-v2",
            embedding_dim=int(_optional("EMBEDDING_DIM", "1536") or "1536"),
            target_repo_owner=_optional("TARGET_REPO_OWNER"),
            target_repo_name=_optional("TARGET_REPO_NAME"),
            target_repo_clone_url=_optional("TARGET_REPO_CLONE_URL"),
            target_repo_default_branch=_optional("TARGET_REPO_DEFAULT_BRANCH", "main") or "main",
            ingestion_workdir=workdir,
        )

    def require_database_url(self) -> str:
        if self.database_url is None:
            return _required("DATABASE_URL")
        return self.database_url
