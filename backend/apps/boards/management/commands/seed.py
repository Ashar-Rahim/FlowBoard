"""Seed demo data: users, a workspace and a realistic board (5 lists, 30 cards),
with a month of history for the reports.

Idempotent: re-running is a no-op unless --reset is passed, which deletes and
recreates the demo workspace. Writes straight to the ORM (no services yet), but
still records an Activity row per created object.
"""

from __future__ import annotations

import random
from datetime import UTC, datetime, time, timedelta
from decimal import Decimal
from typing import Any

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from apps.activity.models import Activity
from apps.boards.models import (
    Board,
    BoardCollection,
    BoardMember,
    BoardRole,
    BoardStar,
    Label,
    LabelColor,
)
from apps.cards.formulas import compile_formula
from apps.cards.models import (
    Card,
    CardDependency,
    CardLabel,
    CardMember,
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
    TimeEntry,
)
from apps.cards.services.formulas import recompute as recompute_formulas
from apps.notifications.models import Notification
from apps.reports.models import CardTransition, ListSnapshot
from apps.workspaces.models import Workspace, WorkspaceMembership, WorkspaceRole
from utils import positions

PASSWORD = "flowboard123"
WORKSPACE_SLUG = "acme"

USERS = {
    # key: (email, full name, workspace role, superuser)
    "admin": ("admin@flowboard.local", "Site Admin", None, True),
    "demo": ("demo@flowboard.local", "Demo User", WorkspaceRole.ADMIN, False),
    "alice": ("alice@flowboard.local", "Alice Nguyen", WorkspaceRole.MEMBER, False),
    "bob": ("bob@flowboard.local", "Bob Okafor", WorkspaceRole.MEMBER, False),
    "carol": ("carol@flowboard.local", "Carol Diaz", WorkspaceRole.GUEST, False),
}

LABELS = {
    "bug": ("Bug", LabelColor.RED),
    "feature": ("Feature", LabelColor.GREEN),
    "design": ("Design", LabelColor.PURPLE),
    "backend": ("Backend", LabelColor.BLUE),
    "frontend": ("Frontend", LabelColor.SKY),
    "infra": ("Infra", LabelColor.ORANGE),
    "blocked": ("Blocked", LabelColor.BLACK),
}

LISTS = ["Backlog", "To Do", "In Progress", "Review", "Done"]

# (list index, title, priority, labels, members, due in days | None, estimate minutes)
CARDS: list[tuple[int, str, str, list[str], list[str], int | None, int | None]] = [
    (0, "Offline mode for card editing", Priority.NORMAL, ["feature"], [], None, 960),
    (0, "Dark theme polish pass", Priority.LOW, ["design", "frontend"], [], None, 240),
    (0, "Export board to CSV", Priority.LOW, ["feature", "backend"], [], None, 180),
    (0, "Keyboard shortcuts cheat sheet", Priority.NONE, ["frontend"], [], None, 120),
    (0, "Investigate Postgres partitioning for activity", Priority.LOW, ["infra"], [], None, 480),
    (0, "Calendar view for due dates", Priority.NORMAL, ["feature", "frontend"], [], None, 720),
    (0, "Localisation: Spanish and German", Priority.NONE, ["frontend"], [], None, 600),
    (1, "Board templates gallery", Priority.HIGH, ["feature", "design"], ["alice"], 10, 480),
    (1, "Email digest of overdue cards", Priority.NORMAL, ["backend"], ["bob"], 12, 360),
    (1, "Rate-limit invitation endpoint", Priority.HIGH, ["backend", "infra"], ["bob"], 5, 120),
    (1, "Card cover image cropping", Priority.NORMAL, ["frontend", "design"], ["alice"], 14, 240),
    (1, "Swimlanes by assignee", Priority.LOW, ["feature"], [], 21, 600),
    (1, "Improve empty-state illustrations", Priority.LOW, ["design"], ["carol"], 18, 180),
    (1, "Webhook retries with backoff", Priority.NORMAL, ["backend"], ["demo"], 9, 300),
    (
        2,
        "Real-time presence avatars",
        Priority.HIGH,
        ["feature", "frontend"],
        ["alice", "demo"],
        3,
        480,
    ),
    (2, "Drag-and-drop between boards", Priority.URGENT, ["feature"], ["demo"], 2, 720),
    (
        2,
        "Fix: card position jumps after reload",
        Priority.URGENT,
        ["bug", "backend"],
        ["bob"],
        1,
        180,
    ),
    (2, "Two-factor authentication (TOTP)", Priority.HIGH, ["feature", "backend"], ["bob"], 6, 600),
    (2, "Attachment uploads to S3", Priority.NORMAL, ["backend", "infra"], ["demo"], 4, 360),
    (
        2,
        "Fix: label colours unreadable in dark mode",
        Priority.NORMAL,
        ["bug", "design"],
        ["alice"],
        -1,
        90,
    ),
    (3, "Checklist item assignees", Priority.NORMAL, ["feature"], ["alice"], 0, 240),
    (3, "Activity feed pagination", Priority.NORMAL, ["backend"], ["bob"], 1, 180),
    (3, "Onboarding tour", Priority.LOW, ["frontend", "design"], ["carol", "alice"], 2, 300),
    (3, "Fix: WebSocket reconnect storms", Priority.HIGH, ["bug", "infra"], ["demo"], -2, 240),
    (4, "Project scaffold and Docker setup", Priority.NORMAL, ["infra"], ["demo"], -20, 240),
    (4, "Custom user model with email login", Priority.HIGH, ["backend"], ["bob"], -18, 120),
    (4, "Design system tokens", Priority.NORMAL, ["design"], ["alice"], -15, 480),
    (4, "LexoRank positions", Priority.HIGH, ["backend"], ["demo"], -12, 300),
    (4, "Board list virtualisation", Priority.NORMAL, ["frontend"], ["alice"], -9, 360),
    (4, "CI pipeline with lint and tests", Priority.NORMAL, ["infra"], ["bob"], -7, 180),
]

CHECKLISTS = {
    "Real-time presence avatars": [
        ("Channel group per board", True),
        ("Join/leave events", True),
        ("Avatar stack component", False),
        ("Idle timeout", False),
    ],
    "Two-factor authentication (TOTP)": [
        ("Generate secret + QR", True),
        ("Verify code on login", False),
        ("Recovery codes", False),
    ],
    "Board templates gallery": [
        ("Pick 6 starter templates", False),
        ("Template preview cards", False),
    ],
    "Project scaffold and Docker setup": [
        ("docker-compose services", True),
        ("Health endpoint", True),
        ("Makefile", True),
    ],
}

COMMENTS = {
    "Fix: card position jumps after reload": [
        (
            "alice",
            "Repro: drag a card to the top twice, then refresh. Happens on Chrome and Firefox.",
        ),
        (
            "bob",
            "DB collation sorts lowercase before uppercase. Switching the column to `C`.",
        ),
    ],
    "Drag-and-drop between boards": [
        ("demo", "Should mirrors follow the card or stay behind? Leaning towards follow."),
    ],
    "Fix: WebSocket reconnect storms": [
        ("bob", "Add jittered exponential backoff on the client, capped at 30s."),
        ("demo", "Agreed. Also dropping the heartbeat interval to 25s for proxies."),
    ],
}


class Command(BaseCommand):
    help = f"Create demo users, workspace and board (idempotent). Password: {PASSWORD}"

    def add_arguments(self, parser) -> None:
        parser.add_argument(
            "--reset", action="store_true", help="Delete and recreate the demo workspace."
        )

    @transaction.atomic
    def handle(self, *args: Any, **options: Any) -> None:
        users = self._users()

        existing = Workspace.objects.filter(slug=WORKSPACE_SLUG).first()
        if existing and not options["reset"]:
            self.stdout.write(f"Workspace '{WORKSPACE_SLUG}' exists; use --reset to recreate.")
            return
        if existing:
            existing.delete()
            self.stdout.write(self.style.WARNING(f"Deleted workspace '{WORKSPACE_SLUG}'."))

        board = self._board(users)
        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded workspace '{WORKSPACE_SLUG}' with board '{board.title}': "
                f"{board.lists.count()} lists, {board.cards.count()} cards. "
                f"Log in as demo@flowboard.local / {PASSWORD}"
            )
        )

    # ---------------------------------------------------------------- helpers

    def _costing(self, board: Board, cards: list[Card], after: CustomFieldDef, rng) -> None:
        """Hours x Rate = Cost: a formula field the list footers can sum."""
        keys = positions.n_between(after.position, None, 3)
        hours = CustomFieldDef.objects.create(
            board=board, name="Hours", type=CustomFieldType.NUMBER, position=keys[0]
        )
        rate = CustomFieldDef.objects.create(
            board=board,
            name="Rate",
            type=CustomFieldType.CURRENCY,
            options={"code": "USD"},
            position=keys[1],
        )
        expression = "{Hours} * {Rate}"
        cost = CustomFieldDef.objects.create(
            board=board,
            name="Cost",
            type=CustomFieldType.FORMULA,
            options=compile_formula(expression, [hours, rate]).options(expression, 2),
            show_on_front=True,
            position=keys[2],
        )
        CustomFieldValue.objects.bulk_create(
            [
                CustomFieldValue(card=c, field=hours, value=rng.choice([2, 4, 6, 8, 12]))
                for c in cards
            ]
            + [CustomFieldValue(card=c, field=rate, value=rng.choice([60, 85, 110])) for c in cards]
        )
        recompute_formulas(board.pk, field_ids=[cost.pk])

    def _history(self, lists: list[List], cards: list[Card], actor: Any, rng, now) -> None:
        """Give reports something to show: each card walked from the first list to where it
        is now (CardTransition), done cards completed over the last ~6 weeks, and 30 days of
        list snapshots rebuilt from that history."""
        index = {lst.pk: i for i, lst in enumerate(lists)}
        moves: list[CardTransition] = []
        for card in cards:
            target = index[card.list_id]
            if lists[target].is_done:
                card.completed_at = now - timedelta(days=rng.uniform(0.5, 40))
                card.created_at = card.completed_at - timedelta(days=rng.uniform(4, 14))
                end = card.completed_at
            else:
                end = now - timedelta(hours=rng.uniform(2, 30))
            span = end - card.created_at
            for step in range(1, target + 1):
                moves.append(
                    CardTransition(
                        card=card,
                        board_id=card.board_id,
                        from_list=lists[step - 1],
                        to_list=lists[step],
                        actor=actor,
                        created_at=card.created_at + span * (step / target),
                    )
                )
        Card.objects.bulk_update(cards, ["completed_at", "created_at"])
        CardTransition.objects.bulk_create(moves)

        by_card: dict[Any, list[CardTransition]] = {}
        for move in moves:
            by_card.setdefault(move.card_id, []).append(move)
        snapshots = []
        for days_ago in range(29, 0, -1):
            day = (now - timedelta(days=days_ago)).date()
            end_of_day = datetime.combine(day, time.max, tzinfo=UTC)
            counts = dict.fromkeys(range(len(lists)), 0)
            for card in cards:
                if card.created_at > end_of_day:
                    continue
                passed = [m for m in by_card.get(card.pk, []) if m.created_at <= end_of_day]
                counts[index[passed[-1].to_list_id] if passed else 0] += 1
            snapshots += [
                ListSnapshot(
                    board_id=lst.board_id, list=lst, title=lst.title, date=day, card_count=counts[i]
                )
                for i, lst in enumerate(lists)
            ]
        ListSnapshot.objects.bulk_create(snapshots)

    def _users(self) -> dict[str, Any]:
        User = get_user_model()
        users = {}
        for key, (email, name, _role, superuser) in USERS.items():
            user = User.objects.filter(email=email).first()
            if user is None:
                make = User.objects.create_superuser if superuser else User.objects.create_user
                user = make(email=email, password=PASSWORD, full_name=name, is_email_verified=True)
                self.stdout.write(f"created user {email}")
            users[key] = user
        return users

    def _board(self, users: dict[str, Any]) -> Board:
        rng = random.Random(42)
        now = timezone.now()
        demo = users["demo"]
        log: list[Activity] = []

        ws = Workspace.objects.create(name="Acme Product", slug=WORKSPACE_SLUG, owner=demo)
        WorkspaceMembership.objects.bulk_create(
            WorkspaceMembership(workspace=ws, user=users[k], role=role)
            for k, (_e, _n, role, _s) in USERS.items()
            if role
        )
        collection = BoardCollection.objects.create(workspace=ws, name="Product")

        board = Board.objects.create(
            workspace=ws,
            title="Mobile App Launch",
            description="Everything needed to ship FlowBoard mobile v1.",
            background_color="#0079bf",
            collection=collection,
            created_by=demo,
        )
        log.append(Activity(board=board, actor=demo, verb="board.created", data={}))
        BoardMember.objects.bulk_create(
            [
                BoardMember(board=board, user=demo, role=BoardRole.ADMIN),
                BoardMember(board=board, user=users["alice"], role=BoardRole.MEMBER),
                BoardMember(board=board, user=users["bob"], role=BoardRole.MEMBER),
                BoardMember(board=board, user=users["carol"], role=BoardRole.OBSERVER),
            ]
        )
        BoardStar.objects.create(user=demo, board=board)

        labels = {
            key: Label.objects.create(board=board, name=name, color=color)
            for key, (name, color) in LABELS.items()
        }

        lists = [
            List(
                board=board,
                title=title,
                position=pos,
                wip_limit=4 if title == "In Progress" else None,
                is_done=title == "Done",
            )
            for title, pos in zip(LISTS, positions.n_between(None, None, len(LISTS)), strict=True)
        ]
        List.objects.bulk_create(lists)
        log += [
            Activity(
                board=board,
                actor=demo,
                verb="list.created",
                data={"list_id": str(lst.id), "title": lst.title},
            )
            for lst in lists
        ]

        points = CustomFieldDef.objects.create(
            board=board,
            name="Story points",
            type=CustomFieldType.NUMBER,
            show_on_front=True,
            position=positions.n_between(None, None, 2)[0],
        )
        platform = CustomFieldDef.objects.create(
            board=board,
            name="Platform",
            type=CustomFieldType.DROPDOWN,
            options={
                "choices": [
                    {"id": "ios", "label": "iOS", "color": "blue"},
                    {"id": "android", "label": "Android", "color": "green"},
                    {"id": "both", "label": "Both", "color": "purple"},
                ]
            },
            show_on_front=True,
            position=positions.n_between(None, None, 2)[1],
        )

        cards_by_title: dict[str, Card] = {}
        per_list: dict[int, list[tuple]] = {}
        for spec in CARDS:
            per_list.setdefault(spec[0], []).append(spec)

        for list_idx, specs in per_list.items():
            lst = lists[list_idx]
            done = lst.title == "Done"
            for spec, pos in zip(specs, positions.n_between(None, None, len(specs)), strict=True):
                _, title, priority, label_keys, member_keys, due_days, estimate = spec
                due = now + timedelta(days=due_days) if due_days is not None else None
                card = Card.objects.create(
                    list=lst,
                    board=board,
                    title=title,
                    description=f"**Goal:** {title.lower()}.\n\n- Acceptance criteria TBD",
                    position=pos,
                    priority=priority,
                    start_date=due - timedelta(days=3) if due else None,
                    due_date=due,
                    due_complete=done,
                    estimate_minutes=estimate,
                    cover_color="green" if done else "",
                    created_by=demo,
                    created_at=now - timedelta(days=30 - list_idx * 4, hours=rng.randint(0, 23)),
                )
                cards_by_title[title] = card
                CardLabel.objects.bulk_create(
                    CardLabel(card=card, label=labels[k]) for k in label_keys
                )
                CardMember.objects.bulk_create(
                    CardMember(card=card, user=users[k]) for k in member_keys
                )
                CardWatch.objects.bulk_create(
                    CardWatch(card=card, user=users[k]) for k in member_keys
                )
                CustomFieldValue.objects.create(
                    card=card, field=points, value=rng.choice([1, 2, 3, 5, 8])
                )
                CustomFieldValue.objects.create(
                    card=card, field=platform, value=rng.choice(["ios", "android", "both"])
                )
                log.append(
                    Activity(
                        board=board,
                        card=card,
                        actor=demo,
                        verb="card.created",
                        data={"title": title, "list_id": str(lst.id)},
                        created_at=card.created_at,
                    )
                )

        self._history(lists, list(cards_by_title.values()), demo, rng, now)
        self._costing(board, list(cards_by_title.values()), platform, rng)

        # Location on one card, to exercise lat/lng.
        offsite = cards_by_title["Onboarding tour"]
        offsite.location_name, offsite.lat, offsite.lng = (
            "Berlin office",
            Decimal("52.520008"),
            Decimal("13.404954"),
        )
        offsite.save(update_fields=["location_name", "lat", "lng"])

        for card_title, items in CHECKLISTS.items():
            card = cards_by_title[card_title]
            checklist = Checklist.objects.create(
                card=card, title="Tasks", position=positions.after(None)
            )
            ChecklistItem.objects.bulk_create(
                ChecklistItem(
                    checklist=checklist,
                    text=text,
                    is_done=is_done,
                    position=pos,
                    assignee=card.members.first(),
                )
                for (text, is_done), pos in zip(
                    items, positions.n_between(None, None, len(items)), strict=True
                )
            )

        for card_title, comments in COMMENTS.items():
            card = cards_by_title[card_title]
            for i, (author_key, body) in enumerate(comments):
                comment = Comment.objects.create(
                    card=card,
                    author=users[author_key],
                    body=body,
                    created_at=now - timedelta(hours=10 - i * 3),
                )
                log.append(
                    Activity(
                        board=board,
                        card=card,
                        actor=users[author_key],
                        verb="comment.created",
                        data={"comment_id": str(comment.id)},
                    )
                )
                Reaction.objects.create(comment=comment, user=demo, emoji="👍")

        CardDependency.objects.create(
            blocking_card=cards_by_title["Two-factor authentication (TOTP)"],
            blocked_card=cards_by_title["Rate-limit invitation endpoint"],
        )
        CardDependency.objects.create(
            blocking_card=cards_by_title["Attachment uploads to S3"],
            blocked_card=cards_by_title["Card cover image cropping"],
        )

        for card in lists[2].cards.all():
            for member in card.members.all():
                start = now - timedelta(days=rng.randint(1, 4), hours=rng.randint(1, 6))
                minutes = rng.choice([30, 45, 60, 90, 120])
                TimeEntry.objects.create(
                    card=card,
                    user=member,
                    started_at=start,
                    ended_at=start + timedelta(minutes=minutes),
                    minutes=minutes,
                    note="Focused work",
                    billable=True,
                )

        Notification.objects.create(
            recipient=demo,
            actor=users["bob"],
            verb="comment",
            board=board,
            card=cards_by_title["Fix: WebSocket reconnect storms"],
            data={"excerpt": COMMENTS["Fix: WebSocket reconnect storms"][0][1][:80]},
        )
        Notification.objects.create(
            recipient=demo,
            actor=users["alice"],
            verb="assigned",
            board=board,
            card=cards_by_title["Real-time presence avatars"],
            data={},
        )

        Activity.objects.bulk_create(log)
        return board
