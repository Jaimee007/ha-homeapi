"""Home Assistant side of the Google Calendar publication: builds the sync from the entry options and drains its queue
on a timer, off the event loop. The decisions live in `logic/gcal.py`."""

from __future__ import annotations

import logging
from datetime import datetime, time
from pathlib import Path

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.event import async_track_time_interval

from .const import (
    DEFAULT_CREDENTIALS,
    OPT_CAL_CREDENTIALS,
    OPT_CAL_DINNER,
    OPT_CAL_ENABLED,
    OPT_CAL_ID,
    OPT_CAL_LUNCH,
    OPT_CAL_MINUTES,
    WORKER_INTERVAL,
)
from .logic.gcal import CalendarSettings, CalendarSync, CalendarUnavailable, parse_time
from .logic.store import Store

_LOGGER = logging.getLogger(__name__)


def settings_from_entry(hass: HomeAssistant, entry: ConfigEntry) -> CalendarSettings:
    o = entry.options
    minutes = int(o.get(OPT_CAL_MINUTES, 60))
    return CalendarSettings(
        enabled=bool(o.get(OPT_CAL_ENABLED, False)),
        calendar_id=str(o.get(OPT_CAL_ID, "")).strip(),
        credentials_file=hass.config.path(str(o.get(OPT_CAL_CREDENTIALS) or DEFAULT_CREDENTIALS)),
        timezone=hass.config.time_zone,
        lunch_time=parse_time(o.get(OPT_CAL_LUNCH, "14:00"), time(14, 0)),
        dinner_time=parse_time(o.get(OPT_CAL_DINNER, "21:00"), time(21, 0)),
        lunch_minutes=minutes,
        dinner_minutes=minutes,
    )


class CalendarWorker:
    """Owns the `CalendarSync` of an entry. Inert (no timer, nothing queued) unless the options enable it."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry, store: Store) -> None:
        self.hass = hass
        self.settings = settings_from_entry(hass, entry)
        self.sync = CalendarSync(store, self.settings)
        self._store = store
        self._unsub = None
        self._running = False
        self._blocked_until: datetime | None = None
        self.last_error: str | None = None

    @property
    def active(self) -> bool:
        return self.settings.active

    def start(self) -> None:
        self._store.calendar_enabled = self.active
        if not self.active:
            _LOGGER.debug("Google Calendar publication is off")
            return
        self._unsub = async_track_time_interval(self.hass, self._tick, WORKER_INTERVAL)
        _LOGGER.info("Google Calendar publication on (calendar %s)", self.settings.calendar_id)

    def stop(self) -> None:
        if self._unsub:
            self._unsub()
            self._unsub = None
        self._store.calendar_enabled = False

    async def _tick(self, _now: datetime) -> None:
        if self._running or (self._blocked_until and _now < self._blocked_until):
            return
        self._running = True
        try:
            await self.hass.async_add_executor_job(self.sync.drain_queue)
            self.last_error = None
        except CalendarUnavailable as err:
            # A configuration problem (missing file or library): nothing will work until it is fixed, so back off.
            self.last_error = str(err)
            _LOGGER.error("Google Calendar unavailable: %s", err)
            self._blocked_until = _now + 20 * WORKER_INTERVAL
        except Exception:  # noqa: BLE001 - a worker must not die on one bad batch
            _LOGGER.exception("Unexpected error draining the Google Calendar queue")
        finally:
            self._running = False

    async def sync_month(self, month: int, year: int) -> int:
        """Queue every day of a month and let the next tick publish it."""
        self._blocked_until = None
        return await self.hass.async_add_executor_job(self.sync.enqueue_month, month, year)

    async def status(self) -> dict:
        data = await self.hass.async_add_executor_job(self.sync.status)
        data["error"] = self.last_error
        return data
