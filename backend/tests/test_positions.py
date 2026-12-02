import random

import pytest

from utils.positions import (
    DIGITS,
    InvalidPositionError,
    after,
    before,
    between,
    is_valid,
    n_between,
)


def assert_between(a, b, key):
    assert is_valid(key), key
    if a is not None:
        assert a < key, (a, key)
    if b is not None:
        assert key < b, (key, b)


def test_alphabet_is_ascii_sorted():
    assert list(DIGITS) == sorted(DIGITS)


@pytest.mark.parametrize(
    ("a", "b"),
    [
        (None, None),
        ("V", None),
        (None, "V"),
        ("1", "2"),  # adjacent single digits
        ("1", "11"),
        ("a", "b"),
        ("az", "b"),
        ("zz", None),
        (None, "01"),
        ("0001", "0002"),
        ("V", "V1"),
        ("Vzzzz", "W"),
        (None, "1"),
    ],
)
def test_between_edge_cases(a, b):
    assert_between(a, b, between(a, b))


def test_first_key_is_middle():
    assert between(None, None) == "V"


def test_after_and_before():
    k = between(None, None)
    assert after(k) > k
    assert before(k) < k


@pytest.mark.parametrize(
    ("a", "b"),
    [("b", "a"), ("a", "a"), ("", None), ("a0", None), (None, "a-b"), ("é", None)],
)
def test_invalid_input_raises(a, b):
    with pytest.raises(InvalidPositionError):
        between(a, b)


def test_random_inserts_stay_sorted_and_unique():
    rng = random.Random(1234)
    keys: list[str] = []
    for _ in range(2000):
        i = rng.randint(0, len(keys))
        a = keys[i - 1] if i > 0 else None
        b = keys[i] if i < len(keys) else None
        k = between(a, b)
        assert_between(a, b, k)
        keys.insert(i, k)
    assert keys == sorted(keys)
    assert len(set(keys)) == len(keys)


def test_repeated_insert_at_front_and_back_grows_slowly():
    lo = hi = between(None, None)
    for _ in range(500):
        lo = before(lo)
        hi = after(hi)
    # Appending/prepending stays short: grows ~1 char per 61 operations.
    assert len(hi) <= 10
    assert len(lo) <= 10


def test_increment_and_decrement_truncate():
    assert after("V3k") == "W"
    assert after("zz") == "zz1"
    assert before("W3k") == "V"
    assert before("1") == "0z"
    assert before("01") == "00z"


def test_repeated_insert_in_same_gap():
    a, b = "a", "b"
    for _ in range(200):
        k = between(a, b)
        assert_between(a, b, k)
        b = k
    assert len(b) < 60


@pytest.mark.parametrize("n", [0, 1, 2, 5, 30, 1000])
def test_n_between_sorted_short_and_bounded(n):
    keys = n_between("A", "z", n)
    assert len(keys) == n
    assert keys == sorted(keys)
    assert len(set(keys)) == n
    for k in keys:
        assert_between("A", "z", k)
    if n:
        assert max(map(len, keys)) <= 3


def test_n_between_open_ends():
    keys = n_between(None, None, 5)
    assert keys == sorted(keys)
    assert all(is_valid(k) for k in keys)
