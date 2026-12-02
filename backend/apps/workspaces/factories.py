import factory

from apps.accounts.factories import UserFactory

from .models import Invitation, Workspace, WorkspaceMembership, WorkspaceRole


class WorkspaceFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Workspace
        django_get_or_create = ("slug",)
        skip_postgeneration_save = True

    name = factory.Sequence(lambda n: f"Workspace {n}")
    slug = factory.Sequence(lambda n: f"workspace-{n}")
    owner = factory.SubFactory(UserFactory)

    @factory.post_generation
    def owner_membership(self, create, extracted, **kwargs):
        """Owners are always admin members."""
        if create:
            WorkspaceMembership.objects.get_or_create(
                workspace=self, user=self.owner, defaults={"role": WorkspaceRole.ADMIN}
            )


class WorkspaceMembershipFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = WorkspaceMembership

    workspace = factory.SubFactory(WorkspaceFactory)
    user = factory.SubFactory(UserFactory)
    role = WorkspaceRole.MEMBER


class InvitationFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Invitation

    workspace = factory.SubFactory(WorkspaceFactory)
    email = factory.Sequence(lambda n: f"invitee{n}@example.com")
    role = WorkspaceRole.MEMBER
    invited_by = factory.SelfAttribute("workspace.owner")
