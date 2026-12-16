"""Plain data classes for what the HomeAPI answers, and the parsing from its JSON.

Field names follow the API's OpenAPI schema (`nombre`, `año`, `meal_lunch`, ...). A payload that does not have the
expected shape raises `ValueError`, which the store turns into `StoreError`.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from typing import Any

LUNCH = "lunch"
DINNER = "dinner"
SLOTS = (LUNCH, DINNER)
# The names the services accept (Spanish, as shown in the UI) and the slot each one means.
SLOT_NAMES = {"comida": LUNCH, "cena": DINNER}


def slot_from_name(name: str) -> str:
    """'comida' -> LUNCH, 'cena' -> DINNER. Raises ValueError for anything else."""
    try:
        return SLOT_NAMES[name]
    except KeyError:
        raise ValueError(f"unknown meal slot {name!r}; use one of {sorted(SLOT_NAMES)}") from None


@dataclass(frozen=True)
class Category:
    id: int
    nombre: str


@dataclass(frozen=True)
class Ingredient:
    id: int
    nombre: str
    imagen: str | None = None  # file name inside the images folder, or None


@dataclass(frozen=True)
class MealIngredient:
    ingredient_id: int
    nombre: str
    spec: str


@dataclass(frozen=True)
class Meal:
    id: int
    nombre: str
    categories: tuple[Category, ...] = ()
    ingredients: tuple[MealIngredient, ...] = ()
    steps: tuple[str, ...] = ()

    @property
    def category_ids(self) -> list[int]:
        return [c.id for c in self.categories]


@dataclass(frozen=True)
class DayMenu:
    """One row of `/daily-menu/`: the lunch and dinner assigned to a day (either may be empty)."""

    id: int
    day: date
    lunch: Meal | None
    dinner: Meal | None

    def slot(self, slot: str) -> Meal | None:
        return self.lunch if slot == LUNCH else self.dinner


def parse_category(d: dict[str, Any]) -> Category:
    try:
        return Category(id=int(d["id"]), nombre=str(d["nombre"]))
    except (KeyError, TypeError, ValueError) as err:
        raise ValueError(f"bad category payload: {err!r}") from err


def parse_ingredient(d: dict[str, Any]) -> Ingredient:
    try:
        return Ingredient(id=int(d["id"]), nombre=str(d["nombre"]))
    except (KeyError, TypeError, ValueError) as err:
        raise ValueError(f"bad ingredient payload: {err!r}") from err


def parse_meal(d: dict[str, Any]) -> Meal:
    try:
        steps = sorted(d.get("steps") or [], key=lambda s: s.get("orden", 0))
        return Meal(
            id=int(d["id"]),
            nombre=str(d["nombre"]).strip(),
            categories=tuple(parse_category(c) for c in d.get("categories") or []),
            ingredients=tuple(
                MealIngredient(int(i["ingredient_id"]), str(i["nombre"]), str(i.get("spec") or ""))
                for i in d.get("ingredients") or []
            ),
            steps=tuple(str(s["texto"]) for s in steps),
        )
    except (KeyError, TypeError, ValueError, AttributeError) as err:
        raise ValueError(f"bad meal payload: {err!r}") from err


def parse_day_menu(d: dict[str, Any]) -> DayMenu:
    try:
        return DayMenu(
            id=int(d["id"]),
            day=date(int(d["año"]), int(d["mes"]), int(d["dia"])),
            lunch=parse_meal(d["meal_lunch"]) if d.get("meal_lunch") else None,
            dinner=parse_meal(d["meal_dinner"]) if d.get("meal_dinner") else None,
        )
    except (KeyError, TypeError, ValueError) as err:
        raise ValueError(f"bad menu payload: {err!r}") from err


@dataclass
class Snapshot:
    """Everything the coordinator keeps: the menu of the loaded months plus the meal and category catalogs."""

    menu: dict[date, DayMenu] = field(default_factory=dict)
    meals: list[Meal] = field(default_factory=list)
    categories: list[Category] = field(default_factory=list)
    ingredients: list[Ingredient] = field(default_factory=list)
