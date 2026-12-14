from datetime import date

from logic.models import Category, DayMenu, Meal, Snapshot
from logic.serialize import snapshot_attributes


def test_attributes_cover_two_weeks_from_monday_and_sort_meals():
    tortilla = Meal(1, "tortilla")
    arroz = Meal(2, "Arroz", categories=(Category(1, "Rápida"),))
    snap = Snapshot(
        menu={date(2026, 12, 15): DayMenu(1, date(2026, 12, 15), tortilla, None)},
        meals=[tortilla, arroz],
        categories=[Category(1, "Rápida")],
    )
    attrs = snapshot_attributes(snap, date(2026, 12, 17))
    assert len(attrs["dias"]) == 14
    assert attrs["dias"][0]["fecha"] == "2026-12-14"
    assert attrs["dias"][1]["comida"] == {"id": 1, "nombre": "tortilla"}
    assert attrs["dias"][1]["cena"] is None
    assert [p["nombre"] for p in attrs["platos"]] == ["Arroz", "tortilla"]
    assert attrs["platos"][0]["categorias"] == [1]
    assert attrs["resumen"]["asignadas"] == 1
