"""One-way publication of the menu to a Google Calendar (the DB is the source of truth).

Outbox pattern, as in the HomeAPI server this replaces: a store mutation records which (month, year, day, slot)
became dirty in `calendar_sync_queue`, in its own transaction. `CalendarSync.drain_queue` rereads the current state
of each dirty slot and decides whether to create, update or delete its event, so every retry is idempotent.

Pure Python: the Google client is injected (`service_factory`), tests use a fake, no network is touched here.
"""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any

from .models import DINNER, LUNCH, Meal
from .store import SLOT_COLUMN, Store

_LOGGER = logging.getLogger(__name__)

SLOTS = (LUNCH, DINNER)
SLOT_LABEL = {LUNCH: "Comida", DINNER: "Cena"}
SCOPES = ["https://www.googleapis.com/auth/calendar.events"]
MAX_ATTEMPTS = 6
BATCH_SIZE = 25


class CalendarUnavailable(RuntimeError):
    """The integration cannot talk to Google at all (missing library or credentials): not worth retrying per slot."""


@dataclass(frozen=True)
class CalendarSettings:
    enabled: bool = False
    calendar_id: str = ""
    credentials_file: str = ""
    timezone: str = "Europe/Madrid"
    lunch_time: time = time(14, 0)
    dinner_time: time = time(21, 0)
    lunch_minutes: int = 60
    dinner_minutes: int = 60

    def __post_init__(self) -> None:
        # A calendar id never has spaces or a trailing dot; both slip in when copying it from a sentence.
        object.__setattr__(self, "calendar_id", self.calendar_id.strip().rstrip(".").strip())

    @property
    def active(self) -> bool:
        return self.enabled and bool(self.calendar_id)

    def slot_window(self, mes: int, año: int, dia: int, slot: str) -> tuple[datetime, datetime] | None:
        """Start and end of a slot, or None when the date does not exist (the table accepts 31/02)."""
        try:
            day = date(año, mes, dia)
        except ValueError:
            return None
        start_time, minutes = (self.lunch_time, self.lunch_minutes) if slot == LUNCH else (self.dinner_time, self.dinner_minutes)
        start = datetime.combine(day, start_time)
        return start, start + timedelta(minutes=max(1, minutes))


def parse_time(text: str, default: time) -> time:
    try:
        hour, _, minute = str(text).strip().partition(":")
        return time(int(hour), int(minute or 0))
    except (TypeError, ValueError):
        return default


def describe_meal(meal: Meal) -> str:
    lines: list[str] = []
    if meal.ingredients:
        lines.append("Ingredientes:")
        lines += [f"- {i.nombre}" + (f" ({i.spec})" if i.spec else "") for i in meal.ingredients]
    if meal.steps:
        if lines:
            lines.append("")
        lines.append("Pasos:")
        lines += [f"{n}. {text}" for n, text in enumerate(meal.steps, 1)]
    if meal.categories:
        if lines:
            lines.append("")
        lines.append("Categorías: " + ", ".join(c.nombre for c in meal.categories))
    return "\n".join(lines)


def content_hash(event: dict[str, Any]) -> str:
    return hashlib.sha256(json.dumps(event, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def http_status(exc: Exception) -> int | None:
    status = getattr(getattr(exc, "resp", None), "status", None)
    try:
        return int(status) if status is not None else None
    except (TypeError, ValueError):
        return None


def service_from_file(path: str):
    """The real Google Calendar client. Imported lazily: the libraries are only needed when the sync is on."""
    try:
        from google.oauth2 import service_account
        from googleapiclient.discovery import build
    except ImportError as err:
        raise CalendarUnavailable("google-api-python-client y google-auth no están instalados") from err
    try:
        credentials = service_account.Credentials.from_service_account_file(path, scopes=SCOPES)
    except FileNotFoundError as err:
        raise CalendarUnavailable(f"No encuentro el fichero de la cuenta de servicio: {path}") from err
    except ValueError as err:
        raise CalendarUnavailable(f"El fichero de la cuenta de servicio no es válido: {err}") from err
    return build("calendar", "v3", credentials=credentials, cache_discovery=False)


class CalendarSync:
    """Synchronous (run it in a worker thread): reconciles the queue of a `Store` with Google."""

    def __init__(self, store: Store, settings: CalendarSettings, service_factory: Callable[[], Any] | None = None) -> None:
        self._db = store.raw
        self.settings = settings
        self._factory = service_factory or (lambda: service_from_file(settings.credentials_file))
        self._service = None

    @property
    def service(self):
        if self._service is None:
            self._service = self._factory()  # discovery does network I/O: build once
        return self._service

    # Desired state ----------------------------------------------------------------------------------------------

    def desired_event(self, mes: int, año: int, dia: int, slot: str) -> dict[str, Any] | None:
        window = self.settings.slot_window(mes, año, dia, slot)
        if window is None:
            return None
        with self._db.lock, self._db._conn() as conn:
            row = conn.execute(f"SELECT {SLOT_COLUMN[slot]} AS meal_id FROM daily_menu WHERE mes = ? AND año = ? AND dia = ?", (mes, año, dia)).fetchone()
            meal = self._db._load_meals(conn).get(row["meal_id"]) if row and row["meal_id"] else None
        if meal is None:
            return None
        start, end = window
        zone = self.settings.timezone
        return {
            "summary": f"{SLOT_LABEL[slot]}: {meal.nombre}",
            "description": describe_meal(meal),
            "start": {"dateTime": start.isoformat(), "timeZone": zone},
            "end": {"dateTime": end.isoformat(), "timeZone": zone},
            "extendedProperties": {
                "private": {"homeapi_slot": slot, "homeapi_date": f"{año:04d}-{mes:02d}-{dia:02d}", "homeapi_meal_id": str(meal.id)}
            },
        }

    # One slot ---------------------------------------------------------------------------------------------------

    def _stored(self, mes, año, dia, slot):
        with self._db.lock, self._db._conn() as conn:
            return conn.execute(
                "SELECT google_event_id, content_hash FROM calendar_events WHERE mes = ? AND año = ? AND dia = ? AND slot = ?",
                (mes, año, dia, slot),
            ).fetchone()

    def _write(self, sql: str, params: tuple) -> None:
        with self._db.lock, self._db._conn() as conn:
            conn.execute(sql, params)
            conn.commit()

    def sync_slot(self, mes: int, año: int, dia: int, slot: str) -> str:
        """Reconcile one slot. Returns 'created', 'updated', 'deleted', 'unchanged' or 'noop'."""
        service = self.service
        calendar_id = self.settings.calendar_id
        desired = self.desired_event(mes, año, dia, slot)
        stored = self._stored(mes, año, dia, slot)
        key = (mes, año, dia, slot)
        forget = "DELETE FROM calendar_events WHERE mes = ? AND año = ? AND dia = ? AND slot = ?"

        if desired is None:
            if not stored:
                return "noop"
            try:
                service.events().delete(calendarId=calendar_id, eventId=stored["google_event_id"]).execute()
            except Exception as err:  # an event that is already gone is the state we want
                if http_status(err) not in (404, 410):
                    raise
                self._require_calendar(service)  # ...unless it is the calendar that is missing
            self._write(forget, key)
            return "deleted"

        new_hash = content_hash(desired)
        if stored and stored["content_hash"] == new_hash:
            return "unchanged"
        if stored:
            try:
                service.events().update(calendarId=calendar_id, eventId=stored["google_event_id"], body=desired).execute()
                self._write(
                    "UPDATE calendar_events SET content_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE mes = ? AND año = ? AND dia = ? AND slot = ?",
                    (new_hash, *key),
                )
                return "updated"
            except Exception as err:
                if http_status(err) not in (404, 410):
                    raise
                # Somebody deleted it by hand: create it again instead of failing forever. But a 404 also means "no
                # such calendar" (a mistyped id): then forgetting the event would orphan it in Google.
                self._require_calendar(service)
                self._write(forget, key)
        adopted = self._adopt_existing(service, desired, mes, año, dia, slot, new_hash)
        if adopted:
            return "updated"
        created = service.events().insert(calendarId=calendar_id, body=desired).execute()
        self._write(
            """INSERT INTO calendar_events (mes, año, dia, slot, google_event_id, content_hash) VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(mes, año, dia, slot) DO UPDATE SET google_event_id = excluded.google_event_id,
               content_hash = excluded.content_hash, updated_at = CURRENT_TIMESTAMP""",
            (*key, created["id"], new_hash),
        )
        return "created"

    def _require_calendar(self, service) -> None:
        """Raise CalendarUnavailable when the calendar itself is not reachable (wrong id, not shared with the account)."""
        try:
            service.events().list(calendarId=self.settings.calendar_id, maxResults=1).execute()
        except Exception as err:
            if http_status(err) in (403, 404):
                raise CalendarUnavailable(
                    f"El calendario «{self.settings.calendar_id}» no existe o no está compartido con la cuenta de servicio"
                ) from err
            raise

    def _adopt_existing(self, service, desired: dict[str, Any], mes: int, año: int, dia: int, slot: str, new_hash: str) -> bool:
        """Before creating an event, look for one this slot already has in Google (found by the private properties the
        events carry): the local mapping can be lost, and a second event for the same slot would be a duplicate.
        Reuses the first one, deletes any extra, and records the mapping. False when there is none."""
        calendar_id = self.settings.calendar_id
        found = (
            service.events()
            .list(
                calendarId=calendar_id,
                privateExtendedProperty=[f"homeapi_date={año:04d}-{mes:02d}-{dia:02d}", f"homeapi_slot={slot}"],
                maxResults=10,
            )
            .execute()
            .get("items", [])
        )
        if not found:
            return False
        keep, extra = found[0], found[1:]
        service.events().update(calendarId=calendar_id, eventId=keep["id"], body=desired).execute()
        for item in extra:
            service.events().delete(calendarId=calendar_id, eventId=item["id"]).execute()
        self._write(
            """INSERT INTO calendar_events (mes, año, dia, slot, google_event_id, content_hash) VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(mes, año, dia, slot) DO UPDATE SET google_event_id = excluded.google_event_id,
               content_hash = excluded.content_hash, updated_at = CURRENT_TIMESTAMP""",
            (mes, año, dia, slot, keep["id"], new_hash),
        )
        return True

    # The queue --------------------------------------------------------------------------------------------------

    def _mark_done(self, entry_id: int) -> None:
        self._write("DELETE FROM calendar_sync_queue WHERE id = ?", (entry_id,))

    def _mark_failed(self, entry_id: int, attempts: int, error: str) -> None:
        attempts += 1
        if attempts >= MAX_ATTEMPTS:
            _LOGGER.error("Calendar sync gives up on queue entry %s after %s attempts: %s", entry_id, attempts, error)
            self._mark_done(entry_id)
            return
        delay = min(3600, 30 * 2 ** (attempts - 1))
        self._write(
            f"UPDATE calendar_sync_queue SET attempts = ?, last_error = ?, next_attempt_at = datetime(CURRENT_TIMESTAMP, '+{delay} seconds') WHERE id = ?",
            (attempts, error[:500], entry_id),
        )

    def drain_queue(self, limit: int = BATCH_SIZE) -> dict[str, int]:
        """Process every due entry. Returns a count per outcome."""
        with self._db.lock, self._db._conn() as conn:
            due = [
                tuple(r)
                for r in conn.execute(
                    "SELECT id, mes, año, dia, slot, attempts FROM calendar_sync_queue WHERE next_attempt_at <= CURRENT_TIMESTAMP ORDER BY next_attempt_at LIMIT ?",
                    (limit,),
                )
            ]
        counters: dict[str, int] = {}
        for entry_id, mes, año, dia, slot, attempts in due:
            try:
                outcome = self.sync_slot(mes, año, dia, slot)
                self._mark_done(entry_id)
            except CalendarUnavailable:
                raise  # a configuration problem: stop the batch instead of burning every entry's retries
            except Exception as err:
                _LOGGER.warning("Calendar sync failed for %s-%s-%s %s: %s", año, mes, dia, slot, err)
                self._mark_failed(entry_id, attempts, str(err))
                outcome = "failed"
            counters[outcome] = counters.get(outcome, 0) + 1
        return counters

    def enqueue_month(self, mes: int, año: int) -> int:
        """Queue every stored day of a month (initial backfill or fixing a divergence), plus days that only have an
        event left behind so those get cleaned up. Returns how many slots were queued."""
        with self._db.lock, self._db._conn() as conn:
            days = {r["dia"] for r in conn.execute("SELECT dia FROM daily_menu WHERE mes = ? AND año = ?", (mes, año))}
            days |= {r["dia"] for r in conn.execute("SELECT dia FROM calendar_events WHERE mes = ? AND año = ?", (mes, año))}
            self._db._enqueue_always(conn, {(mes, año, dia, slot) for dia in days for slot in SLOTS})
            conn.commit()
        return len(days) * len(SLOTS)

    def status(self) -> dict[str, Any]:
        with self._db.lock, self._db._conn() as conn:
            pending = conn.execute("SELECT COUNT(*) FROM calendar_sync_queue").fetchone()[0]
            published = conn.execute("SELECT COUNT(*) FROM calendar_events").fetchone()[0]
            failures = [
                dict(r)
                for r in conn.execute(
                    "SELECT mes, año, dia, slot, attempts, last_error FROM calendar_sync_queue WHERE last_error IS NOT NULL ORDER BY attempts DESC LIMIT 10"
                )
            ]
        return {"activo": self.settings.active, "pendientes": pending, "publicados": published, "fallos": failures}
