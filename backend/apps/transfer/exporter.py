"""Build export documents: FlowBoard JSON (complete, re-importable) and CSV zips."""

from __future__ import annotations

import csv
import io
import zipfile
from collections import defaultdict
from typing import Any

from django.utils import timezone

from apps.boards.models import Board, BoardMember
from apps.cards.models import (
    Attachment,
    Card,
    CardLabel,
    CardMember,
    Checklist,
    ChecklistItem,
    Comment,
    CustomFieldValue,
    List,
)
from common.csv_export import safe_cell

FORMAT_NAME = "flowboard"
FORMAT_VERSION = 1


def _iso(value: Any) -> str | None:
    return value.isoformat() if value else None


def board_document(board: Board) -> dict[str, Any]:
    """Everything on one board, archived things included (flagged). ~10 queries."""
    lists = list(List.all_objects.filter(board=board, deleted_at=None).order_by("position"))
    cards = list(
        Card.all_objects.filter(board=board, deleted_at=None, list__in=lists).order_by("position")
    )
    card_ids = [c.pk for c in cards]
    labels_of: dict[Any, list[str]] = defaultdict(list)
    for card_id, label_id in CardLabel.objects.filter(card_id__in=card_ids).values_list(
        "card_id", "label_id"
    ):
        labels_of[card_id].append(str(label_id))
    members_of: dict[Any, list[str]] = defaultdict(list)
    for card_id, email in CardMember.objects.filter(card_id__in=card_ids).values_list(
        "card_id", "user__email"
    ):
        members_of[card_id].append(email)
    items_of: dict[Any, list[dict]] = defaultdict(list)
    for item in ChecklistItem.objects.filter(checklist__card_id__in=card_ids).order_by("position"):
        items_of[item.checklist_id].append(
            {"text": item.text, "is_done": item.is_done, "due_date": _iso(item.due_date)}
        )
    checklists_of: dict[Any, list[dict]] = defaultdict(list)
    for cl in Checklist.objects.filter(card_id__in=card_ids).order_by("position"):
        checklists_of[cl.card_id].append({"title": cl.title, "items": items_of[cl.pk]})
    comments_of: dict[Any, list[dict]] = defaultdict(list)
    for c in (
        Comment.objects.filter(card_id__in=card_ids).select_related("author").order_by("created_at")
    ):
        comments_of[c.card_id].append(
            {
                "author_email": c.author.email if c.author else None,
                "author_name": (
                    (c.author.full_name or c.author.email) if c.author else "Deleted user"
                ),
                "body": c.body,
                "created_at": _iso(c.created_at),
            }
        )
    values_of: dict[Any, dict[str, Any]] = defaultdict(dict)
    for v in CustomFieldValue.objects.filter(card_id__in=card_ids):
        values_of[v.card_id][str(v.field_id)] = v.value
    files_of: dict[Any, list[dict]] = defaultdict(list)
    for a in Attachment.objects.filter(card_id__in=card_ids).order_by("created_at"):
        files_of[a.card_id].append(
            {"name": a.name, "url": a.url or None, "mime": a.mime, "size": a.size,
             "is_file": bool(a.file)}
        )  # fmt: skip
    return {
        "id": str(board.pk),
        "title": board.title,
        "description": board.description,
        "background_color": board.background_color,
        "visibility": board.visibility,
        "closed": board.closed_at is not None,
        "members": [
            {"email": m.user.email, "full_name": m.user.full_name, "role": m.role}
            for m in BoardMember.objects.filter(board=board).select_related("user")
        ],
        "labels": [
            {"id": str(lb.pk), "name": lb.name, "color": lb.color} for lb in board.labels.all()
        ],
        "custom_fields": [
            {
                "id": str(f.pk),
                "name": f.name,
                "type": f.type,
                "options": f.options,
                "show_on_front": f.show_on_front,
            }
            for f in board.custom_fields.order_by("position")
        ],
        "lists": [
            {
                "id": str(lst.pk),
                "title": lst.title,
                "is_done": lst.is_done,
                "color": lst.color,
                "wip_limit": lst.wip_limit,
                "archived": lst.archived_at is not None,
            }
            for lst in lists
        ],
        "cards": [
            {
                "id": str(c.pk),
                "list_id": str(c.list_id),
                "title": c.title,
                "description": c.description,
                "start_date": _iso(c.start_date),
                "due_date": _iso(c.due_date),
                "due_complete": c.due_complete,
                "priority": c.priority,
                "estimate_minutes": c.estimate_minutes,
                "completed_at": _iso(c.completed_at),
                "archived": c.archived_at is not None,
                "created_at": _iso(c.created_at),
                "label_ids": labels_of[c.pk],
                "member_emails": members_of[c.pk],
                "checklists": checklists_of[c.pk],
                "comments": comments_of[c.pk],
                "custom_fields": values_of[c.pk],
                "attachments": files_of[c.pk],
            }
            for c in cards
        ],
    }


def document(*, workspace: Any, board: Board | None) -> dict[str, Any]:
    boards = [board] if board else list(Board.objects.filter(workspace=workspace).order_by("title"))
    return {
        "format": FORMAT_NAME,
        "version": FORMAT_VERSION,
        "exported_at": timezone.now().isoformat(),
        "workspace": {"name": workspace.name, "slug": workspace.slug},
        "boards": [board_document(b) for b in boards],
    }


def _csv(header: list[str], rows: list[list[Any]]) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(header)
    for row in rows:
        writer.writerow([safe_cell(v) for v in row])
    return ("﻿" + out.getvalue()).encode()


def csv_zip(doc: dict[str, Any]) -> bytes:
    """lists.csv, cards.csv, checklist_items.csv, comments.csv, labels.csv."""
    lists, cards, items, comments, labels = [], [], [], [], []
    for b in doc["boards"]:
        list_titles = {lst["id"]: lst["title"] for lst in b["lists"]}
        label_names = {lb["id"]: lb["name"] or lb["color"] for lb in b["labels"]}
        labels += [[b["title"], lb["name"], lb["color"]] for lb in b["labels"]]
        lists += [
            [
                b["title"],
                lst["title"],
                "yes" if lst["is_done"] else "",
                "yes" if lst["archived"] else "",
            ]
            for lst in b["lists"]
        ]
        for c in b["cards"]:
            cards.append([
                b["title"], list_titles.get(c["list_id"], ""), c["title"], c["description"],
                c["priority"], c["start_date"] or "", c["due_date"] or "",
                "yes" if c["due_complete"] else "", c["completed_at"] or "",
                ", ".join(label_names.get(i, "") for i in c["label_ids"]),
                ", ".join(c["member_emails"]), "yes" if c["archived"] else "", c["id"],
            ])  # fmt: skip
            for cl in c["checklists"]:
                items += [
                    [b["title"], c["title"], cl["title"], i["text"], "yes" if i["is_done"] else ""]
                    for i in cl["items"]
                ]
            comments += [
                [b["title"], c["title"], m["author_name"], m["created_at"], m["body"]]
                for m in c["comments"]
            ]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("lists.csv", _csv(["Board", "List", "Done list", "Archived"], lists))
        z.writestr("cards.csv", _csv(
            ["Board", "List", "Title", "Description", "Priority", "Start", "Due",
             "Due complete", "Completed at", "Labels", "Members", "Archived", "Card id"],
            cards,
        ))  # fmt: skip
        z.writestr(
            "checklist_items.csv", _csv(["Board", "Card", "Checklist", "Item", "Done"], items)
        )
        z.writestr("comments.csv", _csv(["Board", "Card", "Author", "Date", "Comment"], comments))
        z.writestr("labels.csv", _csv(["Board", "Name", "Color"], labels))
    return buf.getvalue()
