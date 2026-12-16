from datetime import date

import aiohttp
import pytest
import pytest_asyncio
from aiohttp.test_utils import TestServer
from fakes import KEY, FakeHomeApi
from logic.client import ApiError, HomeApiClient, connection_problem
from logic.models import DINNER, LUNCH


@pytest_asyncio.fixture
async def api():
    fake = FakeHomeApi()
    server = TestServer(fake.app())
    await server.start_server()
    async with aiohttp.ClientSession() as session:
        fake.client = HomeApiClient(session, str(server.make_url("")), KEY)
        fake.bad_client = HomeApiClient(session, str(server.make_url("")), "wrong")
        yield fake
    await server.close()


async def test_check_connection_accepts_the_key_and_rejects_a_wrong_one(api):
    await api.client.check_connection()
    with pytest.raises(ApiError) as err:
        await api.bad_client.check_connection()
    assert err.value.status == 401
    assert connection_problem(err.value) == "invalid_auth"


async def test_the_key_is_sent_as_x_api_key_and_never_shown_in_errors(api):
    with pytest.raises(ApiError) as err:
        await api.bad_client.categories()
    assert "wrong" not in str(err.value)


async def test_unreachable_server_is_cannot_connect():
    async with aiohttp.ClientSession() as session:
        client = HomeApiClient(session, "http://127.0.0.1:9", KEY, timeout=1)
        with pytest.raises(ApiError) as err:
            await client.check_connection()
    assert err.value.status is None
    assert connection_problem(err.value) == "cannot_connect"


async def test_meals_and_categories_are_parsed(api):
    meals = await api.client.meals()
    assert [m.nombre for m in meals] == ["Tortilla", "Macarrones"]
    assert meals[1].steps == ("Cocer", "Servir")
    assert [c.nombre for c in await api.client.categories()] == ["Pasta", "Carnes"]


async def test_create_update_and_delete_meal(api):
    created = await api.client.create_meal("Lentejas", category_ids=[2], steps=["Hervir"])
    assert created.category_ids == [2]
    assert created.steps == ("Hervir",)
    renamed = await api.client.update_meal(created.id, nombre="Lentejas viudas")
    assert renamed.nombre == "Lentejas viudas"
    assert renamed.category_ids == [2]  # not sent, so not changed
    await api.client.delete_meal(created.id)
    with pytest.raises(ApiError) as err:
        await api.client.delete_meal(created.id)
    assert err.value.status == 404
    assert "Comida no encontrada" in str(err.value)


async def test_set_slot_creates_the_day_then_keeps_the_other_slot(api):
    day = date(2026, 12, 14)
    first = await api.client.set_slot(day, LUNCH, 1)
    assert first.lunch.id == 1 and first.dinner is None
    second = await api.client.set_slot(day, DINNER, 2)
    assert second.lunch.id == 1  # still there
    assert second.dinner.id == 2
    assert len(api.menu) == 1  # updated, not duplicated


async def test_set_slot_none_clears_only_that_slot(api):
    day = date(2026, 12, 14)
    await api.client.set_slot(day, LUNCH, 1)
    await api.client.set_slot(day, DINNER, 2)
    cleared = await api.client.set_slot(day, LUNCH, None)
    assert cleared.lunch is None
    assert cleared.dinner.id == 2


async def test_menu_is_filtered_by_month_and_year(api):
    await api.client.set_slot(date(2026, 12, 14), LUNCH, 1)
    await api.client.set_slot(date(2027, 1, 2), LUNCH, 2)
    december = await api.client.menu(2026, 12)
    assert [e.day for e in december] == [date(2026, 12, 14)]


async def test_unknown_slot_is_refused(api):
    with pytest.raises(ValueError):
        await api.client.set_slot(date(2026, 12, 14), "brunch", 1)


async def test_set_slot_with_an_unknown_meal_is_a_404_and_writes_nothing(api):
    with pytest.raises(ApiError) as err:
        await api.client.set_slot(date(2026, 12, 14), LUNCH, 999)
    assert err.value.status == 404
    assert "Comida no encontrada" in str(err.value)
    assert api.menu == {}


async def test_rename_and_delete_ingredient(api):
    made = await api.client.create_ingredient("Harina")
    renamed = await api.client.rename_ingredient(made.id, "Harina de trigo")
    assert renamed.nombre == "Harina de trigo"
    with pytest.raises(ApiError) as err:
        await api.client.rename_ingredient(made.id, "Huevos")  # taken by another ingredient
    assert err.value.status == 400
    assert "ya existe" in str(err.value)
    await api.client.delete_ingredient(made.id)
    with pytest.raises(ApiError) as err:
        await api.client.delete_ingredient(made.id)
    assert err.value.status == 404


async def test_deleting_an_ingredient_takes_it_out_of_the_dishes(api):
    await api.client.delete_ingredient(1)  # "Huevos", used by Macarrones
    meals = {m.id: m for m in await api.client.meals()}
    assert meals[2].ingredients == ()


async def test_send_to_bring_reports_what_was_added_and_what_failed(api):
    api.bring_errors = ["Failed to add Huevos: boom"]
    sent = await api.client.send_to_bring([2])
    assert api.bring_requests == [{"meal_ids": [2]}]  # no credentials: the API uses its own
    assert sent == {"added": ["Huevos"], "errors": ["Failed to add Huevos: boom"]}

