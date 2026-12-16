"""Reads the menu of this week and the next, plus the dish, category and ingredient catalogs, from the local database."""

from __future__ import annotations

import logging

from homeassistant.core import HomeAssistant
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util

from .const import DOMAIN, REFRESH_INTERVAL
from .logic.menu import months_to_load
from .logic.models import Snapshot
from .logic.store import Store, StoreError

_LOGGER = logging.getLogger(__name__)


class HomeApiCoordinator(DataUpdateCoordinator[Snapshot]):
    def __init__(self, hass: HomeAssistant, store: Store) -> None:
        # The data only changes through this integration's own services, which refresh right after writing; the
        # interval just moves "today" forward at midnight and picks up a database replaced by hand.
        super().__init__(hass, _LOGGER, name=DOMAIN, update_interval=REFRESH_INTERVAL)
        self.store = store

    async def _async_update_data(self) -> Snapshot:
        try:
            return await self.store.snapshot(months_to_load(dt_util.now().date()))
        except (StoreError, OSError) as err:
            raise UpdateFailed(f"No puedo leer la base de datos del menú: {err}") from err
