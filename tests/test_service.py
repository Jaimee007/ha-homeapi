from datetime import date

import aiohttp
import pytest
import pytest_asyncio
from aiohttp.test_utils import TestServer
from fakes import KEY, FakeHomeApi
from logic.client import ApiError, HomeApiClient
from logic.models import DINNER, LUNCH
from logic.service import dispatch



@pytest_asyncio.fixture
async def api():
    fake = FakeHomeApi()
    server = TestServer(fake.app())
    await server.start_server()
    async with aiohttp.ClientSession() as session:
        fake.client = HomeApiClient(session, str(server.make_url("")), KEY)
        yield fake
    await server.close()


async def test_assign_and_clear_return_a_dict_not_none(api):
    # Home Assistant answers HTTP 500 ("expected a dictionary") to a service called with return_response that
    # returns None, even though the change was applied. The card calls every service that way.
    day = date(2026, 12, 14)
    assert await dispatch(api.client, "asignar_plato", {"fecha": day, "momento": LUNCH, "plato_id": 1}) == {}
    assert await dispatch(api.client, "quitar_plato", {"fecha": day, "momento": LUNCH}) == {}


async def test_every_service_returns_a_dict(api):
    created = await dispatch(api.client, "crear_plato", {"nombre": "Lentejas"})
    cat = await dispatch(api.client, "crear_categoria", {"nombre": "Legumbres"})
    ing = await dispatch(api.client, "crear_ingrediente", {"nombre": "Lentejas"})
    assert isinstance(created["plato_id"], int)
    assert isinstance(cat["categoria_id"], int)
    assert isinstance(ing["ingrediente_id"], int)
    results = [
        await dispatch(api.client, "editar_plato", {"plato_id": created["plato_id"], "nombre": "Lentejas viudas"}),
        await dispatch(api.client, "borrar_plato", {"plato_id": created["plato_id"]}),
        await dispatch(api.client, "borrar_categoria", {"categoria_id": cat["categoria_id"]}),
    ]
    assert all(r == {} for r in results)


async def test_assign_keeps_the_other_meal_of_the_day(api):
    day = date(2026, 12, 14)
    await dispatch(api.client, "asignar_plato", {"fecha": day, "momento": LUNCH, "plato_id": 1})
    await dispatch(api.client, "asignar_plato", {"fecha": day, "momento": DINNER, "plato_id": 2})
    await dispatch(api.client, "asignar_plato", {"fecha": day, "momento": LUNCH, "plato_id": 2})
    entry = (await api.client.menu(2026, 12))[0]
    assert (entry.lunch.id, entry.dinner.id) == (2, 2)


async def test_unknown_service_is_a_value_error(api):
    with pytest.raises(ValueError):
        await dispatch(api.client, "no_existe", {})


async def test_api_errors_reach_the_caller(api):
    with pytest.raises(ApiError) as err:
        await dispatch(api.client, "borrar_plato", {"plato_id": 999})
    assert "Comida no encontrada" in str(err.value)


async def _day(api, day):
    return next(e for e in await api.client.menu(day.year, day.month) if e.day == day)


def _move(src, src_slot, dst, dst_slot):
    return {"fecha": src, "momento": src_slot, "fecha_destino": dst, "momento_destino": dst_slot}


async def test_move_to_an_empty_slot(api):
    a, b = date(2026, 12, 14), date(2026, 12, 16)
    await dispatch(api.client, "asignar_plato", {"fecha": a, "momento": LUNCH, "plato_id": 1})
    assert await dispatch(api.client, "mover_plato", _move(a, LUNCH, b, DINNER)) == {}
    assert (await _day(api, a)).lunch is None
    assert (await _day(api, b)).dinner.id == 1


async def test_swap_between_two_days_keeps_the_other_meals(api):
    a, b = date(2026, 12, 14), date(2026, 12, 15)
    for day, slot, meal in ((a, LUNCH, 1), (a, DINNER, 2), (b, LUNCH, 2), (b, DINNER, 1)):
        await dispatch(api.client, "asignar_plato", {"fecha": day, "momento": slot, "plato_id": meal})
    await dispatch(api.client, "mover_plato", _move(a, LUNCH, b, LUNCH))
    ea, eb = await _day(api, a), await _day(api, b)
    assert (ea.lunch.id, ea.dinner.id) == (2, 2)
    assert (eb.lunch.id, eb.dinner.id) == (1, 1)


async def test_swap_lunch_and_dinner_of_the_same_day(api):
    day = date(2026, 12, 14)
    await dispatch(api.client, "asignar_plato", {"fecha": day, "momento": LUNCH, "plato_id": 1})
    await dispatch(api.client, "asignar_plato", {"fecha": day, "momento": DINNER, "plato_id": 2})
    await dispatch(api.client, "mover_plato", _move(day, LUNCH, day, DINNER))
    entry = await _day(api, day)
    assert (entry.lunch.id, entry.dinner.id) == (2, 1)
    assert len(api.menu) == 1


async def test_move_onto_the_same_slot_or_between_two_empty_slots_does_nothing(api):
    day, other = date(2026, 12, 14), date(2026, 12, 15)
    await dispatch(api.client, "asignar_plato", {"fecha": day, "momento": LUNCH, "plato_id": 1})
    api.calls.clear()
    await dispatch(api.client, "mover_plato", _move(day, LUNCH, day, LUNCH))
    await dispatch(api.client, "mover_plato", _move(other, LUNCH, other, DINNER))
    assert not [c for c in api.calls if c[0] in ("POST", "PUT")]


async def test_a_failed_second_write_puts_the_first_day_back(api):
    a, b = date(2026, 12, 14), date(2026, 12, 15)
    await dispatch(api.client, "asignar_plato", {"fecha": a, "momento": LUNCH, "plato_id": 1})
    await dispatch(api.client, "asignar_plato", {"fecha": b, "momento": LUNCH, "plato_id": 2})
    api.fail_put.add(max(api.menu))  # the row of day b
    with pytest.raises(ApiError):
        await dispatch(api.client, "mover_plato", _move(a, LUNCH, b, LUNCH))
    assert (await _day(api, a)).lunch.id == 1
    assert (await _day(api, b)).lunch.id == 2


async def test_ingredient_services_and_bring_return_dicts(api):
    made = await dispatch(api.client, "crear_ingrediente", {"nombre": "Sal"})
    assert await dispatch(api.client, "editar_ingrediente", {"ingrediente_id": made["ingrediente_id"], "nombre": "Sal fina"}) == {}
    assert await dispatch(api.client, "borrar_ingrediente", {"ingrediente_id": made["ingrediente_id"]}) == {}
    assert await dispatch(api.client, "enviar_a_bring", {"plato_ids": [2]}) == {"anadidos": ["Huevos"], "errores": []}
