"""Factories for the cards app.

Positions are appended after the current last sibling, so factory-built
lists/cards/checklists come out in creation order.
"""

from __future__ import annotations

from datetime import timedelta

import factory
from django.db.models import Max
from django.utils import timezone

from apps.accounts.factories import UserFactory
from apps.boards.factories import BoardFactory, LabelFactory
from apps.workspaces.factories import WorkspaceFactory
from utils import positions

from .models import (
    Attachment,
    Card,
    CardDependency,
    CardLabel,
    CardMember,
    CardMirror,
    CardWatch,
    Checklist,
    ChecklistItem,
    Comment,
    CustomFieldDef,
    CustomFieldType,
    CustomFieldValue,
    List,
    Priority,
    Reaction,
    SavedSearch,
    TimeEntry,
)


def _append_position(manager, **filters) -> str:
    last = manager.filter(**filters).aggregate(m=Max("position"))["m"]
    return positions.after(last)


class ListFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = List

    board = factory.SubFactory(BoardFactory)
    title = factory.Iterator(["To Do", "Doing", "Review", "Done"])
    position = factory.LazyAttribute(lambda o: _append_position(List.all_objects, board=o.board))


class CardFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Card

    list = factory.SubFactory(ListFactory)
    board = factory.SelfAttribute("list.board")
    title = factory.Faker("sentence", nb_words=5)
    description = factory.Faker("paragraph")
    position = factory.LazyAttribute(lambda o: _append_position(Card.all_objects, list=o.list))
    priority = Priority.NONE
    created_by = factory.SelfAttribute("board.created_by")


class CardMemberFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = CardMember

    card = factory.SubFactory(CardFactory)
    user = factory.SubFactory(UserFactory)


class CardLabelFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = CardLabel

    card = factory.SubFactory(CardFactory)
    label = factory.SubFactory(LabelFactory, board=factory.SelfAttribute("..card.board"))


class CardWatchFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = CardWatch

    card = factory.SubFactory(CardFactory)
    user = factory.SubFactory(UserFactory)


class ChecklistFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Checklist

    card = factory.SubFactory(CardFactory)
    title = "Checklist"
    position = factory.LazyAttribute(lambda o: _append_position(Checklist.objects, card=o.card))


class ChecklistItemFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = ChecklistItem

    checklist = factory.SubFactory(ChecklistFactory)
    text = factory.Faker("sentence", nb_words=4)
    position = factory.LazyAttribute(
        lambda o: _append_position(ChecklistItem.objects, checklist=o.checklist)
    )


class CommentFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Comment

    card = factory.SubFactory(CardFactory)
    author = factory.SubFactory(UserFactory)
    body = factory.Faker("paragraph")


class ReactionFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Reaction

    comment = factory.SubFactory(CommentFactory)
    user = factory.SubFactory(UserFactory)
    emoji = "👍"


class AttachmentFactory(factory.django.DjangoModelFactory):
    """Link attachment by default; pass `file=...` (and `url=""`) for an upload."""

    class Meta:
        model = Attachment

    card = factory.SubFactory(CardFactory)
    url = factory.Faker("url")
    name = factory.Faker("file_name")
    uploaded_by = factory.SubFactory(UserFactory)


class CustomFieldDefFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = CustomFieldDef

    board = factory.SubFactory(BoardFactory)
    name = factory.Sequence(lambda n: f"Field {n}")
    type = CustomFieldType.TEXT
    position = factory.LazyAttribute(
        lambda o: _append_position(CustomFieldDef.objects, board=o.board)
    )


class CustomFieldValueFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = CustomFieldValue

    card = factory.SubFactory(CardFactory)
    field = factory.SubFactory(CustomFieldDefFactory, board=factory.SelfAttribute("..card.board"))
    value = "hello"


class CardDependencyFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = CardDependency

    blocking_card = factory.SubFactory(CardFactory)
    blocked_card = factory.SubFactory(
        CardFactory, list=factory.SelfAttribute("..blocking_card.list")
    )


class TimeEntryFactory(factory.django.DjangoModelFactory):
    """Completed manual entry by default (not a running timer)."""

    class Meta:
        model = TimeEntry

    card = factory.SubFactory(CardFactory)
    user = factory.SubFactory(UserFactory)
    started_at = factory.LazyFunction(lambda: timezone.now() - timedelta(hours=1))
    ended_at = factory.LazyFunction(timezone.now)
    minutes = 60


class SavedSearchFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = SavedSearch

    user = factory.SubFactory(UserFactory)
    workspace = factory.SubFactory(WorkspaceFactory)
    name = factory.Sequence(lambda n: f"Search {n}")
    query = factory.LazyFunction(lambda: {"due": "overdue"})


class CardMirrorFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = CardMirror

    card = factory.SubFactory(CardFactory)
    list = factory.SubFactory(ListFactory)
    board = factory.SelfAttribute("list.board")
    position = factory.LazyAttribute(lambda o: _append_position(CardMirror.objects, list=o.list))
