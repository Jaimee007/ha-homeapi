import shutil
import sqlite3
from datetime import date
from pathlib import Path

import pytest
from logic.models import DINNER, LUNCH
from logic.store import Store, StoreError, path_inside

DAY = date(2026, 12, 14)


@pytest.fixture
def store(tmp_path):
    return Store(tmp_path / "homeapi" / "menu.db")


async def _with_dishes(store):
    cat = await store.create_category("Pasta")
    egg = await store.create_ingredient("Huevos")
    flour = await store.create_ingredient("Harina")
    a = await store.create_meal("Tortilla", [cat.id], [{"ingredient_id": egg.id, "spec": "4"}], ["Batir", "Cuajar"])
    b = await store.create_meal("Crepes", [], [{"ingredient_id": egg.id, "spec": "2"}, {"ingredient_id": flour.id, "spec": "200 g"}])
    return cat, egg, flour, a, b


async def test_the_database_folder_and_schema_are_created(store):
    assert store.path.is_file()
    assert await store.is_empty()


async def test_create_and_read_a_dish_with_everything(store):
    cat, egg, _, a, _ = await _with_dishes(store)
    assert a.nombre == "Tortilla" and a.category_ids == [cat.id] and a.steps == ("Batir", "Cuajar")
    assert [(i.nombre, i.spec) for i in a.ingredients] == [("Huevos", "4")]
    assert [m.nombre for m in await store.meals()] == ["Crepes", "Tortilla"]  # by name


async def test_unknown_ids_and_empty_names_are_refused_and_write_nothing(store):
    with pytest.raises(StoreError, match="Categorías inexistentes"):
        await store.create_meal("X", [99])
    with pytest.raises(StoreError, match="Ingredientes inexistentes"):
        await store.create_meal("X", [], [{"ingredient_id": 99, "spec": ""}])
    with pytest.raises(StoreError, match="nombre"):
        await store.create_meal("   ")
    assert await store.meals() == []  # the half-written dish was rolled back


async def test_duplicate_names_are_refused_with_the_api_wording(store):
    await store.create_ingredient("Sal")
    with pytest.raises(StoreError, match="ya existe"):
        await store.create_ingredient("Sal")
    with pytest.raises(StoreError, match="ya existe"):
        await store.create_category(await _only_category(store))


async def _only_category(store):
    await store.create_category("Carnes")
    return "Carnes"


async def test_update_changes_only_what_is_given(store):
    _, _, _, a, _ = await _with_dishes(store)
    renamed = await store.update_meal(a.id, nombre="Tortilla de patatas")
    assert renamed.nombre == "Tortilla de patatas" and renamed.steps == a.steps and renamed.category_ids == a.category_ids
    steps = await store.update_meal(a.id, steps=["Solo uno", " "])
    assert steps.steps == ("Solo uno",)
    cleared = await store.update_meal(a.id, ingredients=[])
    assert cleared.ingredients == ()


async def test_the_same_ingredient_twice_keeps_both_quantities_once(store):
    egg = await store.create_ingredient("Huevos")
    meal = await store.create_meal("X", [], [{"ingredient_id": egg.id, "spec": "2"}, {"ingredient_id": egg.id, "spec": "2"}, {"ingredient_id": egg.id, "spec": "3"}])
    assert [i.spec for i in meal.ingredients] == ["2 / 3"]


async def test_update_of_an_unknown_dish_and_delete_of_an_unknown_one(store):
    with pytest.raises(StoreError, match="Comida no encontrada"):
        await store.update_meal(99, nombre="x")
    with pytest.raises(StoreError, match="Comida no encontrada"):
        await store.delete_meal(99)


async def test_deleting_a_dish_empties_its_days(store):
    *_, a, b = await _with_dishes(store)
    await store.set_slot(DAY, LUNCH, a.id)
    await store.set_slot(DAY, DINNER, b.id)
    await store.delete_meal(a.id)
    entry = (await store.menu(2026, 12))[0]
    assert entry.lunch is None and entry.dinner.id == b.id


async def test_deleting_an_ingredient_takes_it_out_of_the_dishes(store):
    _, egg, _, a, b = await _with_dishes(store)
    await store.delete_ingredient(egg.id)
    meals = {m.id: m for m in await store.meals()}
    assert meals[a.id].ingredients == () and [i.nombre for i in meals[b.id].ingredients] == ["Harina"]
    with pytest.raises(StoreError, match="no encontrado"):
        await store.delete_ingredient(egg.id)


async def test_rename_ingredient_shows_in_the_dishes_and_refuses_a_taken_name(store):
    _, egg, flour, a, _ = await _with_dishes(store)
    await store.rename_ingredient(egg.id, "Huevos camperos")
    assert (await store.meals())[1].ingredients[0].nombre == "Huevos camperos"
    with pytest.raises(StoreError, match="ya existe"):
        await store.rename_ingredient(flour.id, "Huevos camperos")


async def test_item_images_are_kept_by_folded_name_and_can_be_removed(store):
    await store.set_item_image("Pilas", "batterie.png")
    await store.set_item_image("  PILAS ", "otra.png")  # same item: replaced, not duplicated
    assert await store.item_images() == {"pilas": "otra.png"}
    await store.set_item_image("pilas", None)
    assert await store.item_images() == {}
    with pytest.raises(StoreError):
        await store.set_item_image("Pilas", "../x.png")
    with pytest.raises(StoreError):
        await store.set_item_image("  ", "a.png")


async def test_set_slot_creates_the_day_then_keeps_the_other_slot(store):
    *_, a, b = await _with_dishes(store)
    first = await store.set_slot(DAY, LUNCH, a.id)
    assert first.lunch.id == a.id and first.dinner is None
    second = await store.set_slot(DAY, DINNER, b.id)
    assert second.lunch.id == a.id and second.dinner.id == b.id and len(await store.menu(2026, 12)) == 1
    cleared = await store.set_slot(DAY, LUNCH, None)
    assert cleared.lunch is None and cleared.dinner.id == b.id


async def test_set_slot_with_unknown_dish_or_slot(store):
    with pytest.raises(StoreError, match="Comida no encontrada"):
        await store.set_slot(DAY, LUNCH, 99)
    assert await store.menu(2026, 12) == []
    with pytest.raises(ValueError):
        await store.set_slot(DAY, "brunch", 1)


async def test_menu_is_filtered_by_month(store):
    *_, a, _ = await _with_dishes(store)
    await store.set_slot(DAY, LUNCH, a.id)
    await store.set_slot(date(2027, 1, 2), LUNCH, a.id)
    assert [e.day for e in await store.menu(2026, 12)] == [DAY]


async def test_move_and_swap(store):
    *_, a, b = await _with_dishes(store)
    other = date(2026, 12, 15)
    await store.set_slot(DAY, LUNCH, a.id)
    await store.swap_slots(DAY, LUNCH, other, DINNER)  # to an empty slot: a move
    snap = (await store.snapshot([(2026, 12)])).menu
    assert snap[DAY].lunch is None and snap[other].dinner.id == a.id
    await store.set_slot(DAY, LUNCH, b.id)
    await store.swap_slots(DAY, LUNCH, other, DINNER)  # both full: a swap, the rest of both days untouched
    snap = (await store.snapshot([(2026, 12)])).menu
    assert snap[DAY].lunch.id == a.id and snap[other].dinner.id == b.id
    await store.swap_slots(DAY, LUNCH, DAY, DINNER)  # inside one day
    assert (await store.menu(2026, 12))[0].dinner.id == a.id


async def test_swap_of_nothing_does_nothing(store):
    await store.swap_slots(DAY, LUNCH, DAY, LUNCH)
    await store.swap_slots(DAY, LUNCH, date(2026, 12, 15), LUNCH)
    assert await store.menu(2026, 12) == []


async def test_nothing_is_queued_for_google_until_the_calendar_is_on(store):
    *_, a, _ = await _with_dishes(store)
    await store.set_slot(DAY, LUNCH, a.id)
    assert _queue(store) == set()
    store.calendar_enabled = True
    await store.set_slot(DAY, LUNCH, None)
    assert _queue(store) == {(12, 2026, 14, "lunch"), (12, 2026, 14, "dinner")}


def _queue(store):
    with sqlite3.connect(store.path) as c:
        return set(c.execute("SELECT mes, año, dia, slot FROM calendar_sync_queue"))


async def test_changes_that_alter_an_event_queue_the_slots_they_touch(store):
    _, egg, _, a, b = await _with_dishes(store)
    await store.set_slot(DAY, LUNCH, a.id)
    await store.set_slot(date(2026, 12, 15), DINNER, a.id)
    store.calendar_enabled = True
    await store.update_meal(a.id, nombre="Otra")
    assert _queue(store) == {(12, 2026, 14, "lunch"), (12, 2026, 15, "dinner")}
    with sqlite3.connect(store.path) as c:
        c.execute("DELETE FROM calendar_sync_queue")
    await store.rename_ingredient(egg.id, "Huevos L")  # the dish uses it, so its days change
    assert (12, 2026, 14, "lunch") in _queue(store)
    with sqlite3.connect(store.path) as c:
        c.execute("DELETE FROM calendar_sync_queue")
    await store.delete_meal(a.id)  # the days forget the dish, but their events must still be refreshed
    assert _queue(store) == {(12, 2026, 14, "lunch"), (12, 2026, 15, "dinner")}


def _homeapi_db(path: Path) -> Path:
    """A database as HomeAPI left it: its own schema, ids that do not start at 1, one Google event."""
    from logic.store import SCHEMA

    with sqlite3.connect(path) as c:
        c.executescript(SCHEMA)
        c.execute("INSERT INTO categories (id, nombre) VALUES (5, 'Carnes')")
        c.execute("INSERT INTO ingredients (id, nombre) VALUES (7, 'Pollo')")
        c.execute("INSERT INTO meals (id, nombre) VALUES (9, 'Pollo asado')")
        c.execute("INSERT INTO meal_categories (meal_id, category_id) VALUES (9, 5)")
        c.execute("INSERT INTO meal_ingredients (meal_id, ingredient_id, spec) VALUES (9, 7, '1 kg')")
        c.execute("INSERT INTO meal_steps (meal_id, step_order, texto) VALUES (9, 1, 'Asar')")
        c.execute("INSERT INTO daily_menu (mes, año, dia, meal_lunch_id) VALUES (12, 2026, 14, 9)")
        c.execute("INSERT INTO calendar_events (mes, año, dia, slot, google_event_id, content_hash) VALUES (12, 2026, 14, 'lunch', 'g1', 'h')")
    return path


async def test_import_keeps_ids_and_the_calendar_mapping(store, tmp_path):
    source = _homeapi_db(tmp_path / "copia.db")
    counts = await store.import_database(source, replace=False)
    assert counts == {"meals": 1, "categories": 1, "ingredients": 1, "daily_menu": 1, "calendar_events": 1}
    meal = (await store.meals())[0]
    assert meal.id == 9 and meal.category_ids == [5] and meal.steps == ("Asar",) and meal.ingredients[0].spec == "1 kg"
    assert (await store.menu(2026, 12))[0].lunch.id == 9
    with sqlite3.connect(store.path) as c:
        assert c.execute("SELECT google_event_id FROM calendar_events").fetchone()[0] == "g1"
    new = await store.create_meal("Nuevo")
    assert new.id == 10  # numbering goes on after the imported ids, so none is reused


async def test_import_never_touches_the_source_and_refuses_to_overwrite_by_accident(store, tmp_path):
    source = _homeapi_db(tmp_path / "copia.db")
    before = source.read_bytes()
    await store.import_database(source, replace=False)
    assert source.read_bytes() == before
    with pytest.raises(StoreError, match="Ya hay datos"):
        await store.import_database(source, replace=False)
    assert (await store.import_database(source, replace=True))["meals"] == 1


async def test_import_refuses_a_file_that_is_not_a_homeapi_database(store, tmp_path):
    other = tmp_path / "otra.db"
    with sqlite3.connect(other) as c:
        c.execute("CREATE TABLE x (a)")
    with pytest.raises(StoreError, match="No es una base de datos de HomeAPI"):
        await store.import_database(other, replace=True)
    junk = tmp_path / "basura.db"
    junk.write_bytes(b"not a database at all" * 50)
    with pytest.raises(StoreError, match="No he podido leer"):
        await store.import_database(junk, replace=True)
    with pytest.raises(StoreError, match="No encuentro"):
        await store.import_database(tmp_path / "no_existe.db", replace=True)
    assert await store.is_empty()


REAL = Path.home() / "homeapi-datos" / "copia_para_ha.db"


@pytest.mark.skipif(not REAL.is_file(), reason="the real HomeAPI copy is only on the owner's PC")
async def test_the_real_copy_imports_with_the_numbers_of_the_api(store, tmp_path):
    copy = tmp_path / "real.db"
    shutil.copyfile(REAL, copy)
    counts = await store.import_database(copy, replace=False)
    assert counts == {"meals": 59, "categories": 7, "ingredients": 47, "daily_menu": 94, "calendar_events": 117}
    snap = await store.snapshot([(2026, 12)])
    assert len(snap.meals) == 59 and len(snap.menu) > 0


def test_the_import_path_must_stay_inside_the_config_folder(tmp_path):
    base = tmp_path / "config"
    (base / "homeapi").mkdir(parents=True)
    assert path_inside(base, "homeapi/copia.db") == (base / "homeapi" / "copia.db").resolve()
    assert path_inside(base, str(base / "homeapi" / "copia.db")) == (base / "homeapi" / "copia.db").resolve()
    for outside in ("../secret.db", str(tmp_path / "other.db"), "homeapi/../../x.db"):
        with pytest.raises(StoreError, match="fuera de la carpeta"):
            path_inside(base, outside)
