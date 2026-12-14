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
from .logic.client import ApiError, HomeApiClient
from .logic.models import slot_from_name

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
}


def _coordinator(hass: HomeAssistant) -> HomeApiCoordinator:
    """The loaded entry's coordinator, or a clear error when there is none."""
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is ConfigEntryState.LOADED:
            return entry.runtime_data
    raise HomeAssistantError(NOT_SET_UP)


async def _write(hass: HomeAssistant, call: ServiceCall) -> dict | None:
    """Run one service against the API, then refresh so the entities and the card show the change."""
    coordinator = _coordinator(hass)
    client, data = coordinator.client, call.data
    try:
        result = await _dispatch(client, call.service, data)
    except (ApiError, ValueError) as err:
        # The API's own text ("Comida no encontrada") reaches the user; the key is never in it.
        raise HomeAssistantError(str(err)) from err
    await coordinator.async_request_refresh()
    return result


async def _dispatch(client: HomeApiClient, service: str, data) -> dict | None:
    match service:
        case "asignar_plato":
            await client.set_slot(data["fecha"], data["momento"], data["plato_id"])
        case "quitar_plato":
            await client.set_slot(data["fecha"], data["momento"], None)
        case "crear_plato":
            meal = await client.create_meal(
                data["nombre"], data.get("categorias"), data.get("ingredientes"), data.get("pasos")
            )
            return {"plato_id": meal.id}
        case "editar_plato":
            await client.update_meal(
                data["plato_id"],
                nombre=data.get("nombre"),
                category_ids=data.get("categorias"),
                ingredients=data.get("ingredientes"),
                steps=data.get("pasos"),
            )
        case "borrar_plato":
            await client.delete_meal(data["plato_id"])
        case "crear_categoria":
            return {"categoria_id": (await client.create_category(data["nombre"])).id}
        case "borrar_categoria":
            await client.delete_category(data["categoria_id"])
        case "crear_ingrediente":
            return {"ingrediente_id": (await client.create_ingredient(data["nombre"])).id}
    return None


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
