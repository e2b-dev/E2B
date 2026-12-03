"""Default every optional field of the generated msgspec models to ``UNSET``.

datamodel-codegen fills optional fields with the spec default (or ``None`` for
nullable ones), which msgspec would then always send. The SDK only sends what
the caller set, so the server stays the one applying its defaults.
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


if __name__ == "__main__":
    for path in sys.argv[1:]:
        with open(path) as f:
            source = f.read()
        with open(path, "w") as f:
            f.write(_unset_defaults(source))
