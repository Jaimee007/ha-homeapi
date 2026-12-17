"""HomeAPI: the weekly meal menu API as a Home Assistant integration.

Home Assistant glue only. The database and every decision live in `logic/` (pure Python, tested with pytest).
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
from homeassistant.helpers.typing import ConfigType
from homeassistant.util import dt as dt_util

from .const import DB_FILE, DOMAIN
from .calendar_sync import CalendarWorker
from .coordinator import HomeApiCoordinator
from .image_service import download_images, images_for, search_images, set_image, set_item_image
from .logic.bring import plan_bring
from .logic.store import Store, StoreError, path_inside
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
    "importar_base_de_datos": vol.Schema(
        {vol.Required("fichero"): cv.string, vol.Optional("reemplazar", default=False): cv.boolean}
    ),
    "sincronizar_calendario": vol.Schema(
        {vol.Optional("mes"): vol.All(vol.Coerce(int), vol.Range(min=1, max=12)), vol.Optional("ano"): vol.Coerce(int)}
    ),
    "estado_calendario": vol.Schema({}),
    "descargar_imagenes": vol.Schema({}),
    "imagenes_para": vol.Schema({vol.Required("nombres"): vol.All(cv.ensure_list, [cv.string])}),
    "asignar_imagen_articulo": vol.Schema({vol.Required("nombre"): cv.string, vol.Optional("imagen", default=""): cv.string}),
    "buscar_imagenes": vol.Schema({vol.Optional("texto", default=""): cv.string}),
    "asignar_imagen": vol.Schema({vol.Required("ingrediente_id"): vol.Coerce(int), vol.Optional("imagen", default=""): cv.string}),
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
    """Run one service against the database, then refresh so the entities and the card show the change."""
    coordinator = _coordinator(hass)
    if call.service == "importar_base_de_datos":
        return await _import_database(hass, coordinator, call.data["fichero"], call.data["reemplazar"])
    if call.service == "imagenes_para":
        return await images_for(hass, coordinator.store, call.data["nombres"])
    if call.service == "asignar_imagen_articulo":
        return await set_item_image(coordinator.store, call.data["nombre"], call.data["imagen"])
    if call.service == "buscar_imagenes":
        return await search_images(hass, call.data["texto"])
    if call.service == "descargar_imagenes":
        result = await download_images(hass, coordinator.store)
        await coordinator.async_refresh()
        return result
    if call.service == "asignar_imagen":
        result = await set_image(coordinator.store, call.data["ingrediente_id"], call.data["imagen"])
        await coordinator.async_refresh()
        return result
    if call.service in ("sincronizar_calendario", "estado_calendario"):
        return await _calendar_service(coordinator, call)
    if call.service == "enviar_a_bring":
        return await _send_to_bring(hass, coordinator, call.data["plato_ids"], call.data["entity_id"])
    try:
        result = await dispatch(coordinator.store, call.service, call.data)
    except (StoreError, ValueError) as err:
        # The store's own text ("Comida no encontrada") reaches the user.
        raise HomeAssistantError(str(err)) from err
    # `async_refresh`, not `async_request_refresh`: the latter is debounced (10 s cooldown), so a second change made
    # within 10 s of the first showed up on the card only after the cooldown.
    await coordinator.async_refresh()
    return result


async def _calendar_service(coordinator: HomeApiCoordinator, call: ServiceCall) -> dict:
    worker = coordinator.calendar
    if call.service == "estado_calendario":
        return await worker.status()
    if not worker.active:
        raise HomeAssistantError("Google Calendar está desactivado: actívalo en las opciones de la integración.")
    today = dt_util.now().date()
    queued = await worker.sync_month(call.data.get("mes", today.month), call.data.get("ano", today.year))
    return {"encolados": queued}


async def _import_database(hass: HomeAssistant, coordinator: HomeApiCoordinator, name: str, replace: bool) -> dict:
    """Bring in the database file of the old HomeAPI server. `name` is relative to the config folder, or absolute."""
    try:
        # Not `hass.config.is_allowed_path`: it only allows www/media, not the config folder itself.
        path = path_inside(Path(hass.config.path()), name)
        counts = await coordinator.store.import_database(path, replace=replace)
    except StoreError as err:
        raise HomeAssistantError(str(err)) from err
    await coordinator.async_refresh()
    return {"importado": counts}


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
    # Opening the database creates the folder and the tables, and touches the disk: keep it off the event loop.
    store = await hass.async_add_executor_job(Store, Path(hass.config.path(DB_FILE)))
    coordinator = HomeApiCoordinator(hass, store)
    await coordinator.async_config_entry_first_refresh()
    coordinator.calendar = CalendarWorker(hass, entry, store)
    coordinator.calendar.start()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_options_changed))
    return True


async def _options_changed(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    entry.runtime_data.calendar.stop()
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
