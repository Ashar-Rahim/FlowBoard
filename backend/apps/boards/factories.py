import factory

from apps.accounts.factories import UserFactory
from apps.workspaces.factories import WorkspaceFactory

from .models import (
    Board,
    BoardCollection,
    BoardMember,
    BoardRole,
    BoardStar,
    BoardVisibility,
    Label,
    LabelColor,
)


class BoardCollectionFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = BoardCollection

    workspace = factory.SubFactory(WorkspaceFactory)
    name = factory.Sequence(lambda n: f"Collection {n}")


class BoardFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Board
        skip_postgeneration_save = True

    workspace = factory.SubFactory(WorkspaceFactory)
    title = factory.Faker("catch_phrase")
    description = factory.Faker("sentence")
    visibility = BoardVisibility.WORKSPACE
    created_by = factory.SelfAttribute("workspace.owner")

    @factory.post_generation
    def creator_membership(self, create, extracted, **kwargs):
        """The creator is always a board admin."""
        if create and self.created_by_id:
            BoardMember.objects.get_or_create(
                board=self, user_id=self.created_by_id, defaults={"role": BoardRole.ADMIN}
            )


class BoardMemberFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = BoardMember

    board = factory.SubFactory(BoardFactory)
    user = factory.SubFactory(UserFactory)
    role = BoardRole.MEMBER


class BoardStarFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = BoardStar

    board = factory.SubFactory(BoardFactory)
    user = factory.SubFactory(UserFactory)


class LabelFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Label

    board = factory.SubFactory(BoardFactory)
    name = factory.Faker("word")
    color = factory.Iterator(LabelColor.values)
