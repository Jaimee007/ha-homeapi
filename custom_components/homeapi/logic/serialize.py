"""What the card reads: the snapshot as plain JSON-able dicts (the attributes of the data sensor)."""

from __future__ import annotations

from datetime import date, timedelta

from .menu import meal_on, week_start, week_summary
from .models import DINNER, LUNCH, Meal, Snapshot

DAYS_SHOWN = 14  # two weeks, from the Monday of the current one


def meal_dict(meal: Meal) -> dict:
    return {
        "id": meal.id,
        "nombre": meal.nombre,
        "categorias": [c.id for c in meal.categories],
        "ingredientes": [{"id": i.ingredient_id, "nombre": i.nombre, "spec": i.spec} for i in meal.ingredients],
        "pasos": list(meal.steps),
    }


def _slot(snapshot: Snapshot, day: date, slot: str) -> dict | None:
    meal = meal_on(snapshot.menu, day, slot)
    return {"id": meal.id, "nombre": meal.nombre} if meal else None


def snapshot_attributes(snapshot: Snapshot, today: date) -> dict:
    start = week_start(today)
    summary = week_summary(snapshot.menu, today)
    return {
        "hoy": today.isoformat(),
        "dias": [
            {
                "fecha": (d := start + timedelta(days=i)).isoformat(),
                "comida": _slot(snapshot, d, LUNCH),
                "cena": _slot(snapshot, d, DINNER),
            }
            for i in range(DAYS_SHOWN)
        ],
        "platos": [meal_dict(m) for m in sorted(snapshot.meals, key=lambda m: m.nombre.casefold())],
        "categorias": [{"id": c.id, "nombre": c.nombre} for c in snapshot.categories],
        "ingredientes": [{"id": i.id, "nombre": i.nombre, "imagen": i.imagen} for i in snapshot.ingredients],
        "resumen": {
            "asignadas": summary.assigned,
            "total": summary.total,
            "dias_vacios": [d.isoformat() for d in summary.empty_days],
        },
    }
