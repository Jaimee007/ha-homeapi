"""Pure helpers over the menu: which months to load, what a day shows, the week summary."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

from .models import DINNER, LUNCH, DayMenu, Meal


def months_to_load(today: date) -> list[tuple[int, int]]:
    """(year, month) from the month of this week's Monday to the end of next month.

    The Monday can fall in the previous month (Dec 1 is a Tuesday: its week starts on Nov 30), and the card shows
    two weeks from that Monday, so the previous month is loaded then too.
    """
    result = [(week_start(today).year, week_start(today).month)]
    year, month = today.year, today.month
    for _ in range(2):
        if (year, month) not in result:
            result.append((year, month))
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return result


def meal_on(menu: dict[date, DayMenu], day: date, slot: str) -> Meal | None:
    entry = menu.get(day)
    return entry.slot(slot) if entry else None


def name_or_none(meal: Meal | None) -> str | None:
    return meal.nombre if meal else None


def week_start(day: date) -> date:
    """The Monday of the week `day` is in."""
    return day - timedelta(days=day.weekday())


@dataclass(frozen=True)
class WeekSummary:
    start: date
    assigned: int  # meals assigned, out of `total`
    total: int  # 14: two meals a day for seven days
    empty_days: tuple[date, ...]  # days with no lunch and no dinner


def week_summary(menu: dict[date, DayMenu], today: date) -> WeekSummary:
    start = week_start(today)
    days = [start + timedelta(days=i) for i in range(7)]
    assigned = sum(meal_on(menu, d, slot) is not None for d in days for slot in (LUNCH, DINNER))
    empty = tuple(d for d in days if meal_on(menu, d, LUNCH) is None and meal_on(menu, d, DINNER) is None)
    return WeekSummary(start=start, assigned=assigned, total=14, empty_days=empty)


def slot_meal_id(entry: DayMenu | None, slot: str) -> int | None:
    """The id of the meal in one slot of a day's row, or None when the row or the slot is empty."""
    meal = entry.slot(slot) if entry else None
    return meal.id if meal else None


def merge_slot(entry: DayMenu | None, slot: str, meal_id: int | None) -> tuple[int | None, int | None]:
    """The (lunch_id, dinner_id) to send so changing one slot keeps the other one as it is.

    The API's PUT replaces both ids, so leaving the other out would silently clear it.
    """
    lunch = entry.lunch.id if entry and entry.lunch else None
    dinner = entry.dinner.id if entry and entry.dinner else None
    return (meal_id, dinner) if slot == LUNCH else (lunch, meal_id)
