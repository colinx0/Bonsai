// Runs one Python program inside Pyodide (Python compiled to WebAssembly).
// The parent starts this file with Node's permission model on and an empty
// environment, so even a WebAssembly escape cannot write files or start programs.
import { constants as fsConstants } from "node:fs";

// Emscripten asks process.binding for file flag numbers, which the permission
// model blocks. Hand it just those numbers and nothing else.
process.binding = (name) => {
  if (name === "constants") return { fs: fsConstants };
  throw new Error("blocked");
};
const { loadPyodide } = await import("pyodide");

const CHECK = String.raw`
import ast

ALLOWED_IMPORTS = {
    "collections", "heapq", "math", "itertools", "functools", "bisect", "random",
    "string", "typing", "dataclasses", "re", "copy", "operator", "enum", "abc",
    "fractions", "decimal", "statistics", "time", "queue", "textwrap", "json",
}
BANNED_NAMES = {
    "eval", "exec", "compile", "open", "input", "globals", "locals", "vars", "getattr",
    "setattr", "delattr", "breakpoint", "help", "memoryview", "__import__",
    "__builtins__", "__loader__", "__spec__",
}
SAFE_DUNDERS = {
    "__init__", "__repr__", "__str__", "__len__", "__iter__", "__next__", "__getitem__",
    "__setitem__", "__delitem__", "__contains__", "__eq__", "__ne__", "__lt__", "__le__",
    "__gt__", "__ge__", "__hash__", "__add__", "__sub__", "__mul__", "__call__", "__bool__",
    "__enter__", "__exit__", "__post_init__", "__slots__", "__name__",
}
# Modules reachable as attributes of allowed modules (random._os and similar).
BANNED_ATTRS = {"sys", "os", "builtins", "modules", "f_globals", "f_builtins", "gi_frame", "tb_frame", "f_back", "cr_frame"}

def is_dunder(name):
    return name.startswith("__")

def check(source):
    tree = ast.parse(source, "<lesson>")
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for a in node.names:
                if a.name.split(".")[0] not in ALLOWED_IMPORTS:
                    raise ValueError(f"import of {a.name} is not allowed")
        elif isinstance(node, ast.ImportFrom):
            if node.level or (node.module or "").split(".")[0] not in ALLOWED_IMPORTS:
                raise ValueError(f"import from {node.module} is not allowed")
            for a in node.names:
                if a.name.startswith("_") or a.name in BANNED_ATTRS:
                    raise ValueError(f"import of {a.name} is not allowed")
        elif isinstance(node, ast.Name):
            if node.id in BANNED_NAMES or (is_dunder(node.id) and node.id not in SAFE_DUNDERS):
                raise ValueError(f"use of {node.id} is not allowed")
        elif isinstance(node, ast.Attribute):
            a = node.attr
            if a in BANNED_ATTRS or a == "_os" or a == "_sys" or (is_dunder(a) and a not in SAFE_DUNDERS):
                raise ValueError(f"access to .{a} is not allowed")
    return tree
`;

const TRACE = String.raw`
import sys, io, json, random

def _short(value, limit=80):
    try:
        text = repr(value)
    except Exception:
        text = "<" + type(value).__name__ + ">"
    if " object at 0x" in text:
        text = "<" + type(value).__name__ + ">"
    return text if len(text) <= limit else text[: limit - 3] + "..."

class _Stop(BaseException):
    pass

def run(source, max_steps, want_trace):
    random.seed(7)
    try:
        tree = check(source)
    except SyntaxError as e:
        return {"ok": False, "stdout": "", "steps": [], "error": f"SyntaxError on line {e.lineno}: {e.msg}"}
    except ValueError as e:
        return {"ok": False, "stdout": "", "steps": [], "error": str(e)}
    code = compile(tree, "<lesson>", "exec")
    steps, events = [], [0]
    out = io.StringIO()

    def snapshot(frame):
        found = {}
        for key, value in list(frame.f_locals.items()):
            if key.startswith("_") or callable(value) or type(value).__name__ == "module":
                continue
            found[key] = _short(value)
            if len(found) >= 10:
                break
        return found

    def tracer(frame, event, arg):
        if frame.f_code.co_filename != "<lesson>":
            return None
        events[0] += 1
        if events[0] > 200000:
            raise _Stop()
        if want_trace and event == "line" and len(steps) < max_steps:
            name = frame.f_code.co_name
            depth, up = 0, frame.f_back
            while up and up.f_code.co_filename == "<lesson>":
                depth, up = depth + 1, up.f_back
            steps.append({
                "line": frame.f_lineno,
                "depth": depth,
                "fn": "" if name == "<module>" else name,
                "vars": snapshot(frame),
                "out": out.getvalue()[-400:],
            })
        return tracer

    old, sys.stdout = sys.stdout, out
    error = None
    try:
        sys.settrace(tracer)
        exec(code, {"__name__": "__main__"})
    except _Stop:
        error = "The program ran for too long."
    except BaseException as e:
        line = None
        tb = e.__traceback__
        while tb:
            if tb.tb_frame.f_code.co_filename == "<lesson>":
                line = tb.tb_lineno
            tb = tb.tb_next
        error = f"{type(e).__name__}: {str(e)[:300]}" + (f" (line {line})" if line else "")
    finally:
        sys.settrace(None)
        sys.stdout = old
    return {"ok": error is None, "stdout": out.getvalue()[:4000], "steps": steps, "error": error}
`;

let raw = "";
for await (const chunk of process.stdin) raw += chunk;
const { programs, maxSteps } = JSON.parse(raw);
const write = process.stdout.write.bind(process.stdout);

// jsglobals is an empty object: Python's "js" module sees nothing of Node.
const py = await loadPyodide({ jsglobals: Object.create(null), stdout: () => {}, stderr: () => {} });
delete globalThis.fetch;
delete globalThis.WebSocket;
const ns = py.toPy({});
py.runPython(CHECK + TRACE, { globals: ns });
const results = programs.map((p) => {
  ns.set("_src", p.code);
  ns.set("_trace", Boolean(p.trace));
  ns.set("_max", maxSteps);
  return JSON.parse(py.runPython("json.dumps(run(_src, _max, _trace))", { globals: ns }));
});
write("\n@@RESULT@@" + JSON.stringify(results), () => process.exit(0));
