"""Ingredient thumbnails taken from Bring!'s public catalog. Pure Python: the network is injected.

Bring! names every item with a German key (`Tomaten`, `Hähnchenbrust`) and serves `items/<normalized key>.png`.
Its Spanish dictionary maps those keys to Spanish names, which is how an ingredient called "Tomate" finds its picture.
The source is not an official API, so the pictures are downloaded once into the Home Assistant config folder and never
committed to the repository.
"""

from __future__ import annotations

import asyncio
import json
import re
import unicodedata
from collections.abc import Awaitable, Callable
from typing import Any

IMAGE_URL = "https://web.getbring.com/assets/images/items/{key}.png"
DICTIONARY_URL = "https://web.getbring.com/locale/articles.es-ES.json"
FILENAME = re.compile(r"^[a-z0-9_\-]+\.png$")
CONCURRENCY = 8

Fetch = Callable[[str], Awaitable[bytes | None]]


def fold(text: str) -> str:
    """Lower case without accents, for comparing and searching ("Canónigos" == "canonigos")."""
    decomposed = unicodedata.normalize("NFD", text or "")
    return "".join(c for c in decomposed if not unicodedata.combining(c)).casefold().strip()


def bring_key(german: str) -> str:
    """The file name Bring! uses for a German key: `Hähnchenbrust` -> `haehnchenbrust`."""
    key = german.lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    return re.sub(r"[^a-z0-9]+", "_", key).strip("_")


def valid_filename(name: str) -> bool:
    return bool(FILENAME.match(name or ""))


def catalog_from_dictionary(dictionary: dict[str, str], available: set[str]) -> list[dict[str, str]]:
    """[{imagen: 'tomaten.png', nombre: 'Tomates'}] for the keys that really have a picture, by Spanish name."""
    entries = {}
    for german, spanish in dictionary.items():
        key = bring_key(german)
        if key in available and isinstance(spanish, str) and spanish.strip():
            entries[f"{key}.png"] = spanish.strip()
    return sorted(({"imagen": f, "nombre": n} for f, n in entries.items()), key=lambda e: fold(e["nombre"]))


def _variants(name: str) -> list[str]:
    folded = fold(name)
    variants = [folded]
    if folded.endswith("es"):
        variants.append(folded[:-2])
    if folded.endswith("s"):
        variants.append(folded[:-1])
    return variants


_FILLER = {"de", "del", "la", "el", "con", "sin", "en", "los", "las", "al"}


def _words(text: str) -> list[str]:
    return [w for w in re.split(r"[^a-z0-9]+", fold(text)) if len(w) > 2 and w not in _FILLER]


def _by_words(name: str, catalog: list[dict[str, str]]) -> str | None:
    """A looser match, only when it is unambiguous: the ingredient starts with the catalog item (its head noun:
    "Arroz bomba" -> Arroz) or is a whole word group of it ("Parmesano" -> Queso Parmesano)."""
    words = _words(name)
    if not words:
        return None
    hits = []
    for entry in catalog:
        cat_words = _words(entry["nombre"])
        if not cat_words:
            continue
        if cat_words == words[: len(cat_words)] or set(words) <= set(cat_words):
            hits.append(entry["imagen"])
    return hits[0] if len(set(hits)) == 1 else None


def suggest_image(name: str, catalog: list[dict[str, str]]) -> str | None:
    """The catalog picture for an ingredient name: same name, same singular/plural, or an unambiguous word match.
    None when unsure: the user picks one by hand."""
    by_name: dict[str, str] = {}
    for entry in catalog:
        for variant in _variants(entry["nombre"]):
            by_name.setdefault(variant, entry["imagen"])
    by_exact = {fold(e["nombre"]): e["imagen"] for e in catalog}
    folded = fold(name)
    if folded in by_exact:
        return by_exact[folded]
    for variant in _variants(name):
        if variant in by_name:
            return by_name[variant]
    return _by_words(name, catalog)


def pick_images(
    names: list[str], own: dict[str, str], catalog: list[dict[str, str]], chosen: dict[str, str] | None = None
) -> dict[str, str]:
    """A picture for each free-text name (a Bring! list item). In order: the one chosen by hand for that item
    (`chosen`), the one the user gave an ingredient of that name (`own`), then the catalog's suggestion.
    Both dicts are keyed by folded name. Names with no picture are left out."""
    chosen = chosen or {}
    picked = {}
    for name in names:
        file = chosen.get(fold(name)) or own.get(fold(name)) or suggest_image(name, catalog)
        if file:
            picked[name] = file
    return picked


def search_catalog(catalog: list[dict[str, str]], query: str, limit: int = 60) -> list[dict[str, str]]:
    """Every word of the query must appear (accents and case ignored): "queso par" finds "Queso parmesano"."""
    words = fold(query).split()
    hits = [e for e in catalog if all(w in fold(e["nombre"]) for w in words)]
    return hits[:limit]


async def download_catalog(fetch: Fetch, save: Callable[[str, bytes], None]) -> dict[str, Any]:
    """Fetch the dictionary and every picture it names, saving the ones that exist. Returns the catalog and counts."""
    raw = await fetch(DICTIONARY_URL)
    if raw is None:
        raise ConnectionError("No he podido descargar el diccionario de Bring!")
    dictionary = json.loads(raw.decode("utf-8"))
    semaphore = asyncio.Semaphore(CONCURRENCY)
    available: set[str] = set()

    async def one(german: str) -> None:
        key = bring_key(german)
        async with semaphore:
            data = await fetch(IMAGE_URL.format(key=key))
        if data:
            await asyncio.to_thread(save, f"{key}.png", data)  # disk I/O: off the event loop
            available.add(key)

    await asyncio.gather(*(one(g) for g in dictionary))
    catalog = catalog_from_dictionary(dictionary, available)
    return {"catalogo": catalog, "descargadas": len(available), "sin_imagen": len(dictionary) - len(available)}
