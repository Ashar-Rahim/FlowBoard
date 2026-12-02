"""Cast: a workspace owned by `owner` (admin) with a board on which
`member` is a board member and `observer` a board observer (both are
workspace members), plus `outsider` who belongs to nothing."""

import pytest
from rest_framework.test import APIClient

from apps.accounts.factories import UserFactory
from apps.boards.factories import BoardFactory, BoardMemberFactory, LabelFactory
from apps.boards.models import BoardRole
from apps.cards.factories import CardFactory, ListFactory
from apps.workspaces.factories import WorkspaceFactory, WorkspaceMembershipFactory
from apps.workspaces.models import WorkspaceRole


def client_for(user) -> APIClient:
    client = APIClient()
    client.force_authenticate(user)
    return client


@pytest.fixture
def owner(db):
    return UserFactory(email="owner@example.com")


@pytest.fixture
def workspace(owner):
    return WorkspaceFactory(owner=owner, name="Acme", slug="acme")


@pytest.fixture
def member(workspace):
    user = UserFactory(email="member@example.com")
    WorkspaceMembershipFactory(workspace=workspace, user=user, role=WorkspaceRole.MEMBER)
    return user


@pytest.fixture
def observer(workspace):
    user = UserFactory(email="observer@example.com")
    WorkspaceMembershipFactory(workspace=workspace, user=user, role=WorkspaceRole.MEMBER)
    return user


@pytest.fixture
def outsider(db):
    return UserFactory(email="outsider@example.com")


@pytest.fixture
def board(workspace, owner, member, observer):
    board = BoardFactory(workspace=workspace, created_by=owner, title="Roadmap")
    BoardMemberFactory(board=board, user=member, role=BoardRole.MEMBER)
    BoardMemberFactory(board=board, user=observer, role=BoardRole.OBSERVER)
    return board


@pytest.fixture
def label(board):
    return LabelFactory(board=board, name="Bug", color="red")


@pytest.fixture
def todo(board):
    return ListFactory(board=board, title="To Do")


@pytest.fixture
def done(board):
    return ListFactory(board=board, title="Done")


@pytest.fixture
def card(todo):
    return CardFactory(list=todo, title="Write the spec", description="Initial draft")


@pytest.fixture
def as_owner(owner):
    return client_for(owner)


@pytest.fixture
def as_member(member):
    return client_for(member)


@pytest.fixture
def as_observer(observer):
    return client_for(observer)


@pytest.fixture
def as_outsider(outsider):
    return client_for(outsider)
