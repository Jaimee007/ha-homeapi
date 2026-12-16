"""Turn the ingredients of some dishes into changes to the Bring! list. Pure Python, tested without Home Assistant.

The list itself is a Home Assistant `todo` entity (the official Bring! integration): an item's `summary` is the
product name and its `description` is the quantity ("2", "500 g").
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any

from .models import Meal


@dataclass(frozen=True)
class BringOp:
    kind: str  # "add" a new product, or "update" the quantity of one already on the list
    name: str  # the name as it must be sent (for an update, the one already on the list)
    spec: str  # quantity; "" for none
    uid: str | None = None  # for an update, the id of the item on the list


def _clean(value: str | None) -> str | None:
    cleaned = (value or "").strip()
    return cleaned or None


def _split_quantity(value: str) -> tuple[Decimal, str] | None:
    """"500 g" -> (500, "g"); "2" -> (2, ""); anything else -> None."""
    match = re.fullmatch(r"\s*(\d+(?:[.,]\d+)?)\s*([^\d\s].*)?\s*", value)
    if not match:
        return None
    try:
        return Decimal(match.group(1).replace(",", ".")), (match.group(2) or "").strip().lower()
    except InvalidOperation:
        return None


def _format(amount: Decimal) -> str:
    text = format(amount.normalize(), "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def merge_specs(existing: str | None, new: str | None) -> str | None:
    """Add two quantities when they share a unit ("2" + "3" = "5", "500 g" + "250 g" = "750 g"), else list both."""
    existing, new = _clean(existing), _clean(new)
    if existing and new:
        a, b = _split_quantity(existing), _split_quantity(new)
        if a and b and a[1] == b[1]:
            return f"{_format(a[0] + b[0])} {a[1]}".strip()
        return f"{existing}, {new}"
    return existing or new


def plan_bring(meals: Iterable[Meal], existing_items: Iterable[Mapping[str, Any]]) -> list[BringOp]:
    """The changes that put the ingredients of `meals` on a list that already holds `existing_items`."""
    wanted: dict[int, tuple[str, str | None]] = {}  # ingredient id -> (name, quantity over all the dishes)
    for meal in meals:
        for ing in meal.ingredients:
            name, spec = wanted.get(ing.ingredient_id, (ing.nombre, None))
            wanted[ing.ingredient_id] = (name, merge_specs(spec, ing.spec))

    on_list = {str(i.get("summary", "")).strip().lower(): i for i in existing_items if str(i.get("summary", "")).strip()}
    ops = []
    for name, spec in wanted.values():
        current = on_list.get(name.strip().lower())
        if current is None:
            ops.append(BringOp("add", name, spec or ""))
        else:
            ops.append(
                BringOp("update", str(current["summary"]), merge_specs(current.get("description"), spec) or "", current.get("uid"))
            )
    return ops
