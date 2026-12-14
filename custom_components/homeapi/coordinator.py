"""Polls the API for the menu of this week and the next, plus the meal and category catalogs."""

from __future__ import annotations

import logging

from homeassistant.core import HomeAssistant
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util

from .const import DOMAIN, REFRESH_INTERVAL
from .logic.client import ApiError, HomeApiClient
from .logic.menu import months_to_load
from .logic.models import Snapshot

_LOGGER = logging.getLogger(__name__)


class HomeApiCoordinator(DataUpdateCoordinator[Snapshot]):
    def __init__(self, hass: HomeAssistant, client: HomeApiClient) -> None:
        super().__init__(hass, _LOGGER, name=DOMAIN, update_interval=REFRESH_INTERVAL)
        self.client = client

    async def _async_update_data(self) -> Snapshot:
        try:
            snapshot = Snapshot(
                meals=await self.client.meals(),
                categories=await self.client.categories(),
                ingredients=await self.client.ingredients(),
            )
            for year, month in months_to_load(dt_util.now().date()):
                for entry in await self.client.menu(year, month):
                    snapshot.menu[entry.day] = entry
        except ApiError as err:
            raise UpdateFailed(f"HomeAPI no responde: {err}") from err
        return snapshot
