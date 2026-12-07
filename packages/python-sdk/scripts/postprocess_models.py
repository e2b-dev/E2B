"""Post-process the generated msgspec models.

Default every optional field to ``UNSET``: datamodel-codegen fills optional
fields with the spec default (or ``None`` for nullable ones), which msgspec
would then always send. The SDK only sends what the caller set, so the server
stays the one applying its defaults.

Drop the value constraints (``ge``, ``max_length``, ...) from ``Meta``: msgspec
only checks them when decoding, where they would reject responses the API
does send (e.g. templates with ``cpuCount`` 0), and the API validates requests.
"""

import ast
import sys


def _unset_defaults(source: str) -> str:
    lines = source.splitlines(keepends=True)
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line))

    def pos(lineno: int | None, col: int | None) -> int:
        assert lineno is not None and col is not None
        return offsets[lineno - 1] + len(lines[lineno - 1].encode()[:col].decode())

    edits: list[tuple[int, int, str]] = []
    for cls in ast.walk(ast.parse(source)):
        if not isinstance(cls, ast.ClassDef):
            continue
        for node in cls.body:
            if not isinstance(node, ast.AnnAssign) or node.value is None:
                continue
            value = node.value
            if isinstance(value, ast.Call):
                default = next(
                    (k.value for k in value.keywords if k.arg == "default"), None
                )
                if default is None:
                    continue
                value = default
            if isinstance(value, ast.Name) and value.id == "UNSET":
                continue
            edits.append(
                (
                    pos(value.lineno, value.col_offset),
                    pos(value.end_lineno, value.end_col_offset),
                    "UNSET",
                )
            )
            annotation = ast.get_source_segment(source, node.annotation) or ""
            if "UnsetType" not in annotation:
                end = pos(node.annotation.end_lineno, node.annotation.end_col_offset)
                edits.append((end, end, " | UnsetType"))

    for start, end, text in sorted(edits, reverse=True):
        source = source[:start] + text + source[end:]
    return source


_CONSTRAINTS = {
    "gt",
    "ge",
    "lt",
    "le",
    "multiple_of",
    "pattern",
    "min_length",
    "max_length",
}


def _drop_constraints(source: str) -> str:
    lines = source.splitlines(keepends=True)
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line))

    def pos(lineno: int | None, col: int | None) -> int:
        assert lineno is not None and col is not None
        return offsets[lineno - 1] + len(lines[lineno - 1].encode()[:col].decode())

    edits: list[tuple[int, int, str]] = []
    for node in ast.walk(ast.parse(source)):
        if not (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id == "Meta"
            and any(k.arg in _CONSTRAINTS for k in node.keywords)
        ):
            continue
        kept = [
            ast.get_source_segment(source, k) or ""
            for k in node.keywords
            if k.arg not in _CONSTRAINTS
        ]
        edits.append(
            (
                pos(node.lineno, node.col_offset),
                pos(node.end_lineno, node.end_col_offset),
                f"Meta({', '.join(kept)})",
            )
        )

    for start, end, text in sorted(edits, reverse=True):
        source = source[:start] + text + source[end:]
    return source


if __name__ == "__main__":
    for path in sys.argv[1:]:
        with open(path) as f:
            source = f.read()
        with open(path, "w") as f:
            f.write(_drop_constraints(_unset_defaults(source)))
