from datetime import date

from logic.menu import merge_slot, months_to_load, week_start, week_summary
from logic.models import DINNER, LUNCH, DayMenu, Meal


def _meal(i: int) -> Meal:
    return Meal(id=i, nombre=f"Plato {i}")


def test_months_to_load_rolls_over_the_year():
    assert months_to_load(date(2026, 12, 14)) == [(2026, 12), (2027, 1)]
    assert months_to_load(date(2026, 4, 8)) == [(2026, 4), (2026, 5)]


def test_months_to_load_includes_the_previous_month_when_the_week_starts_there():
    # Dec 1 2026 is a Tuesday: this week started on Nov 30.
    assert months_to_load(date(2026, 12, 1)) == [(2026, 11), (2026, 12), (2027, 1)]


def test_week_starts_on_monday():
    assert week_start(date(2026, 12, 14)) == date(2026, 12, 14)  # a Monday
    assert week_start(date(2026, 12, 20)) == date(2026, 12, 14)


def test_week_summary_counts_meals_and_empty_days():
    menu = {
        date(2026, 12, 14): DayMenu(1, date(2026, 12, 14), _meal(1), _meal(2)),
        date(2026, 12, 15): DayMenu(2, date(2026, 12, 15), None, _meal(3)),
        date(2026, 12, 16): DayMenu(3, date(2026, 12, 16), None, None),
        date(2026, 12, 28): DayMenu(4, date(2026, 12, 28), _meal(4), _meal(5)),  # another week
    }
    summary = week_summary(menu, date(2026, 12, 17))
    assert summary.assigned == 3
    assert summary.total == 14
    assert date(2026, 12, 16) in summary.empty_days
    assert date(2026, 12, 14) not in summary.empty_days
    # Mon and Tue have a meal; Wed (a row with nothing in it) and Thu to Sun (no row) are empty.
    assert len(summary.empty_days) == 5


def test_merge_slot_keeps_the_other_slot():
    entry = DayMenu(1, date(2026, 12, 14), _meal(1), _meal(2))
    assert merge_slot(entry, LUNCH, 9) == (9, 2)
    assert merge_slot(entry, DINNER, None) == (1, None)
    assert merge_slot(None, DINNER, 7) == (None, 7)
