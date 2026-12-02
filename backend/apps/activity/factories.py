import factory

from apps.boards.factories import BoardFactory

from .models import Activity


class ActivityFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Activity

    board = factory.SubFactory(BoardFactory)
    actor = factory.SelfAttribute("board.created_by")
    verb = "board.created"
    data = factory.LazyFunction(dict)
