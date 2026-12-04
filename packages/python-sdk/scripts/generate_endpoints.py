"""Generate the typed endpoint table (``Endpoint`` subclasses, see
``e2b/api/http.py``) for every operation of a bundled OpenAPI spec, from the
``endpoints.py.jinja2`` template next to this script.

Usage: generate_endpoints.py <spec.yml> <models module> <output.py>
"""

import ast
import keyword
import re
import sys
from pathlib import Path
from typing import Any, Optional

import jinja2
import yaml

_METHODS = ("get", "put", "post", "delete", "patch")
_REF = "#/components/{}/"
_SCALARS = {"string": "str", "integer": "int", "number": "float", "boolean": "bool"}


def snake(name: str) -> str:
    name = re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", "_", name)
    name = re.sub(r"\W", "_", name).lower()
    return f"{name}_" if keyword.iskeyword(name) else name


def pascal(name: str) -> str:
    return "".join(part[:1].upper() + part[1:] for part in re.split(r"\W|_", name))


class Generator:
    def __init__(self, spec: dict, models_module: str, model_names: set[str]):
        self.spec = spec
        self.models_module = models_module
        self.model_names = model_names
        self.imports: set[str] = set()
        self.uses_datetime = False
        self.uses_raw_body = False

    def resolve(self, obj: dict, kind: str) -> dict:
        while "$ref" in obj:
            ref = obj["$ref"]
            prefix = _REF.format(kind)
            if not ref.startswith(prefix):
                raise ValueError(f"unsupported $ref {ref}")
            obj = self.spec["components"][kind][ref[len(prefix) :]]
        return obj

    def model(self, name: str) -> str:
        if name not in self.model_names:
            raise ValueError(f"{name} is not in {self.models_module}")
        self.imports.add(name)
        return name

    def type_expr(self, schema: dict, inline_name: Optional[str] = None) -> str:
        """The Python type of a schema; ``inline_name`` is the name
        datamodel-codegen gives an inline object or enum schema."""
        ref = schema.get("$ref")
        if ref:
            return self.model(ref.removeprefix(_REF.format("schemas")))
        if "enum" in schema or schema.get("type") == "object":
            if inline_name is None:
                raise ValueError(f"unsupported inline schema {schema}")
            return self.model(inline_name)
        kind = schema.get("type")
        if kind == "array":
            return f"list[{self.type_expr(schema['items'])}]"
        if kind == "string" and schema.get("format") == "date-time":
            self.uses_datetime = True
            return "datetime"
        if kind in _SCALARS:
            return _SCALARS[kind]
        raise ValueError(f"unsupported schema {schema}")

    def body_type(self, response: dict) -> Optional[str]:
        response = self.resolve(response, "responses")
        media = (response.get("content") or {}).get("application/json")
        return self.type_expr(media["schema"]) if media else None

    def request_body(self, op: dict, prefix: str) -> Optional[dict[str, Any]]:
        if "requestBody" not in op:
            return None
        body = self.resolve(op["requestBody"], "requestBodies")
        content = body.get("content", {})
        if "application/json" in content:
            type_ = self.type_expr(
                content["application/json"]["schema"], f"{prefix}Request"
            )
        elif "application/octet-stream" in content:
            self.uses_raw_body = True
            type_ = "RawBody"
        else:
            raise ValueError(f"unsupported request body {list(content)}")
        return {"type": type_, "required": bool(body.get("required"))}

    def operation(self, method: str, path: str, op: dict, shared: list) -> dict:
        # The prefix datamodel-codegen names an operation's inline schemas with.
        prefix = "".join(pascal(seg.strip("{}")) for seg in path.split("/"))
        prefix += method.capitalize()
        path_params: list[dict] = []
        params: list[dict] = []
        path_names: dict[str, str] = {}
        for param in [*shared, *op.get("parameters", [])]:
            param = self.resolve(param, "parameters")
            wire, location = param["name"], param["in"]
            entry = {
                "name": snake(wire),
                "wire": wire,
                "location": location,
                "required": bool(param.get("required")),
                "type": self.type_expr(
                    param["schema"],
                    f"{prefix}Parameters{location.capitalize()}{pascal(wire)}",
                ),
            }
            if location == "path":
                path_names[wire] = entry["name"]
                path_params.append(entry)
            elif location in ("query", "header"):
                params.append(entry)
            else:
                raise ValueError(f"unsupported parameter location {location}")

        response = None
        errors: set[str] = set()
        for status, resp in op.get("responses", {}).items():
            body = self.body_type(resp)
            if str(status).startswith("2"):
                response = response or body
            elif body is not None:
                errors.add(body)
        if len(errors) > 1:
            raise ValueError(f"{method} {path} has several error types: {errors}")
        error = errors.pop() if errors else None

        name = "_".join(
            [method]
            + [snake(seg.strip("{}")).rstrip("_") for seg in path.split("/") if seg]
        )
        return {
            "name": name,
            "class_name": pascal(name),
            "method": method,
            "url": re.sub(r"{(\w+)}", lambda m: "{" + path_names[m[1]] + "}", path),
            "summary": (op.get("summary") or "").strip().replace('"""', "'''"),
            "response": response,
            "error": error,
            "result": " | ".join(t for t in (response, error) if t) or "None",
            "path_params": path_params,
            # Required parameters first, so they read first in the signature.
            "params": sorted(params, key=lambda p: not p["required"]),
            "body": self.request_body(op, prefix),
        }

    def render(self, template: jinja2.Template) -> str:
        operations = [
            self.operation(method, path, item[method], item.get("parameters", []))
            for path, item in self.spec["paths"].items()
            for method in _METHODS
            if method in item
        ]
        names = [op["name"] for op in operations]
        dupes = {n for n in names if names.count(n) > 1}
        if dupes:
            raise ValueError(f"duplicate operation names: {dupes}")
        return template.render(
            models_module=self.models_module,
            operations=operations,
            imports=sorted(self.imports),
            uses_datetime=self.uses_datetime,
            uses_raw_body=self.uses_raw_body,
        )


def model_names(models_module: str) -> set[str]:
    models_file = Path(*models_module.split(".")).with_suffix(".py")
    names: set[str] = set()
    for node in ast.parse(models_file.read_text()).body:
        if isinstance(node, ast.ClassDef):
            names.add(node.name)
        elif isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            names |= {t.id for t in targets if isinstance(t, ast.Name)}
    return names


def main(spec_path: str, models_module: str, output: str) -> None:
    spec = yaml.safe_load(Path(spec_path).read_text())
    env = jinja2.Environment(
        loader=jinja2.FileSystemLoader(Path(__file__).parent),
        trim_blocks=True,
        lstrip_blocks=True,
        keep_trailing_newline=True,
        undefined=jinja2.StrictUndefined,
    )
    generator = Generator(spec, models_module, model_names(models_module))
    Path(output).write_text(generator.render(env.get_template("endpoints.py.jinja2")))


if __name__ == "__main__":
    main(*sys.argv[1:])
