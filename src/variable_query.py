"""Runs in a private globals dictionary, with namespace and payload supplied by the worker."""
import base64
import datetime
import hashlib
import itertools
import json
import math
import re
import sys

pd = sys.modules.get("pandas")
np = sys.modules.get("numpy")
request = json.loads(base64.b64decode(payload))
container_types = (list, tuple, dict)
ipython = sys.modules.get("IPython")
shell_hidden = getattr(ipython.get_ipython(), "user_ns_hidden", {}) if ipython is not None else {}
shell_names = {"_", "__", "___", "_i", "_ii", "_iii", "_exit_code", "__builtins__", "__builtin__",
               "__doc__", "__name__", "__loader__", "__package__", "__spec__", "__file__", "__session__"}


def kind(value):
    cls = type(value)
    if pd is not None:
        if cls is pd.DataFrame:
            return "frame"
        if cls is pd.Series:
            return "series"
    if np is not None and cls is np.ndarray:
        return "array"
    if cls is dict:
        return "dict"
    if cls in (list, tuple):
        return "sequence"
    return ""


def short(text, size=64):
    return text if len(text) <= size else text[:size - 1] + "…"


def display(value, depth=0):
    # Calling user-defined __repr__ while scrolling can mutate a notebook or block its kernel.
    cls = type(value)
    if cls is str:
        return short(value)
    if cls is int and value.bit_length() > 512:
        return f"<{value.bit_length()}-bit integer>"
    if value is None or cls in (int, float, bool, complex, datetime.date, datetime.timedelta):
        return short(str(value))
    if cls is bytes:
        return short(repr(value[:64]) + ("…" if len(value) > 64 else ""))
    if np is not None and isinstance(value, np.generic) and cls.__module__ == "numpy":
        if value.dtype.kind in "mM":
            return short(str(value))
        item = value.item()
        if type(item) is not cls:
            return display(item, depth)
    if pd is not None and (cls is pd.Timestamp or cls is pd.Timedelta or value is pd.NA or value is pd.NaT):
        return short(str(value))
    if cls in container_types:
        if depth:
            return f"{cls.__name__}({len(value)})"
        if cls is dict:
            values = [display(k, 1) + ": " + display(v, 1) for k, v in itertools.islice(value.items(), 3)]
            left, right = "{", "}"
        else:
            values = [display(v, 1) for v in value[:3]]
            left, right = ("[", "]") if cls is list else ("(", ")")
        if len(value) > 3:
            values.append("…")
        return short(left + ", ".join(values) + right)
    return "<" + short(cls.__name__) + ">"


def name_ref(name):
    return hashlib.sha256(name.encode("utf-8", "surrogatepass")).hexdigest()


def describe(name, value):
    k = kind(value)
    if k in ("frame", "series", "array"):
        dims = value.shape
        shape = " × ".join(map(str, dims)) if dims else "()"
        preview = f"{dims[0]} rows" if dims else display(value[()])
        if k == "frame":
            preview = ", ".join(display(v) for v in value.columns[:4]) + (", …" if dims[1] > 4 else "")
        elif k in ("series", "array") and dims:
            preview = str(value.dtype)
    else:
        shape = str(len(value)) if k else ""
        preview = display(value)
    info = dict(name=short(name, 128), type=short(type(value).__name__), shape=short(shape),
                preview=short(preview), tabular=bool(k))
    if len(name) > 128:
        info["nameRef"] = name_ref(name)
    return info


def page_start(total, offset, limit):
    return min(offset // limit, max(0, total - 1) // limit) * limit


def variables():
    page_size = 30
    names = []
    for name, value in namespace.copy().items():
        if type(name) is not str or name in shell_names or re.fullmatch(r"_i?\d+", name):
            continue
        if name in shell_hidden and value is shell_hidden[name]:
            continue
        if request["tabularOnly"] and not kind(value):
            continue
        names.append(name)
    names.sort(key=lambda name: (name.casefold(), name))
    offset = page_start(len(names), request["offset"], page_size)
    items = [describe(name, namespace[name]) for name in names[offset:offset + page_size]]
    return dict(variables=items, total=len(names), offset=offset, pageSize=page_size)


def table():
    name = request["name"]
    if request.get("nameRef"):
        name = next((key for key in namespace.copy() if type(key) is str and len(key) > 128
                     and name_ref(key) == request["nameRef"]), None)
    if name is None or name not in namespace:
        return {"error": "The variable is no longer in this kernel."}
    value = namespace[name]
    k = kind(value)
    if not k:
        return {"error": "This variable has no tabular data."}
    page_size, column_page_size = 16, 8
    total = 1 if k == "array" and value.ndim == 0 else len(value)
    offset = page_start(total, request["offset"], page_size)
    indices = range(offset, min(offset + page_size, total))
    labels = [str(i) for i in indices]
    label_title = "#"

    if k in ("frame", "series"):
        label_title = display(value.index.name) if value.index.name is not None else "Index"
        labels = [display(value.index[i]) for i in indices]
    if k == "frame":
        width = len(value.columns)
        header = lambda j: display(value.columns[j])
        cell = lambda i, j: value.iat[i, j]
    elif k == "series":
        width = 1
        header = lambda j: display(value.name) if value.name is not None else "Value"
        cell = lambda i, j: value.iat[i]
    elif k == "array":
        tail = value.shape[1:]
        width = math.prod(tail)
        def coords(j):
            return tuple(int(v) for v in np.unravel_index(j, tail)) if tail else ()
        def header(j):
            return ", ".join(map(str, coords(j))) if tail else "Value"
        def cell(i, j):
            return value[(i,) + coords(j)] if value.ndim else value[()]
    elif k == "dict":
        page = list(itertools.islice(value.items(), offset, offset + page_size))
        width = 2
        header = lambda j: ("Key", "Value")[j]
        cell = lambda i, j: page[i - offset][j]
    else:
        page = value[offset:offset + page_size]
        # Ragged rows and records can have different fields on each page.
        if page and all(type(row) in (list, tuple) for row in page):
            width = max(map(len, page))
            header = lambda j: str(j)
            cell = lambda i, j: value[i][j] if j < len(value[i]) else ""
        elif page and all(type(row) is dict for row in page) and all(type(key) is str for row in page for key in row):
            fields = list(dict.fromkeys(key for row in page for key in row))
            width = len(fields)
            header = lambda j: short(fields[j])
            cell = lambda i, j: value[i].get(fields[j], "")
        else:
            width = 1
            header = lambda j: "Value"
            cell = lambda i, j: value[i]
    column_offset = page_start(width, request["columnOffset"], column_page_size)
    columns = range(column_offset, min(width, column_offset + column_page_size))
    return dict(columns=[header(j) for j in columns], rows=[[display(cell(i, j)) for j in columns] for i in indices],
                indexLabel=label_title, rowLabels=labels, totalRows=total, totalColumns=width, offset=offset,
                columnOffset=column_offset, pageSize=page_size, columnPageSize=column_page_size)


answer = variables() if request["op"] == "variables" else table()
result = base64.b64encode(json.dumps(answer, separators=(",", ":")).encode("ascii")).decode("ascii")
