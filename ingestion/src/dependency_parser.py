from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

from .clone import repo_checkout_path
from .config import Settings
from .db_client import Database


# ── manifest finders ──────────────────────────────────────────────────────────

PYTHON_MANIFESTS = {"requirements.txt", "pyproject.toml", "poetry.lock", "Pipfile", "Pipfile.lock"}
NODE_MANIFESTS = {"package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb"}
DOCKER_MANIFESTS = {"docker-compose.yml", "docker-compose.yaml", "compose.yaml", "compose.yml"}
DOCKERFILE_NAMES = {"Dockerfile", "dockerfile"}

IGNORED_DIRS = {
    ".git", ".hg", ".svn", ".next", ".nuxt", ".turbo",
    ".venv", "venv", "__pycache__", "node_modules",
    "dist", "build", "coverage", ".pytest_cache", ".mypy_cache",
}


def find_manifests(root: Path) -> list[Path]:
    """Return all dependency-manifest paths under *root*, ignoring build/venv dirs."""
    results: list[Path] = []
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        parts = set(path.relative_to(root).parts)
        if parts & IGNORED_DIRS:
            continue
        name = path.name.lower()
        if name in PYTHON_MANIFESTS | NODE_MANIFESTS | DOCKER_MANIFESTS | DOCKERFILE_NAMES:
            results.append(path)
    return results


# ── parsers (each returns list[dict]) ─────────────────────────────────────────

def parse_requirements_txt(path: Path) -> list[dict[str, Any]]:
    """Parse a pip requirements.txt-style file."""
    deps: list[dict[str, Any]] = []
    text = path.read_text(encoding="utf-8", errors="ignore")
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or line.startswith("-"):
            continue
        # strip extras and version constraints
        match = re.match(r"^([A-Za-z0-9_.-]+)", line)
        if match:
            deps.append({
                "name": match.group(1).lower(),
                "raw": line,
                "source_file": path.name,
            })
    return deps


def parse_pyproject_toml(path: Path) -> list[dict[str, Any]]:
    """Extract dependency names from [project] and [tool.poetry] sections."""
    deps: list[dict[str, Any]] = []
    text = path.read_text(encoding="utf-8", errors="ignore")
    # simple TOML section-based extraction (no full TOML parser needed for MVP)
    in_section: str | None = None
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            in_section = stripped[1:-1].lower()
            continue
        # skip empty / comments
        if not stripped or stripped.startswith("#"):
            continue
        if in_section in ("project", "tool.poetry.dependencies", "tool.poetry.dev-dependencies"):
            # key = "value" or key = { ... }
            # For dependencies: "package>=1.0"
            if "=" in stripped:
                key = stripped.split("=")[0].strip().strip('"').strip("'")
                if key in ("name", "version", "description", "requires-python", "python"):
                    continue
                deps.append({
                    "name": key.lower().split("[")[0],
                    "raw": stripped,
                    "source_file": path.name,
                    "dependency_group": _poetry_group(in_section),
                })
        elif in_section == "project.optional-dependencies":
            # keys are extras group names, values are lists
            if "=" in stripped:
                key = stripped.split("=")[0].strip().strip('"').strip("'")
                deps.append({
                    "name": key.lower(),
                    "raw": stripped,
                    "source_file": path.name,
                    "dependency_group": "optional",
                })
    return deps


def _poetry_group(section: str) -> str:
    if "dev" in section:
        return "dev"
    return "dependencies"


def parse_package_json(path: Path) -> list[dict[str, Any]]:
    """Extract dependencies and devDependencies from package.json."""
    deps: list[dict[str, Any]] = []
    try:
        data = json.loads(path.read_text(encoding="utf-8", errors="ignore"))
    except (json.JSONDecodeError, ValueError):
        return deps

    for group_name in ("dependencies", "devDependencies", "peerDependencies"):
        group = data.get(group_name, {})
        if isinstance(group, dict):
            for pkg_name, version in group.items():
                deps.append({
                    "name": pkg_name.lower(),
                    "version": str(version) if version else None,
                    "source_file": path.name,
                    "dependency_group": group_name,
                })
    return deps


def parse_docker_compose(path: Path) -> list[dict[str, Any]]:
    """Extract service image names from docker-compose files (simple YAML scraping)."""
    deps: list[dict[str, Any]] = []
    text = path.read_text(encoding="utf-8", errors="ignore")
    # Look for "image: postgres:15" or "image: redis" patterns
    image_re = re.compile(r"^\s*image:\s*['\"]?([A-Za-z0-9_.:-]+)['\"]?", re.MULTILINE)
    for match in image_re.finditer(text):
        image = match.group(1).split(":")[0]
        deps.append({
            "name": image.lower(),
            "raw": match.group(0),
            "source_file": path.name,
            "dependency_group": "image",
        })
    return deps


def parse_dockerfile(path: Path) -> list[dict[str, Any]]:
    """Extract FROM base images from Dockerfiles."""
    deps: list[dict[str, Any]] = []
    text = path.read_text(encoding="utf-8", errors="ignore")
    from_re = re.compile(r"^\s*FROM\s+['\"]?([A-Za-z0-9_.:/@-]+)['\"]?", re.MULTILINE)
    for match in from_re.finditer(text):
        image = match.group(1)
        # strip tag/digest
        base = image.split(":")[0].split("@")[0]
        deps.append({
            "name": base.lower(),
            "raw": image,
            "source_file": path.name,
            "dependency_group": "base_image",
        })
    return deps


# ── manifest dispatcher ───────────────────────────────────────────────────────

PARSERS: dict[str, Any] = {
    "requirements.txt": parse_requirements_txt,
    "pyproject.toml": parse_pyproject_toml,
    "package.json": parse_package_json,
    "docker-compose.yml": parse_docker_compose,
    "docker-compose.yaml": parse_docker_compose,
    "compose.yaml": parse_docker_compose,
    "compose.yml": parse_docker_compose,
    "Dockerfile": parse_dockerfile,
    "dockerfile": parse_dockerfile,
}


def parse_manifest(path: Path) -> list[dict[str, Any]]:
    parser = PARSERS.get(path.name.lower())
    if parser is None:
        return []
    return parser(path)


# ── service discovery (reuses A2 heuristic) ───────────────────────────────────

def service_name_for(relative_path: str, repo_name: str) -> str:
    first = relative_path.split("/", 1)[0]
    if "/" not in relative_path:
        return repo_name
    return first


# ── persist ───────────────────────────────────────────────────────────────────

def parse_and_persist(
    *,
    db: Database,
    repo_id: str,
    checkout_path: Path,
    repo_name: str,
) -> dict[str, int]:
    manifests = find_manifests(checkout_path)
    latest_commit_id = db.fetch_latest_commit_id(repo_id)

    # preload existing service nodes (same heuristic as A2)
    service_node_ids: dict[str, str] = {}
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                select name, id
                from graph_nodes
                where repo_id = %s and type = 'service'
                """,
                (repo_id,),
            )
            for name, node_id in cur.fetchall():
                service_node_ids[name] = str(node_id)

    counts = {
        "manifests_found": len(manifests),
        "technology_nodes": 0,
        "depends_on_edges": 0,
    }

    with db.connect() as conn:
        # reuse the same GraphWriter approach from A2 for node/edge dedup
        from .code_parser.structure_parser import GraphWriter
        writer = GraphWriter(conn, repo_id)

        for manifest_path in manifests:
            relative = manifest_path.relative_to(checkout_path).as_posix()
            service = service_name_for(relative, repo_name)

            # ensure service node exists (create if missing from A2)
            if service not in service_node_ids:
                service_node_ids[service] = writer.find_or_create_node(
                    node_type="service",
                    name=service,
                    path=service,
                    metadata={"source": "a3_service_heuristic"},
                    first_seen_commit_id=latest_commit_id,
                    last_seen_commit_id=latest_commit_id,
                )

            deps = parse_manifest(manifest_path)
            for dep in deps:
                tech_node_id = writer.find_or_create_node(
                    node_type="technology",
                    name=dep["name"],
                    path=None,
                    metadata={
                        "source_file": relative,
                        "version": dep.get("version"),
                        "dependency_group": dep.get("dependency_group"),
                        "raw": dep.get("raw"),
                    },
                    first_seen_commit_id=latest_commit_id,
                    last_seen_commit_id=latest_commit_id,
                )
                counts["technology_nodes"] += 1

                # link service -> technology
                writer.find_or_create_edge(
                    src_node_id=service_node_ids[service],
                    dst_node_id=tech_node_id,
                    edge_type="depends_on",
                    metadata={
                        "source": "a3_dependency_parser",
                        "manifest": relative,
                        "dependency_group": dep.get("dependency_group"),
                    },
                    valid_from_commit_id=latest_commit_id,
                )
                counts["depends_on_edges"] += 1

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


def run_a3(repo_id: str | None = None, owner: str | None = None, repo_name: str | None = None) -> dict[str, int]:
    settings = Settings.load()
    db = Database.from_settings(settings)
    resolved_repo_id, _, resolved_repo, checkout_path = resolve_repo_context(
        db, settings, repo_id, owner, repo_name,
    )
    return parse_and_persist(
        db=db,
        repo_id=resolved_repo_id,
        checkout_path=checkout_path,
        repo_name=resolved_repo,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="A3: parse dependency manifests into technology nodes and depends_on edges.")
    parser.add_argument("--repo-id", help="Existing repos.id to parse.")
    parser.add_argument("--owner", help="GitHub owner for repo lookup.")
    parser.add_argument("--repo", dest="repo_name", help="GitHub repo name for repo lookup.")
    args = parser.parse_args()
    counts = run_a3(repo_id=args.repo_id, owner=args.owner, repo_name=args.repo_name)
    print("A3 complete:")
    for key, value in counts.items():
        print(f"  {key}: {value}")


if __name__ == "__main__":
    main()
