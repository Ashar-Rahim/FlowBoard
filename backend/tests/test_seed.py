import pytest
from django.core.management import call_command

from apps.activity.models import Activity
from apps.boards.models import Board
from apps.cards.models import Card, List

pytestmark = pytest.mark.django_db


def test_seed_creates_board_with_5_lists_and_30_cards():
    call_command("seed")
    board = Board.objects.get(workspace__slug="acme")
    assert board.lists.count() == 5
    assert board.cards.count() == 30
    assert Activity.objects.filter(board=board, verb="card.created").count() == 30

    # Every list's cards are strictly ordered by position.
    for lst in board.lists.all():
        keys = list(lst.cards.values_list("position", flat=True))
        assert keys == sorted(keys) and len(set(keys)) == len(keys)
    assert list(board.lists.values_list("title", flat=True)) == [
        "Backlog",
        "To Do",
        "In Progress",
        "Review",
        "Done",
    ]


def test_seed_is_idempotent_and_reset_recreates():
    call_command("seed")
    first = Board.objects.get(workspace__slug="acme").pk
    call_command("seed")
    assert Board.objects.count() == 1 and List.objects.count() == 5

    call_command("seed", reset=True)
    assert Board.objects.get(workspace__slug="acme").pk != first
    assert Card.objects.count() == 30
