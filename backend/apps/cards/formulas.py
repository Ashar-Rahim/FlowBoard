"""Formula custom fields: a small, safe arithmetic language (no eval).

    expression := term (("+" | "-") term)*
    term       := factor (("*" | "/") factor)*
    factor     := ("+" | "-") factor | NUMBER | "{" name "}" | "(" expression ")"

`{Name}` refers to a number, currency or rating field of the same board (by name,
case-insensitive), or to `{estimate_hours}` / `{tracked_hours}`. Expressions compile
to a JSON tree that refers to fields by id, so renaming a field doesn't break formulas.

Evaluation uses Decimal. If any referenced value is empty, or a division by zero
happens, the result is empty (None) rather than a misleading number.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal, DivisionByZero, InvalidOperation, localcontext
from typing import Any

from .models import CustomFieldType as T

MAX_LENGTH = 500
MAX_TOKENS = 200
MAX_DEPTH = 32
MAX_DECIMALS = 6
VARIABLES = ("estimate_hours", "tracked_hours")
INPUT_TYPES = (T.NUMBER, T.CURRENCY, T.RATING)
LIMIT = Decimal("1e15")  # |result| above this is treated as empty (runaway numbers)

TOKEN_RE = re.compile(r"\s*(?:(?P<num>\d+(?:\.\d+)?|\.\d+)|(?P<ref>\{[^{}]*\})|(?P<op>[-+*/()]))")


class FormulaError(ValueError):
    """The expression can't be compiled; `str(error)` is shown to the user."""


@dataclass
class Compiled:
    ast: list
    refs: set[str] = field(default_factory=set)  # field ids
    variables: set[str] = field(default_factory=set)

    def options(self, expression: str, decimals: int) -> dict[str, Any]:
        return {
            "expression": expression,
            "decimals": decimals,
            "ast": self.ast,
            "refs": sorted(self.refs),
            "variables": sorted(self.variables),
        }


def _tokens(expression: str) -> list[tuple[str, str, int]]:
    tokens, pos = [], 0
    text = expression.rstrip()
    while pos < len(text):
        m = TOKEN_RE.match(text, pos)
        if not m:
            raise FormulaError(f"Unexpected {text[pos:].strip()[:1]!r} at position {pos + 1}.")
        kind = m.lastgroup or ""
        tokens.append((kind, m.group(kind), m.start(kind)))
        pos = m.end()
        if len(tokens) > MAX_TOKENS:
            raise FormulaError("The formula is too long.")
    return tokens


class _Parser:
    def __init__(self, tokens: list[tuple[str, str, int]], resolve) -> None:
        self.tokens, self.i, self.resolve = tokens, 0, resolve
        self.compiled = Compiled(ast=[])

    def peek(self) -> tuple[str, str, int] | None:
        return self.tokens[self.i] if self.i < len(self.tokens) else None

    def take(self) -> tuple[str, str, int]:
        token = self.peek()
        if token is None:
            raise FormulaError("The formula ends too early.")
        self.i += 1
        return token

    def expression(self, depth: int) -> list:
        node = self.term(depth)
        while (t := self.peek()) and t[1] in "+-" and t[0] == "op":
            self.take()
            node = [t[1], node, self.term(depth)]
        return node

    def term(self, depth: int) -> list:
        node = self.factor(depth)
        while (t := self.peek()) and t[1] in "*/" and t[0] == "op":
            self.take()
            node = [t[1], node, self.factor(depth)]
        return node

    def factor(self, depth: int) -> list:
        if depth > MAX_DEPTH:
            raise FormulaError("The formula is nested too deeply.")
        kind, text, pos = self.take()
        if kind == "num":
            return ["num", text]
        if kind == "ref":
            return self.reference(text[1:-1].strip(), pos)
        if text in "+-":
            inner = self.factor(depth + 1)
            return inner if text == "+" else ["neg", inner]
        if text == "(":
            node = self.expression(depth + 1)
            closing = self.take()
            if closing[1] != ")":
                raise FormulaError(f"Expected ')' at position {closing[2] + 1}.")
            return node
        raise FormulaError(f"Unexpected {text!r} at position {pos + 1}.")

    def reference(self, name: str, pos: int) -> list:
        if name.lower() in VARIABLES:
            self.compiled.variables.add(name.lower())
            return ["var", name.lower()]
        target = self.resolve(name)
        if target is None:
            raise FormulaError(f"No number, currency or rating field named {{{name}}}.")
        self.compiled.refs.add(str(target))
        return ["ref", str(target)]


def compile_formula(expression: Any, fields: Iterable[Any]) -> Compiled:
    """Parse `expression` against a board's fields (objects with pk, name and type)."""
    if not isinstance(expression, str) or not expression.strip():
        raise FormulaError("Enter a formula, e.g. {Hours} * {Rate}.")
    if len(expression) > MAX_LENGTH:
        raise FormulaError(f"Formulas can be at most {MAX_LENGTH} characters.")
    by_name: dict[str, Any] = {}
    for f in fields:
        by_name.setdefault(f.name.strip().lower(), f)

    def resolve(name: str) -> Any:
        f = by_name.get(name.lower())
        return f.pk if f is not None and f.type in INPUT_TYPES else None

    parser = _Parser(_tokens(expression), resolve)
    if not parser.tokens:
        raise FormulaError("Enter a formula, e.g. {Hours} * {Rate}.")
    ast = parser.expression(0)
    if (extra := parser.peek()) is not None:
        raise FormulaError(f"Unexpected {extra[1]!r} at position {extra[2] + 1}.")
    parser.compiled.ast = ast
    return parser.compiled


def evaluate(ast: list, values: Mapping[str, Any], variables: Mapping[str, Any]) -> Decimal | None:
    """Evaluate a compiled tree. Unknown or empty inputs and x/0 give None."""

    def ev(node: list) -> Decimal | None:
        op = node[0]
        if op == "num":
            return Decimal(node[1])
        if op in ("ref", "var"):
            raw = (values if op == "ref" else variables).get(node[1])
            if raw is None or isinstance(raw, bool):
                return None
            try:
                return Decimal(str(raw))
            except InvalidOperation:
                return None
        if op == "neg":
            inner = ev(node[1])
            return None if inner is None else -inner
        a, b = ev(node[1]), ev(node[2])
        if a is None or b is None:
            return None
        if op == "+":
            return a + b
        if op == "-":
            return a - b
        if op == "*":
            return a * b
        if b == 0:
            return None
        return a / b

    with localcontext() as ctx:
        ctx.prec = 34
        ctx.traps[DivisionByZero] = True
        try:
            result = ev(ast)
        except (InvalidOperation, DivisionByZero, IndexError, TypeError):
            return None
    if result is None or not result.is_finite() or abs(result) >= LIMIT:
        return None
    return result


def to_json_number(value: Decimal | None, decimals: int) -> int | float | None:
    """Round to `decimals` places; whole numbers come back as int."""
    if value is None:
        return None
    rounded = value.quantize(Decimal(1).scaleb(-decimals), rounding=ROUND_HALF_UP)
    if rounded == rounded.to_integral_value():
        return int(rounded)
    return float(rounded)


def rename_reference(expression: str, old: str, new: str) -> str:
    """Rewrite `{Old}` (any case/spacing) as `{New}` so the text matches the fields."""
    pattern = re.compile(r"\{\s*" + re.escape(old.strip()) + r"\s*\}", re.IGNORECASE)
    return pattern.sub(lambda _: "{" + new + "}", expression)


def remap(options: dict[str, Any], ids: Mapping[Any, Any]) -> dict[str, Any]:
    """Point a compiled formula at other field ids (used when a board is copied)."""
    ids = {str(k): str(v) for k, v in ids.items()}

    def walk(node: list) -> list:
        if node[0] == "ref":
            return ["ref", ids.get(node[1], node[1])]
        if node[0] in ("num", "var"):
            return node
        return [node[0], *(walk(child) for child in node[1:])]

    out = dict(options)
    if isinstance(out.get("ast"), list):
        out["ast"] = walk(out["ast"])
    out["refs"] = sorted(ids.get(r, r) for r in out.get("refs", []))
    return out
