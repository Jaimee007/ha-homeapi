import json

import pytest
from logic.images import (
    bring_key,
    catalog_from_dictionary,
    download_catalog,
    fold,
    pick_images,
    search_catalog,
    suggest_image,
    valid_filename,
)
from logic.store import Store, StoreError

DICTIONARY = {
    "Tomaten": "Tomates",
    "Hähnchenbrust": "Pechuga de pollo (pavo)",
    "Parmesan": "Queso Parmesano",
    "Feldsalat": "Lechuga de cordero",
    "Zwiebeln": "Cebollas",
    "Lauch": "Puerro",
    "Kein Bild": "Sin foto",
}
AVAILABLE = {"tomaten", "haehnchenbrust", "parmesan", "feldsalat", "zwiebeln", "lauch"}


def test_bring_keys_follow_the_catalog_naming():
    assert bring_key("Hähnchenbrust") == "haehnchenbrust"
    assert bring_key("Süße Kartoffeln") == "suesse_kartoffeln"
    assert bring_key("Fußbad") == "fussbad"
    assert bring_key("  Stück--Käse ") == "stueck_kaese"


def test_fold_ignores_accents_and_case():
    assert fold("Canónigos") == fold("CANONIGOS") == "canonigos"


def test_only_the_keys_with_a_picture_enter_the_catalog():
    catalog = catalog_from_dictionary(DICTIONARY, AVAILABLE)
    assert "Sin foto" not in [e["nombre"] for e in catalog]
    assert {"imagen": "tomaten.png", "nombre": "Tomates"} in catalog
    assert [e["nombre"] for e in catalog] == sorted((e["nombre"] for e in catalog), key=fold)


def test_an_ingredient_finds_its_picture_by_name_or_singular_plural():
    catalog = catalog_from_dictionary(DICTIONARY, AVAILABLE)
    assert suggest_image("Tomate", catalog) == "tomaten.png"  # singular of "Tomates"
    assert suggest_image("cebollas", catalog) == "zwiebeln.png"
    assert suggest_image("Puerros", catalog) == "lauch.png"
    assert suggest_image("Canónigos", catalog) is None  # nothing similar enough: the user picks one by hand


def test_a_loose_match_needs_the_head_noun_and_must_be_unambiguous():
    catalog = catalog_from_dictionary({**DICTIONARY, "Reis": "Arroz", "Hähnchen": "Pollo", "Brühe": "Caldo"}, AVAILABLE | {"reis", "haehnchen", "bruehe"})
    assert suggest_image("Arroz bomba", catalog) == "reis.png"
    assert suggest_image("Parmesano", catalog) == "parmesan.png"  # contained in "Queso Parmesano"
    assert suggest_image("Caldo de pollo", catalog) == "bruehe.png"  # head noun, not the "Pollo" at the end
    assert suggest_image("Contramuslos de pollo", catalog) is None  # "Pollo" alone would be a guess


def test_bring_items_take_the_ingredient_picture_first_then_the_catalog():
    catalog = catalog_from_dictionary(DICTIONARY, AVAILABLE)
    own = {fold("Canónigos"): "feldsalat.png"}  # the user chose it by hand
    picked = pick_images(["Canónigos", "Tomates", "cebolla", "Papel de horno"], own, catalog)
    assert picked == {"Canónigos": "feldsalat.png", "Tomates": "tomaten.png", "cebolla": "zwiebeln.png"}
    assert pick_images([], own, catalog) == {}


def test_a_picture_chosen_for_the_item_beats_everything_else():
    catalog = catalog_from_dictionary(DICTIONARY, AVAILABLE)
    own = {fold("Tomates"): "feldsalat.png"}
    chosen = {fold("tomates"): "zwiebeln.png"}  # keyed by folded name: case and accents do not matter
    assert pick_images(["Tomates"], own, catalog, chosen) == {"Tomates": "zwiebeln.png"}
    assert pick_images(["Tomates"], own, catalog, {}) == {"Tomates": "feldsalat.png"}


def test_search_needs_every_word_and_ignores_accents():
    catalog = catalog_from_dictionary(DICTIONARY, AVAILABLE)
    assert [e["nombre"] for e in search_catalog(catalog, "queso par")] == ["Queso Parmesano"]
    assert [e["nombre"] for e in search_catalog(catalog, "LECHUGA")] == ["Lechuga de cordero"]
    assert search_catalog(catalog, "zzz") == []


def test_only_plain_file_names_are_accepted():
    assert valid_filename("tomaten.png") and valid_filename("mi_foto-2.png")
    for bad in ("../x.png", "a/b.png", "x.jpg", "", ".png", "A.png", "x.png.exe"):
        assert not valid_filename(bad), bad


async def test_download_saves_what_exists_and_skips_the_rest():
    saved = {}
    served = {"https://web.getbring.com/locale/articles.es-ES.json": json.dumps(DICTIONARY).encode()}
    for key in AVAILABLE:
        served[f"https://web.getbring.com/assets/images/items/{key}.png"] = b"png"

    async def fetch(url):
        return served.get(url)

    result = await download_catalog(fetch, lambda name, data: saved.__setitem__(name, data))
    assert set(saved) == {f"{k}.png" for k in AVAILABLE}
    assert result["descargadas"] == 6 and result["sin_imagen"] == 1


async def test_download_fails_clearly_without_the_dictionary():
    async def fetch(url):
        return None

    with pytest.raises(ConnectionError):
        await download_catalog(fetch, lambda *a: None)


async def test_the_store_keeps_a_picture_per_ingredient(tmp_path):
    store = Store(tmp_path / "menu.db")
    tomato = await store.create_ingredient("Tomate")
    assert (await store.ingredients())[0].imagen is None
    await store.set_ingredient_image(tomato.id, "tomaten.png")
    assert (await store.ingredients())[0].imagen == "tomaten.png"
    await store.set_ingredient_image(tomato.id, "otra.png")  # replaces
    assert [i.imagen for i in await store.ingredients()] == ["otra.png"]
    assert (await store.snapshot([(2026, 12)])).ingredients[0].imagen == "otra.png"
    await store.set_ingredient_image(tomato.id, None)
    assert (await store.ingredients())[0].imagen is None
    with pytest.raises(StoreError):
        await store.set_ingredient_image(tomato.id, "../../etc/passwd")
    with pytest.raises(StoreError, match="no encontrado"):
        await store.set_ingredient_image(999, "tomaten.png")


async def test_deleting_an_ingredient_drops_its_picture(tmp_path):
    store = Store(tmp_path / "menu.db")
    tomato = await store.create_ingredient("Tomate")
    await store.set_ingredient_image(tomato.id, "tomaten.png")
    await store.delete_ingredient(tomato.id)
    again = await store.create_ingredient("Tomate")
    assert (await store.ingredients())[0].imagen is None and again.id != 0
