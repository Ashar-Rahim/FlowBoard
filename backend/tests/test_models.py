from datetime import timedelta

import pytest
from django.core.exceptions import ValidationError
from django.core.files.base import ContentFile
from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.accounts.factories import UserFactory
from apps.activity.factories import ActivityFactory
from apps.boards.factories import (
    BoardCollectionFactory,
    BoardFactory,
    BoardMemberFactory,
    BoardStarFactory,
    LabelFactory,
)
from apps.boards.models import Board, BoardMember, BoardRole
from apps.cards import factories as cf
from apps.cards.models import Card, List
from apps.notifications.factories import NotificationFactory
from apps.workspaces.factories import (
    InvitationFactory,
    WorkspaceFactory,
    WorkspaceMembershipFactory,
)
from apps.workspaces.models import WorkspaceMembership, WorkspaceRole

pytestmark = pytest.mark.django_db

ALL_FACTORIES = [
    UserFactory,
    WorkspaceFactory,
    WorkspaceMembershipFactory,
    InvitationFactory,
    BoardCollectionFactory,
    BoardFactory,
    BoardMemberFactory,
    BoardStarFactory,
    LabelFactory,
    cf.ListFactory,
    cf.CardFactory,
    cf.CardMemberFactory,
    cf.CardLabelFactory,
    cf.CardWatchFactory,
    cf.ChecklistFactory,
    cf.ChecklistItemFactory,
    cf.CommentFactory,
    cf.ReactionFactory,
    cf.AttachmentFactory,
    cf.CustomFieldDefFactory,
    cf.CustomFieldValueFactory,
    cf.CardDependencyFactory,
    cf.TimeEntryFactory,
    cf.SavedSearchFactory,
    cf.CardMirrorFactory,
    ActivityFactory,
    NotificationFactory,
]


@pytest.mark.parametrize("factory_cls", ALL_FACTORIES, ids=lambda f: f.__name__)
def test_factory_creates_valid_row(factory_cls):
    obj = factory_cls()
    obj.full_clean()
    assert obj.pk is not None


def test_uuid_primary_keys():
    card = cf.CardFactory()
    assert len(str(card.pk)) == 36
    assert len(str(card.board.workspace.owner.pk)) == 36


def test_owner_and_creator_get_admin_roles():
    board = BoardFactory()
    owner = board.workspace.owner
    assert WorkspaceMembership.objects.get(workspace=board.workspace, user=owner).role == (
        WorkspaceRole.ADMIN
    )
    assert BoardMember.objects.get(board=board, user=board.created_by).role == BoardRole.ADMIN


def test_card_board_is_denormalized_from_list():
    card = cf.CardFactory()
    assert card.board_id == card.list.board_id


def test_user_timezone_validation():
    user = UserFactory(timezone="Mars/Olympus")
    with pytest.raises(ValidationError):
        user.full_clean()


def test_user_email_is_login_and_lowercased():
    from django.contrib.auth import get_user_model

    user = get_user_model().objects.create_user(email="Mixed@Example.COM", password="x")
    assert user.email == "mixed@example.com"
    assert user.get_full_name() == "mixed@example.com"


# ---------------------------------------------------------------- positions / collation


def test_positions_order_bytewise_in_postgres():
    """Default locale collation would sort 'a' before 'B'; the C collation must not."""
    board = BoardFactory()
    keys = ["V", "a", "B", "0z", "Vz", "b", "Z"]
    for k in keys:
        cf.ListFactory(board=board, position=k, title=k)
    assert list(board.lists.values_list("position", flat=True)) == sorted(keys)


def test_factory_positions_append_in_order():
    lst = cf.ListFactory()
    cards = [cf.CardFactory(list=lst) for _ in range(5)]
    assert list(lst.cards.all()) == cards


# ----------------------------------------------------------------------- soft delete


def test_soft_delete_managers():
    card = cf.CardFactory()
    Card.objects.filter(pk=card.pk).update(deleted_at=timezone.now())
    assert not Card.objects.filter(pk=card.pk).exists()
    assert Card.all_objects.filter(pk=card.pk).exists()
    assert Card.all_objects.deleted().count() == 1
    assert card.list.cards.count() == 0  # reverse managers hide deleted rows


def test_forward_relation_reaches_soft_deleted_parent():
    card = cf.CardFactory()
    List.objects.filter(pk=card.list_id).update(deleted_at=timezone.now())
    Board.objects.filter(pk=card.board_id).update(deleted_at=timezone.now())
    card = Card.objects.get(pk=card.pk)
    assert card.list.is_deleted
    assert card.board.is_deleted


# ----------------------------------------------------------------------- constraints


def _violates(fn):
    with pytest.raises(IntegrityError), transaction.atomic():
        fn()


def test_unique_memberships():
    m = WorkspaceMembershipFactory()
    _violates(lambda: WorkspaceMembershipFactory(workspace=m.workspace, user=m.user))
    bm = BoardMemberFactory()
    _violates(lambda: BoardMemberFactory(board=bm.board, user=bm.user))


def test_attachment_requires_exactly_one_of_file_or_url():
    card = cf.CardFactory()
    _violates(lambda: cf.AttachmentFactory(card=card, url=""))
    _violates(
        lambda: cf.AttachmentFactory(
            card=card, url="https://x.test", file=ContentFile(b"x", name="a.txt")
        )
    )
    uploaded = cf.AttachmentFactory(card=card, url="", file=ContentFile(b"x", name="a.txt"))
    assert uploaded.file.name.startswith("attachments/")
    assert not uploaded.is_link


def test_card_cannot_depend_on_itself():
    card = cf.CardFactory()
    _violates(lambda: cf.CardDependencyFactory(blocking_card=card, blocked_card=card))


def test_card_start_must_not_be_after_due():
    now = timezone.now()
    _violates(lambda: cf.CardFactory(start_date=now, due_date=now - timedelta(days=1)))


def test_card_lat_lng_together():
    _violates(lambda: cf.CardFactory(lat=1))


def test_one_running_timer_per_user():
    user = UserFactory()
    now = timezone.now()
    running = cf.TimeEntryFactory(user=user, started_at=now, ended_at=None, minutes=None)
    assert running.is_running
    cf.TimeEntryFactory(user=user)  # completed entries are fine
    _violates(lambda: cf.TimeEntryFactory(user=user, started_at=now, ended_at=None, minutes=None))


def test_time_entry_end_after_start():
    now = timezone.now()
    _violates(lambda: cf.TimeEntryFactory(started_at=now, ended_at=now - timedelta(minutes=1)))


def test_one_open_invitation_per_email():
    inv = InvitationFactory()
    assert inv.is_pending and len(inv.token) >= 40
    _violates(lambda: InvitationFactory(workspace=inv.workspace, email=inv.email))
    inv.accepted_at = timezone.now()
    inv.save()
    InvitationFactory(workspace=inv.workspace, email=inv.email)  # allowed after acceptance


def test_custom_field_value_unique_per_card_and_field():
    v = cf.CustomFieldValueFactory()
    _violates(lambda: cf.CustomFieldValueFactory(card=v.card, field=v.field))
