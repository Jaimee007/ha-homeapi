"""The menu database: a SQLite file inside Home Assistant's config folder, with the schema HomeAPI used.

`Store` has the same methods the HTTP client had (`meals`, `set_slot`, `swap_slots`, ...) and returns the same data
classes, so the services and the coordinator do not care where the data lives. Every method runs in a worker thread
(sqlite3 blocks) and under one lock, so two service calls never interleave their reads and writes.

The schema is the one of HomeAPI on purpose: its database file can be imported as it is (`import_database`), calendar
mapping included, and the events that are already in Google Calendar keep being updated instead of duplicated.
"""

from __future__ import annotations

import asyncio
import sqlite3
import threading
from collections import defaultdict
from contextlib import closing
from datetime import date
from pathlib import Path
from typing import Any

from .images import fold, valid_filename
from .models import (
    DINNER,
    LUNCH,
    Category,
    DayMenu,
    Ingredient,
    Meal,
    MealIngredient,
    Snapshot,
)

SLOT_COLUMN = {LUNCH: "meal_lunch_id", DINNER: "meal_dinner_id"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL UNIQUE,
    descripcion TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS ingredients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL UNIQUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS ingredient_images (
    ingredient_id INTEGER PRIMARY KEY,
    imagen TEXT NOT NULL,
    FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS item_images (
    clave TEXT PRIMARY KEY,
    imagen TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    descripcion TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS meal_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meal_id INTEGER NOT NULL,
    category_id INTEGER NOT NULL,
    FOREIGN KEY (meal_id) REFERENCES meals(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE,
    UNIQUE(meal_id, category_id)
);
CREATE TABLE IF NOT EXISTS meal_ingredients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meal_id INTEGER NOT NULL,
    ingredient_id INTEGER NOT NULL,
    spec TEXT,
    FOREIGN KEY (meal_id) REFERENCES meals(id) ON DELETE CASCADE,
    FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE,
    UNIQUE(meal_id, ingredient_id)
);
CREATE TABLE IF NOT EXISTS meal_steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meal_id INTEGER NOT NULL,
    step_order INTEGER NOT NULL,
    texto TEXT NOT NULL,
    FOREIGN KEY (meal_id) REFERENCES meals(id) ON DELETE CASCADE,
    UNIQUE(meal_id, step_order)
);
CREATE TABLE IF NOT EXISTS daily_menu (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mes INTEGER NOT NULL,
    año INTEGER NOT NULL,
    dia INTEGER NOT NULL,
    meal_lunch_id INTEGER,
    meal_dinner_id INTEGER,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (meal_lunch_id) REFERENCES meals(id) ON DELETE SET NULL,
    FOREIGN KEY (meal_dinner_id) REFERENCES meals(id) ON DELETE SET NULL,
    UNIQUE(mes, año, dia)
);
CREATE TABLE IF NOT EXISTS calendar_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mes INTEGER NOT NULL,
    año INTEGER NOT NULL,
    dia INTEGER NOT NULL,
    slot TEXT NOT NULL,
    google_event_id TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(mes, año, dia, slot)
);
CREATE TABLE IF NOT EXISTS calendar_sync_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mes INTEGER NOT NULL,
    año INTEGER NOT NULL,
    dia INTEGER NOT NULL,
    slot TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    next_attempt_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(mes, año, dia, slot)
);
"""

# The tables an imported database must have (it is copied whole, so a wrong file would replace the real data).
REQUIRED_TABLES = {"categories", "ingredients", "meals", "meal_categories", "meal_ingredients", "meal_steps", "daily_menu"}


class StoreError(Exception):
    """A request the menu cannot honour (unknown id, duplicate name, ...). The message is shown to the user."""


def path_inside(base: Path, name: str) -> Path:
    """`name` (relative to `base`, or absolute) as a resolved path, which must lie inside `base`."""
    base = Path(base).resolve()
    path = (base / name).resolve()  # an absolute `name` replaces `base`; `..` and symlinks are resolved
    if path != base and base not in path.parents:
        raise StoreError(f"{path} está fuera de la carpeta de configuración ({base}). Copia el fichero dentro.")
    return path


def _clean(value: str | None) -> str | None:
    cleaned = (value or "").strip()
    return cleaned or None


def _merge_specs(existing: str | None, new: str | None) -> str | None:
    """The same ingredient twice in a dish: keep both quantities, separated by ' / ', without repeating one."""
    existing, new = _clean(existing), _clean(new)
    if existing and new:
        parts = [p.strip() for p in existing.split("/") if p.strip()]
        for part in (p.strip() for p in new.split("/") if p.strip()):
            if part not in parts:
                parts.append(part)
        return " / ".join(parts)
    return existing or new


class _Db:
    """The synchronous part: plain sqlite3, one short-lived connection per call, all under `lock`."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.lock = threading.RLock()
        self.calendar_enabled = False  # set by the integration: while False nothing is queued for Google
        path.parent.mkdir(parents=True, exist_ok=True)
        with self._conn() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.executescript(SCHEMA)
            conn.commit()

    def _conn(self) -> closing:
        conn = sqlite3.connect(self.path, timeout=10, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        return closing(conn)

    # Calendar queue -------------------------------------------------------------------------------------------

    def _enqueue(self, conn, slots: set[tuple[int, int, int, str]]) -> None:
        """Mark (month, year, day, slot) as dirty, inside the caller's transaction (it rolls back with it)."""
        if self.calendar_enabled:
            self._enqueue_always(conn, slots)

    @staticmethod
    def _enqueue_always(conn, slots: set[tuple[int, int, int, str]]) -> None:
        for mes, año, dia, slot in slots:
            conn.execute(
                """INSERT INTO calendar_sync_queue (mes, año, dia, slot) VALUES (?, ?, ?, ?)
                   ON CONFLICT(mes, año, dia, slot) DO UPDATE SET attempts = 0, last_error = NULL,
                   next_attempt_at = CURRENT_TIMESTAMP""",
                (mes, año, dia, slot),
            )

    @staticmethod
    def _slots_of_day(mes: int, año: int, dia: int) -> set[tuple[int, int, int, str]]:
        return {(mes, año, dia, LUNCH), (mes, año, dia, DINNER)}

    @staticmethod
    def _slots_using_meal(conn, meal_id: int) -> set[tuple[int, int, int, str]]:
        """Every slot whose event shows this dish. Read it BEFORE deleting: the cascade erases the link."""
        slots = set()
        for slot, column in SLOT_COLUMN.items():
            for r in conn.execute(f"SELECT mes, año, dia FROM daily_menu WHERE {column} = ?", (meal_id,)):
                slots.add((r["mes"], r["año"], r["dia"], slot))
        return slots

    def _slots_using_ingredient(self, conn, ingredient_id: int) -> set[tuple[int, int, int, str]]:
        slots: set[tuple[int, int, int, str]] = set()
        for r in conn.execute("SELECT meal_id FROM meal_ingredients WHERE ingredient_id = ?", (ingredient_id,)):
            slots |= self._slots_using_meal(conn, r["meal_id"])
        return slots

    # Reading --------------------------------------------------------------------------------------------------

    @staticmethod
    def _load_meals(conn) -> dict[int, Meal]:
        categories = {r["id"]: Category(r["id"], r["nombre"]) for r in conn.execute("SELECT id, nombre FROM categories")}
        cats: dict[int, list[Category]] = defaultdict(list)
        for r in conn.execute("SELECT meal_id, category_id FROM meal_categories"):
            if r["category_id"] in categories:
                cats[r["meal_id"]].append(categories[r["category_id"]])
        ings: dict[int, list[MealIngredient]] = defaultdict(list)
        for r in conn.execute(
            """SELECT mi.meal_id, i.id AS ingredient_id, i.nombre, mi.spec FROM meal_ingredients mi
               JOIN ingredients i ON i.id = mi.ingredient_id ORDER BY i.nombre"""
        ):
            ings[r["meal_id"]].append(MealIngredient(r["ingredient_id"], r["nombre"], r["spec"] or ""))
        steps: dict[int, list[str]] = defaultdict(list)
        for r in conn.execute("SELECT meal_id, texto FROM meal_steps ORDER BY step_order"):
            steps[r["meal_id"]].append(r["texto"])
        return {
            r["id"]: Meal(
                id=r["id"],
                nombre=r["nombre"].strip(),
                categories=tuple(cats[r["id"]]),
                ingredients=tuple(ings[r["id"]]),
                steps=tuple(steps[r["id"]]),
            )
            for r in conn.execute("SELECT id, nombre FROM meals ORDER BY nombre")
        }

    @staticmethod
    def _day(row, meals: dict[int, Meal]) -> DayMenu | None:
        try:
            day = date(row["año"], row["mes"], row["dia"])
        except ValueError:  # the table accepts 31/02; such a row has no date to show
            return None
        return DayMenu(row["id"], day, meals.get(row["meal_lunch_id"]), meals.get(row["meal_dinner_id"]))

    @staticmethod
    def _ingredients(conn) -> list[Ingredient]:
        return [
            Ingredient(r["id"], r["nombre"], r["imagen"])
            for r in conn.execute(
                """SELECT i.id, i.nombre, g.imagen FROM ingredients i
                   LEFT JOIN ingredient_images g ON g.ingredient_id = i.id ORDER BY i.nombre"""
            )
        ]

    def set_ingredient_image(self, ingredient_id: int, imagen: str | None) -> None:
        """Give an ingredient a picture (a file name from the images folder) or None to remove it."""
        if imagen is not None and not valid_filename(imagen):
            raise StoreError(f"Nombre de imagen no válido: {imagen!r}")
        with self.lock, self._conn() as conn:
            if not conn.execute("SELECT 1 FROM ingredients WHERE id = ?", (ingredient_id,)).fetchone():
                raise StoreError(f"Ingrediente no encontrado: {ingredient_id}")
            if imagen is None:
                conn.execute("DELETE FROM ingredient_images WHERE ingredient_id = ?", (ingredient_id,))
            else:
                conn.execute(
                    "INSERT INTO ingredient_images (ingredient_id, imagen) VALUES (?, ?) "
                    "ON CONFLICT(ingredient_id) DO UPDATE SET imagen = excluded.imagen",
                    (ingredient_id, imagen),
                )
            conn.commit()

    def set_item_image(self, name: str, imagen: str | None) -> None:
        """Give a free-text name (an item of the Bring! list) a picture of its own, or None to go back to the automatic one."""
        key = fold(name)
        if not key:
            raise StoreError("El nombre del artículo está vacío")
        if imagen is not None and not valid_filename(imagen):
            raise StoreError(f"Nombre de imagen no válido: {imagen!r}")
        with self.lock, self._conn() as conn:
            if imagen is None:
                conn.execute("DELETE FROM item_images WHERE clave = ?", (key,))
            else:
                conn.execute(
                    "INSERT INTO item_images (clave, imagen) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET imagen = excluded.imagen",
                    (key, imagen),
                )
            conn.commit()

    def item_images(self) -> dict[str, str]:
        """The pictures chosen by hand for Bring! items, keyed by folded name."""
        with self.lock, self._conn() as conn:
            return {r["clave"]: r["imagen"] for r in conn.execute("SELECT clave, imagen FROM item_images")}

    def snapshot(self, months: list[tuple[int, int]]) -> Snapshot:
        with self.lock, self._conn() as conn:
            meals = self._load_meals(conn)
            snap = Snapshot(
                meals=list(meals.values()),
                categories=[Category(r["id"], r["nombre"]) for r in conn.execute("SELECT id, nombre FROM categories ORDER BY nombre")],
                ingredients=self._ingredients(conn),
            )
            for year, month in months:
                for row in conn.execute("SELECT * FROM daily_menu WHERE mes = ? AND año = ?", (month, year)):
                    entry = self._day(row, meals)
                    if entry:
                        snap.menu[entry.day] = entry
            return snap

    def meals(self) -> list[Meal]:
        with self.lock, self._conn() as conn:
            return list(self._load_meals(conn).values())

    def categories(self) -> list[Category]:
        with self.lock, self._conn() as conn:
            return [Category(r["id"], r["nombre"]) for r in conn.execute("SELECT id, nombre FROM categories ORDER BY nombre")]

    def ingredients(self) -> list[Ingredient]:
        with self.lock, self._conn() as conn:
            return self._ingredients(conn)

    def menu(self, year: int, month: int) -> list[DayMenu]:
        return list(self.snapshot([(year, month)]).menu.values())

    def is_empty(self) -> bool:
        with self.lock, self._conn() as conn:
            return not any(conn.execute(f"SELECT 1 FROM {t} LIMIT 1").fetchone() for t in ("meals", "daily_menu", "ingredients"))

    # Categories and ingredients -------------------------------------------------------------------------------

    def _insert_named(self, table: str, nombre: str, kind: str) -> tuple[int, str]:
        nombre = nombre.strip()
        if not nombre:
            raise StoreError("El nombre no puede estar vacío")
        with self.lock, self._conn() as conn:
            try:
                cur = conn.execute(f"INSERT INTO {table} (nombre) VALUES (?)", (nombre,))
            except sqlite3.IntegrityError:
                raise StoreError(f"{kind} '{nombre}' ya existe") from None
            conn.commit()
            return cur.lastrowid, nombre

    def create_category(self, nombre: str) -> Category:
        return Category(*self._insert_named("categories", nombre, "Categoría"))

    def delete_category(self, category_id: int) -> None:
        with self.lock, self._conn() as conn:
            if conn.execute("DELETE FROM categories WHERE id = ?", (category_id,)).rowcount == 0:
                raise StoreError("Categoría no encontrada")
            conn.commit()

    def create_ingredient(self, nombre: str) -> Ingredient:
        return Ingredient(*self._insert_named("ingredients", nombre, "Ingrediente"))

    def rename_ingredient(self, ingredient_id: int, nombre: str) -> Ingredient:
        nombre = nombre.strip()
        if not nombre:
            raise StoreError("El nombre no puede estar vacío")
        with self.lock, self._conn() as conn:
            if not conn.execute("SELECT 1 FROM ingredients WHERE id = ?", (ingredient_id,)).fetchone():
                raise StoreError("Ingrediente no encontrado")
            try:
                conn.execute("UPDATE ingredients SET nombre = ? WHERE id = ?", (nombre, ingredient_id))
            except sqlite3.IntegrityError:
                raise StoreError(f"Ingrediente '{nombre}' ya existe") from None
            self._enqueue(conn, self._slots_using_ingredient(conn, ingredient_id))
            conn.commit()
            return Ingredient(ingredient_id, nombre)

    def delete_ingredient(self, ingredient_id: int) -> None:
        """Also removes it from every dish that uses it (the foreign key cascades)."""
        with self.lock, self._conn() as conn:
            slots = self._slots_using_ingredient(conn, ingredient_id)
            if conn.execute("DELETE FROM ingredients WHERE id = ?", (ingredient_id,)).rowcount == 0:
                raise StoreError("Ingrediente no encontrado")
            self._enqueue(conn, slots)
            conn.commit()

    # Dishes ---------------------------------------------------------------------------------------------------

    @staticmethod
    def _check_ids(conn, table: str, ids: list[int], what: str) -> None:
        if not ids:
            return
        marks = ",".join("?" for _ in ids)
        found = {r["id"] for r in conn.execute(f"SELECT id FROM {table} WHERE id IN ({marks})", ids)}
        missing = sorted(set(ids) - found)
        if missing:
            raise StoreError(f"{what} inexistentes: {missing}")

    def _write_children(
        self, conn, meal_id: int, category_ids, ingredients, steps
    ) -> None:
        """Replace the categories, ingredients and steps given (None leaves that part as it is)."""
        if category_ids is not None:
            self._check_ids(conn, "categories", list(category_ids), "Categorías")
            conn.execute("DELETE FROM meal_categories WHERE meal_id = ?", (meal_id,))
            for cid in dict.fromkeys(category_ids):
                conn.execute("INSERT INTO meal_categories (meal_id, category_id) VALUES (?, ?)", (meal_id, cid))
        if ingredients is not None:
            wanted: dict[int, str | None] = {}
            for entry in ingredients:
                if entry.get("ingredient_id"):
                    wanted[entry["ingredient_id"]] = _merge_specs(wanted.get(entry["ingredient_id"]), entry.get("spec"))
            self._check_ids(conn, "ingredients", list(wanted), "Ingredientes")
            conn.execute("DELETE FROM meal_ingredients WHERE meal_id = ?", (meal_id,))
            for iid, spec in wanted.items():
                conn.execute("INSERT INTO meal_ingredients (meal_id, ingredient_id, spec) VALUES (?, ?, ?)", (meal_id, iid, spec))
        if steps is not None:
            conn.execute("DELETE FROM meal_steps WHERE meal_id = ?", (meal_id,))
            for n, text in enumerate((s.strip() for s in steps if s and s.strip()), start=1):
                conn.execute("INSERT INTO meal_steps (meal_id, step_order, texto) VALUES (?, ?, ?)", (meal_id, n, text))

    def create_meal(self, nombre: str, category_ids=None, ingredients=None, steps=None) -> Meal:
        nombre = nombre.strip()
        if not nombre:
            raise StoreError("El plato necesita un nombre")
        with self.lock, self._conn() as conn:
            try:
                meal_id = conn.execute("INSERT INTO meals (nombre) VALUES (?)", (nombre,)).lastrowid
                self._write_children(conn, meal_id, category_ids or [], ingredients or [], steps or [])
            except StoreError:
                conn.rollback()
                raise
            conn.commit()
            return self._load_meals(conn)[meal_id]

    def update_meal(self, meal_id: int, *, nombre=None, category_ids=None, ingredients=None, steps=None) -> Meal:
        """Only the fields given change; the calendar events of the days that use the dish are refreshed."""
        with self.lock, self._conn() as conn:
            if not conn.execute("SELECT 1 FROM meals WHERE id = ?", (meal_id,)).fetchone():
                raise StoreError("Comida no encontrada")
            try:
                if nombre is not None:
                    if not nombre.strip():
                        raise StoreError("El plato necesita un nombre")
                    conn.execute("UPDATE meals SET nombre = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", (nombre.strip(), meal_id))
                self._write_children(conn, meal_id, category_ids, ingredients, steps)
            except StoreError:
                conn.rollback()
                raise
            self._enqueue(conn, self._slots_using_meal(conn, meal_id))
            conn.commit()
            return self._load_meals(conn)[meal_id]

    def delete_meal(self, meal_id: int) -> None:
        with self.lock, self._conn() as conn:
            slots = self._slots_using_meal(conn, meal_id)  # before the delete: the days forget the dish afterwards
            if conn.execute("DELETE FROM meals WHERE id = ?", (meal_id,)).rowcount == 0:
                raise StoreError("Comida no encontrada")
            self._enqueue(conn, slots)
            conn.commit()

    # Menu -----------------------------------------------------------------------------------------------------

    @staticmethod
    def _ids_of(conn, day: date) -> tuple[int | None, int | None]:
        row = conn.execute("SELECT meal_lunch_id, meal_dinner_id FROM daily_menu WHERE mes = ? AND año = ? AND dia = ?", (day.month, day.year, day.day)).fetchone()
        return (row["meal_lunch_id"], row["meal_dinner_id"]) if row else (None, None)

    def _put_day(self, conn, day: date, lunch: int | None, dinner: int | None) -> None:
        conn.execute(
            """INSERT INTO daily_menu (mes, año, dia, meal_lunch_id, meal_dinner_id) VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(mes, año, dia) DO UPDATE SET meal_lunch_id = excluded.meal_lunch_id,
               meal_dinner_id = excluded.meal_dinner_id, updated_at = CURRENT_TIMESTAMP""",
            (day.month, day.year, day.day, lunch, dinner),
        )
        self._enqueue(conn, self._slots_of_day(day.month, day.year, day.day))

    def _day_entry(self, conn, day: date) -> DayMenu:
        meals = self._load_meals(conn)
        row = conn.execute("SELECT * FROM daily_menu WHERE mes = ? AND año = ? AND dia = ?", (day.month, day.year, day.day)).fetchone()
        return self._day(row, meals)

    def set_slot(self, day: date, slot: str, meal_id: int | None) -> DayMenu:
        """Put a dish (or None to clear) in the lunch or dinner of a day, keeping the other slot."""
        if slot not in SLOT_COLUMN:
            raise ValueError(f"unknown slot {slot!r}")
        with self.lock, self._conn() as conn:
            if meal_id is not None and not conn.execute("SELECT 1 FROM meals WHERE id = ?", (meal_id,)).fetchone():
                raise StoreError(f"Comida no encontrada: {meal_id}")
            lunch, dinner = self._ids_of(conn, day)
            lunch, dinner = (meal_id, dinner) if slot == LUNCH else (lunch, meal_id)
            self._put_day(conn, day, lunch, dinner)
            conn.commit()
            return self._day_entry(conn, day)

    def swap_slots(self, src_day: date, src_slot: str, dst_day: date, dst_slot: str) -> None:
        """Swap the dishes of two slots; with an empty destination this is a move. One transaction: all or nothing."""
        for slot in (src_slot, dst_slot):
            if slot not in SLOT_COLUMN:
                raise ValueError(f"unknown slot {slot!r}")
        if (src_day, src_slot) == (dst_day, dst_slot):
            return
        with self.lock, self._conn() as conn:
            ids = {src_day: list(self._ids_of(conn, src_day))}
            ids.setdefault(dst_day, list(self._ids_of(conn, dst_day)))
            index = {LUNCH: 0, DINNER: 1}
            a, b = ids[src_day][index[src_slot]], ids[dst_day][index[dst_slot]]
            if a is None and b is None:
                return
            ids[src_day][index[src_slot]] = b
            ids[dst_day][index[dst_slot]] = a
            for day, (lunch, dinner) in ids.items():
                self._put_day(conn, day, lunch, dinner)
            conn.commit()

    # Import ---------------------------------------------------------------------------------------------------

    def import_database(self, source: Path, *, replace: bool) -> dict[str, int]:
        """Copy a HomeAPI database file over this one (tables, ids and the Google Calendar mapping included)."""
        if not source.is_file():
            raise StoreError(f"No encuentro el fichero {source}")
        with self.lock:
            if not replace and not self.is_empty():
                raise StoreError("Ya hay datos. Usa reemplazar para sustituirlos por los del fichero.")
            try:
                with closing(sqlite3.connect(f"file:{source.as_posix()}?mode=ro", uri=True)) as src:
                    tables = {r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
                    if not REQUIRED_TABLES <= tables:
                        raise StoreError(f"No es una base de datos de HomeAPI: faltan {sorted(REQUIRED_TABLES - tables)}")
                    if src.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                        raise StoreError("El fichero está dañado (integrity_check)")
                    with closing(sqlite3.connect(self.path)) as dst:
                        src.backup(dst)
                        dst.executescript(SCHEMA)  # tables the source lacks (an older HomeAPI)
                        dst.commit()
            except sqlite3.DatabaseError as err:
                raise StoreError(f"No he podido leer el fichero: {err}") from err
            with self._conn() as conn:
                return {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("meals", "categories", "ingredients", "daily_menu", "calendar_events")}


_METHODS = (
    "snapshot", "meals", "categories", "ingredients", "menu", "is_empty",
    "create_category", "delete_category", "create_ingredient", "rename_ingredient", "delete_ingredient",
    "create_meal", "update_meal", "delete_meal", "set_ingredient_image", "set_item_image", "item_images", "set_slot", "swap_slots", "import_database",
)


class Store:
    """The async face of `_Db`: each method runs in a worker thread."""

    def __init__(self, path: Path) -> None:
        self._db = _Db(Path(path))

    @property
    def path(self) -> Path:
        return self._db.path

    @property
    def raw(self) -> _Db:
        """The synchronous database, for code that already runs in a worker thread (the calendar sync)."""
        return self._db

    @property
    def calendar_enabled(self) -> bool:
        return self._db.calendar_enabled

    @calendar_enabled.setter
    def calendar_enabled(self, value: bool) -> None:
        self._db.calendar_enabled = value


def _asyncify(name: str):
    async def run(self: Store, *args: Any, **kwargs: Any):
        return await asyncio.to_thread(getattr(self._db, name), *args, **kwargs)

    run.__name__ = name
    return run


for _name in _METHODS:
    setattr(Store, _name, _asyncify(_name))
