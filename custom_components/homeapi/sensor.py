"""Sensors: today's and tomorrow's meals, counts, and the data sensor the card draws from."""

from __future__ import annotations

from datetime import date, timedelta

from homeassistant.components.sensor import SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .coordinator import HomeApiCoordinator
from .logic.menu import meal_on, name_or_none
from .logic.models import DINNER, LUNCH
from .logic.serialize import snapshot_attributes


# unique-id key -> object id of the entity id (`sensor.<object id>`). They match what the names used to generate.
ENTITY_IDS = {
    "comida_hoy": "homeapi_comida_de_hoy",
    "cena_hoy": "homeapi_cena_de_hoy",
    "comida_manana": "homeapi_comida_de_manana",
    "cena_manana": "homeapi_cena_de_manana",
    "platos": "homeapi_platos",
    "categorias": "homeapi_categorias",
    "datos": "homeapi_datos",
}


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    coordinator: HomeApiCoordinator = entry.runtime_data
    async_add_entities(
        [
            MealSensor(coordinator, "comida_hoy", "Comida de hoy", LUNCH, 0, "mdi:food"),
            MealSensor(coordinator, "cena_hoy", "Cena de hoy", DINNER, 0, "mdi:food-variant"),
            MealSensor(coordinator, "comida_manana", "Comida de mañana", LUNCH, 1, "mdi:food"),
            MealSensor(coordinator, "cena_manana", "Cena de mañana", DINNER, 1, "mdi:food-variant"),
            CountSensor(coordinator, "platos", "Platos", "mdi:silverware-fork-knife", lambda s: len(s.meals)),
            CountSensor(coordinator, "categorias", "Categorías", "mdi:tag-multiple", lambda s: len(s.categories)),
            DataSensor(coordinator),
        ]
    )


class _Base(CoordinatorEntity[HomeApiCoordinator], SensorEntity):
    # No device, so the name carries the prefix. The entity id is pinned below instead of being derived from the
    # (translatable, editable) name, so dashboards and automations can rely on it.
    _attr_has_entity_name = False

    def __init__(self, coordinator: HomeApiCoordinator, key: str, name: str, icon: str) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"{DOMAIN}_{key}"
        self._attr_name = f"HomeAPI {name}"
        self._attr_icon = icon
        self.entity_id = f"sensor.{ENTITY_IDS[key]}"


class MealSensor(_Base):
    def __init__(self, coordinator, key, name, slot, offset_days, icon) -> None:
        super().__init__(coordinator, key, name, icon)
        self._slot = slot
        self._offset = offset_days

    @property
    def native_value(self) -> str | None:
        day: date = dt_util.now().date() + timedelta(days=self._offset)
        return name_or_none(meal_on(self.coordinator.data.menu, day, self._slot))


class CountSensor(_Base):
    def __init__(self, coordinator, key, name, icon, count) -> None:
        super().__init__(coordinator, key, name, icon)
        self._count = count

    @property
    def native_value(self) -> int:
        return self._count(self.coordinator.data)


class DataSensor(_Base):
    """The two-week grid, the catalogs and the week summary, as attributes for the card (not recorded)."""

    _unrecorded_attributes = frozenset({"dias", "platos", "categorias", "ingredientes", "resumen"})

    def __init__(self, coordinator: HomeApiCoordinator) -> None:
        super().__init__(coordinator, "datos", "Datos", "mdi:calendar-week")

    @property
    def native_value(self) -> int:
        return len(self.coordinator.data.menu)

    @property
    def extra_state_attributes(self) -> dict:
        return snapshot_attributes(self.coordinator.data, dt_util.now().date())
