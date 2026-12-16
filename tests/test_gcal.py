"""Google Calendar sync against a fake Google: no network, no credentials."""

import sqlite3
from datetime import date, datetime

import pytest
from logic.gcal import CalendarSettings, CalendarSync, CalendarUnavailable
from logic.models import DINNER, LUNCH
from logic.store import Store


class HttpError(Exception):
    def __init__(self, status):
        super().__init__(f"HTTP {status}")
        self.resp = type("Resp", (), {"status": status})()


class FakeEvents:
    def __init__(self):
        self.items, self.log, self.next_id = {}, [], 1
        self.fail_insert = None
        self.calendar_missing = False  # every call answers 404, as for a mistyped calendar id

    @staticmethod
    def _req(value):
        return type("Req", (), {"execute": lambda self: value})()

    def insert(self, calendarId, body):
        if self.calendar_missing:
            raise HttpError(404)
        if self.fail_insert:
            raise self.fail_insert
        event_id = f"evt{self.next_id}"
        self.next_id += 1
        self.items[event_id] = body
        self.log.append(("insert", event_id))
        return self._req({"id": event_id, **body})

    def update(self, calendarId, eventId, body):
        if self.calendar_missing or eventId not in self.items:
            raise HttpError(404)
        self.items[eventId] = body
        self.log.append(("update", eventId))
        return self._req({"id": eventId})

    def list(self, calendarId, privateExtendedProperty=(), maxResults=None):
        if self.calendar_missing:
            raise HttpError(404)
        wanted = dict(p.split("=", 1) for p in privateExtendedProperty)
        hits = [
            {"id": i, **b}
            for i, b in self.items.items()
            if all(b.get("extendedProperties", {}).get("private", {}).get(k) == v for k, v in wanted.items())
        ]
        return self._req({"items": hits})

    def delete(self, calendarId, eventId):
        if eventId not in self.items:
            raise HttpError(404)
        del self.items[eventId]
        self.log.append(("delete", eventId))
        return self._req({})


class FakeService:
    def __init__(self):
        self._events = FakeEvents()

    def events(self):
        return self._events

    @property
    def items(self):
        return self._events.items


@pytest.fixture
def env(tmp_path):
    store = Store(tmp_path / "menu.db")
    store.calendar_enabled = True
    service = FakeService()
    sync = CalendarSync(store, CalendarSettings(enabled=True, calendar_id="cal@group"), lambda: service)
    return store, sync, service


def pending(store):
    with sqlite3.connect(store.path) as conn:
        return conn.execute("SELECT COUNT(*) FROM calendar_sync_queue").fetchone()[0]


async def drain(sync):
    import asyncio
    return await asyncio.to_thread(sync.drain_queue)


async def test_create_update_and_unchanged(env):
    store, sync, service = env
    meal = await store.create_meal("Lentejas", [], [], ["Cocer", "Servir"])
    await store.set_slot(date(2026, 3, 10), LUNCH, meal.id)
    assert pending(store) == 2  # both slots of the day are dirty
    assert await drain(sync) == {"created": 1, "noop": 1}
    assert pending(store) == 0
    event = next(iter(service.items.values()))
    assert event["summary"] == "Comida: Lentejas"
    assert datetime.fromisoformat(event["start"]["dateTime"]).strftime("%H:%M") == "14:00"
    assert "1. Cocer" in event["description"]
    assert event["extendedProperties"]["private"]["homeapi_date"] == "2026-03-10"

    await store.update_meal(meal.id, nombre="Lentejas con chorizo")
    assert await drain(sync) == {"updated": 1}  # only the slot that shows the dish is dirty
    assert next(iter(service.items.values()))["summary"] == "Comida: Lentejas con chorizo"

    sync.enqueue_month(3, 2026)
    assert (await drain(sync))["unchanged"] == 1  # nothing changed: Google is not called


async def test_clearing_a_slot_deletes_the_event(env):
    store, sync, service = env
    meal = await store.create_meal("Sopa")
    day = date(2026, 3, 11)
    await store.set_slot(day, LUNCH, meal.id)
    await store.set_slot(day, DINNER, meal.id)
    await drain(sync)
    assert len(service.items) == 2
    await store.set_slot(day, DINNER, None)
    assert (await drain(sync))["deleted"] == 1
    assert len(service.items) == 1


async def test_deleting_a_meal_leaves_no_orphan_events(env):
    store, sync, service = env
    meal = await store.create_meal("Tortilla")
    await store.set_slot(date(2026, 3, 12), LUNCH, meal.id)
    await store.set_slot(date(2026, 3, 13), DINNER, meal.id)
    await drain(sync)
    assert len(service.items) == 2
    await store.delete_meal(meal.id)  # ON DELETE SET NULL erases the link: the slots must be read before
    await drain(sync)
    assert service.items == {}


async def test_deleting_an_ingredient_refreshes_the_events(env):
    store, sync, service = env
    egg = await store.create_ingredient("Huevos")
    meal = await store.create_meal("Revuelto", [], [{"ingredient_id": egg.id, "spec": "3"}])
    await store.set_slot(date(2026, 3, 14), LUNCH, meal.id)
    await drain(sync)
    assert "Huevos" in next(iter(service.items.values()))["description"]
    await store.delete_ingredient(egg.id)
    await drain(sync)
    assert "Huevos" not in next(iter(service.items.values()))["description"]


async def test_a_date_that_does_not_exist_publishes_nothing(env):
    store, sync, service = env
    meal = await store.create_meal("Paella")
    with sqlite3.connect(store.path) as conn:  # 31/02 is storable, though not through the services
        conn.execute("INSERT INTO daily_menu (mes, año, dia, meal_lunch_id) VALUES (2, 2026, 31, ?)", (meal.id,))
    sync.enqueue_month(2, 2026)
    await drain(sync)
    assert service.items == {} and pending(store) == 0


async def test_an_event_deleted_in_google_is_recreated(env):
    store, sync, service = env
    meal = await store.create_meal("Merluza")
    await store.set_slot(date(2026, 3, 15), LUNCH, meal.id)
    await drain(sync)
    service.items.clear()  # deleted by hand in the Google UI
    await store.update_meal(meal.id, nombre="Merluza al horno")
    assert (await drain(sync))["created"] == 1
    assert len(service.items) == 1


async def test_a_failure_is_retried_with_backoff(env):
    store, sync, service = env
    meal = await store.create_meal("Guiso")
    await store.set_slot(date(2026, 3, 16), LUNCH, meal.id)
    service._events.fail_insert = RuntimeError("Google is down")
    assert (await drain(sync))["failed"] == 1
    with sqlite3.connect(store.path) as conn:
        attempts, error = conn.execute("SELECT attempts, last_error FROM calendar_sync_queue WHERE last_error IS NOT NULL").fetchone()
        assert attempts == 1 and "Google is down" in error
        assert await drain(sync) == {}  # backoff: not due yet
        service._events.fail_insert = None
        conn.execute("UPDATE calendar_sync_queue SET next_attempt_at = CURRENT_TIMESTAMP")
    assert (await drain(sync))["created"] == 1


async def test_an_entry_is_dropped_after_six_attempts(env):
    store, sync, service = env
    meal = await store.create_meal("Cocido")
    await store.set_slot(date(2026, 3, 17), LUNCH, meal.id)
    service._events.fail_insert = RuntimeError("boom")
    for _ in range(6):
        with sqlite3.connect(store.path) as conn:
            conn.execute("UPDATE calendar_sync_queue SET next_attempt_at = CURRENT_TIMESTAMP")
        await drain(sync)
    assert pending(store) == 0  # the empty dinner slot was done at once; the lunch one gave up and was dropped
    assert sync.status()["fallos"] == []


async def test_the_queue_stays_empty_while_the_sync_is_off(tmp_path):
    store = Store(tmp_path / "menu.db")
    meal = await store.create_meal("Ensalada")
    await store.set_slot(date(2026, 3, 18), LUNCH, meal.id)
    assert pending(store) == 0


async def test_missing_credentials_stop_the_batch_without_burning_retries(tmp_path):
    store = Store(tmp_path / "menu.db")
    store.calendar_enabled = True

    def broken():
        raise CalendarUnavailable("no file")

    sync = CalendarSync(store, CalendarSettings(enabled=True, calendar_id="c"), broken)
    meal = await store.create_meal("Arroz")
    await store.set_slot(date(2026, 3, 19), LUNCH, meal.id)
    with pytest.raises(CalendarUnavailable):
        await drain(sync)
    with sqlite3.connect(store.path) as conn:
        assert conn.execute("SELECT MAX(attempts) FROM calendar_sync_queue").fetchone()[0] == 0


async def test_the_imported_mapping_keeps_updating_the_same_event(env, tmp_path):
    store, sync, service = env
    meal = await store.create_meal("Pasta")
    await store.set_slot(date(2026, 3, 20), LUNCH, meal.id)
    await drain(sync)
    other = Store(tmp_path / "other.db")
    other.calendar_enabled = True
    await other.import_database(store.path, replace=True)
    sync2 = CalendarSync(other, sync.settings, lambda: service)
    await other.update_meal(meal.id, nombre="Pasta fresca")
    await drain_for(sync2)
    assert [op for op, _ in service._events.log] == ["insert", "update"]  # updated, not duplicated


async def drain_for(sync):
    return await drain(sync)


async def test_a_mistyped_calendar_id_does_not_forget_the_published_events(env):
    store, sync, service = env
    meal = await store.create_meal("Pasta")
    await store.set_slot(date(2026, 3, 21), LUNCH, meal.id)
    await drain(sync)
    mapped = sqlite3.connect(store.path).execute("SELECT COUNT(*) FROM calendar_events").fetchone()[0]
    service._events.calendar_missing = True  # a 404 for everything: not "somebody deleted the event"
    await store.update_meal(meal.id, nombre="Pasta fresca")
    with pytest.raises(CalendarUnavailable, match="no existe"):
        await drain(sync)
    with sqlite3.connect(store.path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM calendar_events").fetchone()[0] == mapped  # the mapping survives
        assert conn.execute("SELECT MAX(attempts) FROM calendar_sync_queue").fetchone()[0] == 0
    service._events.calendar_missing = False
    assert (await drain(sync))["updated"] == 1  # fixed id: the same event is updated, nothing duplicated
    assert len(service.items) == 1


async def test_a_lost_mapping_adopts_the_event_already_in_google(env):
    store, sync, service = env
    meal = await store.create_meal("Arroz")
    await store.set_slot(date(2026, 3, 22), LUNCH, meal.id)
    await drain(sync)
    with sqlite3.connect(store.path) as conn:  # the mapping is lost, the event stays in Google
        conn.execute("DELETE FROM calendar_events")
    await store.update_meal(meal.id, nombre="Arroz con pollo")
    assert (await drain(sync))["updated"] == 1
    assert len(service.items) == 1 and next(iter(service.items.values()))["summary"] == "Comida: Arroz con pollo"
    assert sqlite3.connect(store.path).execute("SELECT COUNT(*) FROM calendar_events").fetchone()[0] == 1


def test_a_trailing_dot_or_space_in_the_calendar_id_is_ignored():
    settings = CalendarSettings(enabled=True, calendar_id=" abc@group.calendar.google.com. ")
    assert settings.calendar_id == "abc@group.calendar.google.com" and settings.active
    assert not CalendarSettings(enabled=True, calendar_id=" . ").active


def test_settings_and_description():
    assert not CalendarSettings(enabled=True).active and CalendarSettings(enabled=True, calendar_id="x").active
    assert CalendarSettings().slot_window(2, 2026, 31, LUNCH) is None
    start, end = CalendarSettings().slot_window(3, 2026, 1, DINNER)
    assert (start.hour, (end - start).seconds) == (21, 3600)
