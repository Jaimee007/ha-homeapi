"""Home Assistant side of the ingredient pictures: downloads Bring!'s catalog once into `www/homeapi/items/` (served as
`/local/homeapi/items/<file>`), keeps its index, and answers searches. The decisions live in `logic/images.py`."""

from __future__ import annotations

import json
from pathlib import Path

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .const import CATALOG_FILE, IMAGES_DIR
from .logic.images import download_catalog, fold, pick_images, search_catalog, suggest_image, valid_filename
from .logic.store import Store, StoreError


def _catalog_path(hass: HomeAssistant) -> Path:
    return Path(hass.config.path(CATALOG_FILE))


def _read_catalog(hass: HomeAssistant) -> list[dict[str, str]]:
    try:
        return json.loads(_catalog_path(hass).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []


def _own_files(hass: HomeAssistant, known: set[str]) -> list[dict[str, str]]:
    """Pictures the user dropped into the folder by hand: they are searchable by file name."""
    folder = Path(hass.config.path(IMAGES_DIR))
    if not folder.is_dir():
        return []
    return [
        {"imagen": f.name, "nombre": f.stem.replace("_", " ")}
        for f in sorted(folder.glob("*.png"))
        if f.name not in known and valid_filename(f.name)
    ]


def _full_catalog(hass: HomeAssistant) -> list[dict[str, str]]:
    catalog = _read_catalog(hass)
    return catalog + _own_files(hass, {e["imagen"] for e in catalog})


async def download_images(hass: HomeAssistant, store: Store) -> dict:
    """Download the catalog (once; it can be repeated to refresh), then give a picture to every ingredient without one
    whose name matches. Existing assignments are never overwritten."""
    session = async_get_clientsession(hass)
    folder = Path(hass.config.path(IMAGES_DIR))

    async def fetch(url: str) -> bytes | None:
        try:
            async with session.get(url, timeout=30) as resp:
                return await resp.read() if resp.status == 200 else None
        except Exception:  # noqa: BLE001 - a missing picture is not an error
            return None

    def save(name: str, data: bytes) -> None:
        (folder / name).write_bytes(data)

    await hass.async_add_executor_job(lambda: folder.mkdir(parents=True, exist_ok=True))
    try:
        result = await download_catalog(fetch, save)
    except ConnectionError as err:
        raise HomeAssistantError(str(err)) from err
    catalog = result["catalogo"]
    await hass.async_add_executor_job(
        lambda: (_catalog_path(hass).parent.mkdir(parents=True, exist_ok=True), _catalog_path(hass).write_text(json.dumps(catalog, ensure_ascii=False), encoding="utf-8"))
    )
    assigned = await auto_assign(hass, store)
    return {"descargadas": result["descargadas"], "asignadas": assigned}


async def auto_assign(hass: HomeAssistant, store: Store) -> int:
    catalog = _full_catalog(hass)
    count = 0
    for ingredient in await store.ingredients():
        if ingredient.imagen:
            continue
        match = suggest_image(ingredient.nombre, catalog)
        if match:
            await store.set_ingredient_image(ingredient.id, match)
            count += 1
    return count


async def set_image(store: Store, ingredient_id: int, image: str | None) -> dict:
    try:
        await store.set_ingredient_image(ingredient_id, image or None)
    except StoreError as err:
        raise HomeAssistantError(str(err)) from err
    return {}


async def search_images(hass: HomeAssistant, query: str) -> dict:
    catalog = await hass.async_add_executor_job(_full_catalog, hass)
    if not query.strip():  # no text: the whole catalog (a few hundred small entries), so the card can scroll and filter it
        return {"resultados": catalog, "total": len(catalog)}
    return {"resultados": search_catalog(catalog, query), "total": len(catalog)}


async def images_for(hass: HomeAssistant, store: Store, names: list[str]) -> dict:
    """A picture for each name (items of the Bring! list): the ingredient's own one first, else the catalog's."""
    catalog = await hass.async_add_executor_job(_full_catalog, hass)
    own = {fold(i.nombre): i.imagen for i in await store.ingredients() if i.imagen}
    return {"imagenes": pick_images(names, own, catalog, await store.item_images())}


async def set_item_image(store: Store, name: str, image: str | None) -> dict:
    try:
        await store.set_item_image(name, image or None)
    except StoreError as err:
        raise HomeAssistantError(str(err)) from err
    return {}


__all__ = ["download_images", "auto_assign", "set_image", "search_images", "images_for", "set_item_image"]
