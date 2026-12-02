"""Fractional ordering keys (LexoRank-style).

A key is a non-empty base-62 string read as a fraction in [0, 1): "V" ≈ 0.5,
"0V" ≈ 0.008. Keys compare with plain byte-wise string comparison (the DB
column uses the "C" collation), so moving an item only rewrites that item's
key; siblings never change.

Invariant: keys never end in "0" (the zero digit). Otherwise "a" and "a0"
would be adjacent with nothing in between.

    between(None, None)  -> first key in an empty list
    between(a, None)     -> after a (append)
    between(None, b)     -> before b (prepend)
    between(a, b)        -> strictly between a and b

Appending/prepending grows keys by one character per ~61 operations. Repeated
inserts into the *same gap* grow by about one character per ~6 inserts; a
rebalance (n_between over the whole list) resets lengths when they get long.
"""

from __future__ import annotations

DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
BASE = len(DIGITS)
ZERO = DIGITS[0]
_INDEX = {c: i for i, c in enumerate(DIGITS)}


class InvalidPositionError(ValueError):
    """Raised for malformed keys or a >= b."""


def validate(key: str) -> None:
    """Raise InvalidPositionError unless `key` is a well-formed position key."""
    if not key:
        raise InvalidPositionError("Position key must be non-empty.")
    if any(c not in _INDEX for c in key):
        raise InvalidPositionError(f"Invalid character in position key {key!r}.")
    if key.endswith(ZERO):
        raise InvalidPositionError(f"Position key {key!r} must not end with {ZERO!r}.")


def is_valid(key: str) -> bool:
    try:
        validate(key)
    except InvalidPositionError:
        return False
    return True


def _midpoint(a: str, b: str | None) -> str:
    """Key strictly between a and b, where "" means 0 and None means 1."""
    if b is not None:
        # Copy the shared prefix (treating missing digits of `a` as zero).
        n = 0
        while n < len(b) and (a[n] if n < len(a) else ZERO) == b[n]:
            n += 1
        if n > 0:
            return b[:n] + _midpoint(a[n:], b[n:])

    da = _INDEX[a[0]] if a else 0
    db = _INDEX[b[0]] if b is not None else BASE
    if db - da > 1:
        return DIGITS[(da + db + 1) // 2]
    # Adjacent first digits.
    if b is not None and len(b) > 1:
        return b[0]
    return DIGITS[da] + _midpoint(a[1:], None)


def _increment(a: str) -> str:
    """Short key > a: bump the first non-max digit and truncate ("V3k" -> "W")."""
    for i, c in enumerate(a):
        if c != DIGITS[-1]:
            return a[:i] + DIGITS[_INDEX[c] + 1]
    return a + DIGITS[1]  # all max digits: "zz" -> "zz1"


def _decrement(b: str) -> str:
    """Short key < b: lower the first non-zero digit ("W3k" -> "V", "1" -> "0z")."""
    for i, c in enumerate(b):
        d = _INDEX[c]
        if d > 1:
            return b[:i] + DIGITS[d - 1]
        if d == 1:
            # b[:i] + "0" would end in zero; "0z" is the largest valid key below "1".
            return b[:i] + ZERO + DIGITS[-1]
    raise InvalidPositionError(f"No key below {b!r}.")  # unreachable for valid keys


def between(a: str | None, b: str | None) -> str:
    """Return a key strictly between `a` and `b` (None = open end).

    Open-ended calls (append/prepend, the common case) step by one digit, so
    keys grow by one character only every ~61 consecutive appends.
    Raises InvalidPositionError if a key is malformed or `a >= b`.
    """
    if a is not None:
        validate(a)
    if b is not None:
        validate(b)
    if a is None and b is None:
        return DIGITS[BASE // 2]
    if b is None:
        return _increment(a)  # type: ignore[arg-type]
    if a is None:
        return _decrement(b)
    if a >= b:
        raise InvalidPositionError(f"Expected a < b, got {a!r} >= {b!r}.")
    return _midpoint(a, b)


def after(a: str | None) -> str:
    """Key after `a` (or a first key if None)."""
    return between(a, None)


def before(b: str | None) -> str:
    """Key before `b` (or a first key if None)."""
    return between(None, b)


def n_between(a: str | None, b: str | None, n: int) -> list[str]:
    """Return `n` sorted keys evenly spread strictly between a and b.

    Keys stay short (≈ log62(n) chars); use for bulk inserts and rebalancing.
    """
    if n <= 0:
        return []
    if n == 1:
        return [between(a, b)]
    mid = between(a, b)
    left = n // 2
    return [*n_between(a, mid, left), mid, *n_between(mid, b, n - left - 1)]
