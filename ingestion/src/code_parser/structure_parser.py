from __future__ import annotations

import argparse
import ast
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

from psycopg2.extras import Json

from ..clone import repo_checkout_path
from ..config import Settings
from ..db_client import Database


IGNORED_DIRS = {
    ".git",
    ".hg",
    ".svn",
    ".next",
    ".nuxt",
    ".turbo",
    ".venv",
    "venv",
    "__pycache__",
    "node_modules",
    "dist",
    "build",
    "coverage",
    ".pytest_cache",
    ".mypy_cache",
}

CODE_EXTENSIONS = {
    ".py",
    ".js",
    ".jsx",
    ".ts",
    ".tsx",
    ".mjs",
    ".cjs",
    ".go",
    ".java",
    ".rb",
    ".php",
    ".rs",
    ".cs",
}

JS_IMPORT_RE = re.compile(
    r"""(?:import\s+(?:.+?\s+from\s+)?|export\s+.+?\s+from\s+|require\()\s*['"]([^'"]+)['"]""",
    re.MULTILINE,
)
JS_FUNCTION_RE = re.compile(
    r"""
    (?:export\s+default\s+|export\s+)?(?:async\s+)?
    (?:
      function\s+([A-Za-z_$][\w$]*)\s*\(
      |
      const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>
      |
      ([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?\([^)]*\)\s*=>
    )
    """,
    re.MULTILINE | re.VERBOSE,
)
JS_CLASS_RE = re.compile(r"(?:export\s+)?class\s+([A-Za-z_$][\w$]*)", re.MULTILINE)
JS_CALL_RE = re.compile(r"\b([A-Za-z_$][\w$]*)\s*\(", re.MULTILINE)


@dataclass(frozen=True)
class Symbol:
    name: str
    type: str
    line: int | None = None


@dataclass
class FileAnalysis:
    relative_path: str
    language: str
    imports: set[str] = field(default_factory=set)
    functions: list[Symbol] = field(default_factory=list)
    classes: list[Symbol] = field(default_factory=list)
    calls: list[str] = field(default_factory=list)


class GraphWriter:
    def __init__(self, conn: Any, repo_id: str) -> None:
        self.conn = conn
        self.repo_id = repo_id
        self.node_cache: dict[tuple[str, str, str | None], str] = {}
        self.edge_cache: dict[tuple[str, str, str], str] = {}
        self._preload_existing()

    def _preload_existing(self) -> None:
        with self.conn.cursor() as cur:
            cur.execute(
                """
                select id, type::text, name, path
                from graph_nodes
                where repo_id = %s
                """,
                (self.repo_id,),
            )
            for node_id, node_type, name, path in cur.fetchall():
                self.node_cache[(node_type, name, path)] = str(node_id)

            cur.execute(
                """
                select id, src_node_id, dst_node_id, type::text
                from graph_edges
                where repo_id = %s and valid_to_commit_id is null
                """,
                (self.repo_id,),
            )
            for edge_id, src_node_id, dst_node_id, edge_type in cur.fetchall():
                self.edge_cache[(str(src_node_id), str(dst_node_id), edge_type)] = str(edge_id)

    def find_or_create_node(
        self,
        *,
        node_type: str,
        name: str,
        path: str | None,
        metadata: dict[str, Any] | None = None,
        first_seen_commit_id: str | None = None,
        last_seen_commit_id: str | None = None,
    ) -> str:
        cache_key = (node_type, name, path)
        if cache_key in self.node_cache:
            return self.node_cache[cache_key]
        metadata = metadata or {}
        with self.conn.cursor() as cur:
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
                    self.repo_id,
                    node_type,
                    name,
                    path,
                    Json(metadata),
                    first_seen_commit_id,
                    last_seen_commit_id,
                ),
            )
            node_id = str(cur.fetchone()[0])
        self.node_cache[cache_key] = node_id
        return node_id

    def find_or_create_edge(
        self,
        *,
        src_node_id: str,
        dst_node_id: str,
        edge_type: str,
        weight: float = 1,
        metadata: dict[str, Any] | None = None,
        valid_from_commit_id: str | None = None,
    ) -> str:
        cache_key = (src_node_id, dst_node_id, edge_type)
        if cache_key in self.edge_cache:
            return self.edge_cache[cache_key]
        metadata = metadata or {}
        with self.conn.cursor() as cur:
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
                    self.repo_id,
                    src_node_id,
                    dst_node_id,
                    edge_type,
                    weight,
                    Json(metadata),
                    valid_from_commit_id,
                ),
            )
            edge_id = str(cur.fetchone()[0])
        self.edge_cache[cache_key] = edge_id
        return edge_id


def iter_code_files(root: Path) -> Iterable[Path]:
    for path in root.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in CODE_EXTENSIONS:
            continue
        parts = set(path.relative_to(root).parts)
        if parts & IGNORED_DIRS:
            continue
        yield path


def language_for(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".py":
        return "python"
    if suffix in {".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"}:
        return "javascript"
    return suffix.lstrip(".") or "unknown"


def analyze_file(root: Path, path: Path) -> FileAnalysis:
    relative_path = path.relative_to(root).as_posix()
    language = language_for(path)
    text = path.read_text(encoding="utf-8", errors="ignore")
    if language == "python":
        return analyze_python(relative_path, text)
    if language == "javascript":
        return analyze_javascript(relative_path, text)
    return FileAnalysis(relative_path=relative_path, language=language)


def analyze_python(relative_path: str, text: str) -> FileAnalysis:
    analysis = FileAnalysis(relative_path=relative_path, language="python")
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return analysis

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                analysis.imports.add(alias.name)
        elif isinstance(node, ast.ImportFrom):
            module = "." * node.level + (node.module or "")
            analysis.imports.add(module)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            analysis.functions.append(Symbol(name=node.name, type="function", line=node.lineno))
        elif isinstance(node, ast.ClassDef):
            analysis.classes.append(Symbol(name=node.name, type="class", line=node.lineno))
        elif isinstance(node, ast.Call):
            name = call_name(node.func)
            if name:
                analysis.calls.append(name)
    return analysis


def call_name(node: ast.AST) -> str | None:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        return node.attr
    return None


def analyze_javascript(relative_path: str, text: str) -> FileAnalysis:
    analysis = FileAnalysis(relative_path=relative_path, language="javascript")
    analysis.imports.update(match.group(1) for match in JS_IMPORT_RE.finditer(text))
    for match in JS_FUNCTION_RE.finditer(text):
        name = next((group for group in match.groups() if group), None)
        if name:
            analysis.functions.append(Symbol(name=name, type="function", line=line_number(text, match.start())))
    for match in JS_CLASS_RE.finditer(text):
        analysis.classes.append(Symbol(name=match.group(1), type="class", line=line_number(text, match.start())))
    analysis.calls.extend(match.group(1) for match in JS_CALL_RE.finditer(text))
    return analysis


def line_number(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


def service_name_for(relative_path: str, repo_name: str) -> str:
    first = relative_path.split("/", 1)[0]
    if "/" not in relative_path:
        return repo_name
    return first


def resolve_import(root: Path, importer_relative_path: str, import_name: str) -> str | None:
    importer = root / importer_relative_path
    if import_name.startswith("."):
        return resolve_python_relative(root, importer, import_name)
    if import_name.startswith("/"):
        return None
    if import_name.startswith("./") or import_name.startswith("../"):
        return resolve_js_relative(root, importer, import_name)
    return resolve_python_absolute(root, import_name)


def resolve_python_relative(root: Path, importer: Path, import_name: str) -> str | None:
    level = len(import_name) - len(import_name.lstrip("."))
    module = import_name.lstrip(".")
    base = importer.parent
    for _ in range(max(level - 1, 0)):
        base = base.parent
    candidate_parts = [part for part in module.split(".") if part]
    return resolve_module_path(root, base, candidate_parts)


def resolve_python_absolute(root: Path, import_name: str) -> str | None:
    parts = [part for part in import_name.split(".") if part]
    resolved = resolve_module_path(root, root, parts)
    if resolved:
        return resolved
    if not parts:
        return None

    first = parts[0]
    for candidate_root in root.rglob(first):
        if not candidate_root.is_dir():
            continue
        if set(candidate_root.relative_to(root).parts) & IGNORED_DIRS:
            continue
        resolved = resolve_module_path(root, candidate_root.parent, parts)
        if resolved:
            return resolved
    return None


def resolve_js_relative(root: Path, importer: Path, import_name: str) -> str | None:
    base = (importer.parent / import_name).resolve()
    for candidate in js_candidates(base):
        try:
            if candidate.exists() and root.resolve() in candidate.resolve().parents:
                return candidate.relative_to(root).as_posix()
        except ValueError:
            continue
    return None


def js_candidates(base: Path) -> Iterable[Path]:
    if base.suffix:
        yield base
    for suffix in (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"):
        yield base.with_suffix(suffix)
    for suffix in (".ts", ".tsx", ".js", ".jsx"):
        yield base / f"index{suffix}"


def resolve_module_path(root: Path, base: Path, parts: list[str]) -> str | None:
    module_path = base.joinpath(*parts) if parts else base
    candidates = [
        module_path.with_suffix(".py"),
        module_path / "__init__.py",
    ]
    for candidate in candidates:
        try:
            if candidate.exists() and root.resolve() in candidate.resolve().parents:
                return candidate.relative_to(root).as_posix()
        except ValueError:
            continue
    return None


def parse_and_persist(
    *,
    db: Database,
    repo_id: str,
    checkout_path: Path,
    repo_name: str,
) -> dict[str, int]:
    latest_commit_id = db.fetch_latest_commit_id(repo_id)
    analyses = [analyze_file(checkout_path, path) for path in iter_code_files(checkout_path)]
    file_node_ids: dict[str, str] = {}
    symbol_node_ids: dict[tuple[str, str], str] = {}
    service_node_ids: dict[str, str] = {}

    counts = {
        "services": 0,
        "files": 0,
        "functions": 0,
        "classes": 0,
        "owns_edges": 0,
        "imports_edges": 0,
        "calls_edges": 0,
    }

    with db.connect() as conn:
        writer = GraphWriter(conn, repo_id)
        for analysis in analyses:
            service_name = service_name_for(analysis.relative_path, repo_name)
            if service_name not in service_node_ids:
                service_node_ids[service_name] = writer.find_or_create_node(
                    node_type="service",
                    name=service_name,
                    path=service_name,
                    metadata={"source": "a2_service_heuristic"},
                    first_seen_commit_id=latest_commit_id,
                    last_seen_commit_id=latest_commit_id,
                )
                counts["services"] += 1

            file_node_id = writer.find_or_create_node(
                node_type="file",
                name=Path(analysis.relative_path).name,
                path=analysis.relative_path,
                metadata={"language": analysis.language},
                first_seen_commit_id=latest_commit_id,
                last_seen_commit_id=latest_commit_id,
            )
            file_node_ids[analysis.relative_path] = file_node_id
            counts["files"] += 1
            writer.find_or_create_edge(
                src_node_id=service_node_ids[service_name],
                dst_node_id=file_node_id,
                edge_type="owns",
                metadata={"source": "a2_service_heuristic"},
                valid_from_commit_id=latest_commit_id,
            )
            counts["owns_edges"] += 1

            for symbol in analysis.functions:
                symbol_path = f"{analysis.relative_path}#{symbol.name}"
                node_id = writer.find_or_create_node(
                    node_type="function",
                    name=symbol.name,
                    path=symbol_path,
                    metadata={"file_path": analysis.relative_path, "line": symbol.line},
                    first_seen_commit_id=latest_commit_id,
                    last_seen_commit_id=latest_commit_id,
                )
                symbol_node_ids[(analysis.relative_path, symbol.name)] = node_id
                counts["functions"] += 1
                writer.find_or_create_edge(
                    src_node_id=file_node_id,
                    dst_node_id=node_id,
                    edge_type="owns",
                    metadata={"source": "a2_symbol_parent"},
                    valid_from_commit_id=latest_commit_id,
                )

            for symbol in analysis.classes:
                symbol_path = f"{analysis.relative_path}#{symbol.name}"
                node_id = writer.find_or_create_node(
                    node_type="class",
                    name=symbol.name,
                    path=symbol_path,
                    metadata={"file_path": analysis.relative_path, "line": symbol.line},
                    first_seen_commit_id=latest_commit_id,
                    last_seen_commit_id=latest_commit_id,
                )
                symbol_node_ids[(analysis.relative_path, symbol.name)] = node_id
                counts["classes"] += 1
                writer.find_or_create_edge(
                    src_node_id=file_node_id,
                    dst_node_id=node_id,
                    edge_type="owns",
                    metadata={"source": "a2_symbol_parent"},
                    valid_from_commit_id=latest_commit_id,
                )

        for analysis in analyses:
            src_file_id = file_node_ids.get(analysis.relative_path)
            if not src_file_id:
                continue
            for import_name in analysis.imports:
                dst_path = resolve_import(checkout_path, analysis.relative_path, import_name)
                dst_file_id = file_node_ids.get(dst_path or "")
                if not dst_file_id:
                    continue
                writer.find_or_create_edge(
                    src_node_id=src_file_id,
                    dst_node_id=dst_file_id,
                    edge_type="imports",
                    metadata={"import": import_name},
                    valid_from_commit_id=latest_commit_id,
                )
                counts["imports_edges"] += 1

            for call in analysis.calls:
                dst_symbol_id = symbol_node_ids.get((analysis.relative_path, call))
                if not dst_symbol_id:
                    continue
                writer.find_or_create_edge(
                    src_node_id=src_file_id,
                    dst_node_id=dst_symbol_id,
                    edge_type="calls",
                    metadata={"call": call, "scope": "same_file"},
                    valid_from_commit_id=latest_commit_id,
                )
                counts["calls_edges"] += 1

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


def run_a2(repo_id: str | None = None, owner: str | None = None, repo_name: str | None = None) -> dict[str, int]:
    settings = Settings.load()
    db = Database.from_settings(settings)
    resolved_repo_id, _, resolved_repo, checkout_path = resolve_repo_context(
        db,
        settings,
        repo_id,
        owner,
        repo_name,
    )
    return parse_and_persist(
        db=db,
        repo_id=resolved_repo_id,
        checkout_path=checkout_path,
        repo_name=resolved_repo,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="A2: parse code structure into graph_nodes/graph_edges.")
    parser.add_argument("--repo-id", help="Existing repos.id to parse.")
    parser.add_argument("--owner", help="GitHub owner for repo lookup.")
    parser.add_argument("--repo", dest="repo_name", help="GitHub repo for repo lookup.")
    args = parser.parse_args()
    counts = run_a2(repo_id=args.repo_id, owner=args.owner, repo_name=args.repo_name)
    print("A2 complete:")
    for key, value in counts.items():
        print(f"  {key}: {value}")


if __name__ == "__main__":
    main()
