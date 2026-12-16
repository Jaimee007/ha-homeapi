"""HomeAPI: the weekly meal menu API as a Home Assistant integration.

Home Assistant glue only. The HTTP client and every decision live in `logic/` (pure Python, tested with pytest).
The integration is a config entry (config_flow.py). Services and the card are registered once in `async_setup`;
each service call finds the loaded entry, so reloading the entry never leaves a service pointing at a dead object.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

import voluptuous as vol

from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.typing import ConfigType

from .const import CONF_API_KEY, CONF_URL, DOMAIN
from .coordinator import HomeApiCoordinator
from .logic.bring import plan_bring
from .logic.client import ApiError, HomeApiClient
from .logic.models import slot_from_name
from .logic.service import dispatch

_LOGGER = logging.getLogger(__name__)

FRONTEND_URL = "/homeapi_frontend"
INTEGRATION_DIR = Path(__file__).parent
PLATFORMS = ["sensor", "calendar"]
NOT_SET_UP = "HomeAPI is not set up. Add it in Settings > Devices & services, or wait for it to finish loading."

# `vol.In({...})` with a dict only checks the keys and returns the key unchanged, so it must be mapped explicitly.
SLOT = vol.All(cv.string, slot_from_name)
INGREDIENT_ENTRY = vol.Schema({vol.Required("ingredient_id"): vol.Coerce(int), vol.Optional("spec", default=""): cv.string})
IDS = vol.All(cv.ensure_list, [vol.Coerce(int)])
STEPS = vol.All(cv.ensure_list, [cv.string])
INGREDIENTS = vol.All(cv.ensure_list, [INGREDIENT_ENTRY])

SERVICES: dict[str, vol.Schema] = {
    "asignar_plato": vol.Schema(
        {vol.Required("fecha"): cv.date, vol.Required("momento"): SLOT, vol.Required("plato_id"): vol.Coerce(int)}
    ),
    "quitar_plato": vol.Schema({vol.Required("fecha"): cv.date, vol.Required("momento"): SLOT}),
    "mover_plato": vol.Schema(
        {
            vol.Required("fecha"): cv.date,
            vol.Required("momento"): SLOT,
            vol.Required("fecha_destino"): cv.date,
            vol.Required("momento_destino"): SLOT,
        }
    ),
    "crear_plato": vol.Schema(
        {
            vol.Required("nombre"): vol.All(cv.string, vol.Length(min=1)),
            vol.Optional("categorias"): IDS,
            vol.Optional("ingredientes"): INGREDIENTS,
            vol.Optional("pasos"): STEPS,
        }
    ),
    "editar_plato": vol.Schema(
        {
            vol.Required("plato_id"): vol.Coerce(int),
            vol.Optional("nombre"): vol.All(cv.string, vol.Length(min=1)),
            vol.Optional("categorias"): IDS,
            vol.Optional("ingredientes"): INGREDIENTS,
            vol.Optional("pasos"): STEPS,
        }
    ),
    "borrar_plato": vol.Schema({vol.Required("plato_id"): vol.Coerce(int)}),
    "crear_categoria": vol.Schema({vol.Required("nombre"): vol.All(cv.string, vol.Length(min=1))}),
    "borrar_categoria": vol.Schema({vol.Required("categoria_id"): vol.Coerce(int)}),
    "crear_ingrediente": vol.Schema({vol.Required("nombre"): vol.All(cv.string, vol.Length(min=1))}),
    "editar_ingrediente": vol.Schema(
        {vol.Required("ingrediente_id"): vol.Coerce(int), vol.Required("nombre"): vol.All(cv.string, vol.Length(min=1))}
    ),
    "borrar_ingrediente": vol.Schema({vol.Required("ingrediente_id"): vol.Coerce(int)}),
    "enviar_a_bring": vol.Schema(
        {vol.Required("plato_ids"): vol.All(IDS, vol.Length(min=1)), vol.Required("entity_id"): cv.entity_id}
    ),
}


def _coordinator(hass: HomeAssistant) -> HomeApiCoordinator:
    """The loaded entry's coordinator, or a clear error when there is none."""
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is ConfigEntryState.LOADED:
            return entry.runtime_data
    raise HomeAssistantError(NOT_SET_UP)


async def _write(hass: HomeAssistant, call: ServiceCall) -> dict:
    """Run one service against the API, then refresh so the entities and the card show the change."""
    coordinator = _coordinator(hass)
    if call.service == "enviar_a_bring":
        return await _send_to_bring(hass, coordinator, call.data["plato_ids"], call.data["entity_id"])
    try:
        result = await dispatch(coordinator.client, call.service, call.data)
    except (ApiError, ValueError) as err:
        # The API's own text ("Comida no encontrada") reaches the user; the key is never in it.
        raise HomeAssistantError(str(err)) from err
    # `async_refresh`, not `async_request_refresh`: the latter is debounced (10 s cooldown), so a second change made
    # within 10 s of the first showed up on the card only after the cooldown.
    await coordinator.async_refresh()
    return result


async def _send_to_bring(hass: HomeAssistant, coordinator: HomeApiCoordinator, meal_ids: list[int], entity_id: str) -> dict:
    """Put the ingredients of the dishes on the Bring! list, which is a `todo` entity of Home Assistant's Bring! integration."""
    by_id = {m.id: m for m in coordinator.data.meals}
    missing = [i for i in meal_ids if i not in by_id]
    if missing:
        raise HomeAssistantError(f"Comida no encontrada: {missing[0]}")
    try:
        got = await hass.services.async_call(
            "todo", "get_items", {"entity_id": entity_id, "status": "needs_action"}, blocking=True, return_response=True
        )
        ops = plan_bring([by_id[i] for i in meal_ids], got[entity_id]["items"])
        for op in ops:
            if op.kind == "add":
                data = {"entity_id": entity_id, "item": op.name}
                if op.spec:
                    data["description"] = op.spec
                await hass.services.async_call("todo", "add_item", data, blocking=True)
            else:
                await hass.services.async_call(
                    "todo", "update_item", {"entity_id": entity_id, "item": op.uid or op.name, "description": op.spec}, blocking=True
                )
    except (KeyError, TypeError) as err:
        raise HomeAssistantError(f"{entity_id} no parece una lista de Bring!: {err!r}") from err
    return {"anadidos": [op.name for op in ops], "errores": []}


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    from homeassistant.core import SupportsResponse

    async def handler(call: ServiceCall):
        return await _write(hass, call)

    for name, schema in SERVICES.items():
        hass.services.async_register(DOMAIN, name, handler, schema=schema, supports_response=SupportsResponse.OPTIONAL)
    await _register_card(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    client = HomeApiClient(async_get_clientsession(hass), entry.data[CONF_URL], entry.data[CONF_API_KEY])
    coordinator = HomeApiCoordinator(hass, client)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


def _read_version() -> str:
    return json.loads((INTEGRATION_DIR / "manifest.json").read_text(encoding="utf-8")).get("version", "0")


async def _register_card(hass: HomeAssistant) -> None:
    """Serve the Lovelace card from this integration so no manual resource is needed."""
    version = await hass.async_add_executor_job(_read_version)
    await hass.http.async_register_static_paths(
        [StaticPathConfig(FRONTEND_URL, str(INTEGRATION_DIR / "frontend"), cache_headers=False)]
    )
    # The version in the query string busts the browser cache on every release.
    add_extra_js_url(hass, f"{FRONTEND_URL}/homeapi-card.js?v={version}")
