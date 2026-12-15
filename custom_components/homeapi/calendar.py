"""A calendar entity with one event per meal, so the menu shows in Home Assistant's own calendar."""

from __future__ import annotations

from datetime import datetime, time

from homeassistant.components.calendar import CalendarEntity, CalendarEvent
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from homeassistant.util import dt as dt_util

from .const import DINNER_END, DINNER_START, DOMAIN, LUNCH_END, LUNCH_START
from .coordinator import HomeApiCoordinator

_SLOTS = (("lunch", "Comida", LUNCH_START, LUNCH_END), ("dinner", "Cena", DINNER_START, DINNER_END))


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    async_add_entities([MenuCalendar(entry.runtime_data)])


def _at(day, t: time) -> datetime:
    return datetime.combine(day, t, tzinfo=dt_util.get_default_time_zone())


class MenuCalendar(CoordinatorEntity[HomeApiCoordinator], CalendarEntity):
    _attr_has_entity_name = False
    _attr_name = "HomeAPI menu"  # `calendar.homeapi_menu`
    _attr_icon = "mdi:calendar-week"

    def __init__(self, coordinator: HomeApiCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"{DOMAIN}_menu"
        self.entity_id = "calendar.homeapi_menu"  # pinned, not derived from the name

    def _events(self) -> list[CalendarEvent]:
        events = []
        for day, entry in sorted(self.coordinator.data.menu.items()):
            for slot, label, start, end in _SLOTS:
                meal = entry.slot(slot)
                if meal is not None:
                    events.append(
                        CalendarEvent(
                            start=_at(day, start),
                            end=_at(day, end),
                            summary=f"{label}: {meal.nombre}",
                            description=", ".join(i.nombre for i in meal.ingredients) or None,
                        )
                    )
        return events

    @property
    def event(self) -> CalendarEvent | None:
        now = dt_util.now()
        upcoming = [e for e in self._events() if e.end > now]
        return upcoming[0] if upcoming else None

    async def async_get_events(self, hass: HomeAssistant, start_date: datetime, end_date: datetime) -> list[CalendarEvent]:
        return [e for e in self._events() if e.start < end_date and e.end > start_date]
