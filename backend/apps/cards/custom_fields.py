"""Validate and normalise custom field values by field type."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation
from typing import Any

from django.core.exceptions import ValidationError
from django.core.validators import URLValidator, validate_email
from django.utils.dateparse import parse_date, parse_datetime

from common.exceptions import ServiceError

from .models import CustomFieldDef
from .models import CustomFieldType as T

MAX_TEXT = 5000


def _invalid(message: str) -> ServiceError:
    return ServiceError("Invalid input.", code="validation_error", fields={"value": [message]})


def clean_value(field: CustomFieldDef, value: Any) -> Any:
    """Return the JSON value to store, or raise a 400. None means "clear"."""
    if value is None:
        return None
    t = field.type
    if t == T.FORMULA:
        raise _invalid("Formula fields are computed and can't be set.")
    if t == T.TEXT:
        if not isinstance(value, str) or len(value) > MAX_TEXT:
            raise _invalid(f"Expected text up to {MAX_TEXT} characters.")
        return value
    if t in (T.NUMBER, T.CURRENCY):
        if isinstance(value, bool):
            raise _invalid("Expected a number.")
        try:
            number = Decimal(str(value))
        except InvalidOperation as exc:
            raise _invalid("Expected a number.") from exc
        if not number.is_finite():
            raise _invalid("Expected a finite number.")
        return int(number) if number == number.to_integral_value() else float(number)
    if t == T.DATE:
        if not isinstance(value, str) or not (parse_datetime(value) or parse_date(value)):
            raise _invalid("Expected an ISO-8601 date or datetime.")
        return value
    if t == T.CHECKBOX:
        if not isinstance(value, bool):
            raise _invalid("Expected true or false.")
        return value
    if t == T.DROPDOWN:
        ids = {c["id"] for c in field.options.get("choices", [])}
        if value not in ids:
            raise _invalid("Not one of the field's choices.")
        return value
    if t == T.URL:
        try:
            URLValidator(schemes=["http", "https"])(value)
        except (ValidationError, TypeError) as exc:
            raise _invalid("Expected an http(s) URL.") from exc
        return value
    if t == T.EMAIL:
        try:
            validate_email(value)
        except (ValidationError, TypeError) as exc:
            raise _invalid("Expected an email address.") from exc
        return value.lower()
    if t == T.RATING:
        top = field.options.get("max", 5)
        if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= top:
            raise _invalid(f"Expected a whole number from 0 to {top}.")
        return value
    raise _invalid("Unsupported field type.")  # pragma: no cover


def display_value(field: CustomFieldDef, value: Any) -> str:
    """A short human-readable form of a stored value (for the activity feed)."""
    if value is None:
        return ""
    t = field.type
    if t == T.DROPDOWN:
        labels = {c["id"]: c.get("label", c["id"]) for c in field.options.get("choices", [])}
        return str(labels.get(value, value))
    if t == T.CHECKBOX:
        return "checked" if value else "unchecked"
    if t == T.RATING:
        return f"{value}/{field.options.get('max', 5)}"
    if t == T.CURRENCY and field.options.get("currency"):
        return f"{value} {field.options['currency']}"
    text = str(value)
    return text if len(text) <= 80 else text[:79] + "…"
