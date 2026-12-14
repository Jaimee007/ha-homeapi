from datetime import date

import pytest
from logic.models import DINNER, LUNCH, parse_day_menu, parse_meal, slot_from_name


def test_meal_name_is_stripped_and_steps_are_ordered():
    meal = parse_meal(
        {
            "id": 2,
            "nombre": "Albóndigas ",
            "categories": [{"id": 1, "nombre": "Carnes"}],
            "ingredients": [{"ingredient_id": 5, "nombre": "Cebollas", "spec": "1"}],
            "steps": [{"orden": 2, "texto": "Servir"}, {"orden": 1, "texto": "Cocer"}],
        }
    )
    assert meal.nombre == "Albóndigas"
    assert meal.steps == ("Cocer", "Servir")
    assert meal.category_ids == [1]
    assert meal.ingredients[0].spec == "1"


def test_day_menu_with_an_empty_slot():
    entry = parse_day_menu(
        {
            "id": 98,
            "mes": 12,
            "año": 2026,
            "dia": 13,
            "meal_lunch_id": None,
            "meal_lunch": None,
            "meal_dinner_id": 9,
            "meal_dinner": {"id": 9, "nombre": "Tortilla francesa", "categories": [], "ingredients": [], "steps": []},
        }
    )
    assert entry.day == date(2026, 12, 13)
    assert entry.lunch is None
    assert entry.dinner.nombre == "Tortilla francesa"


def test_service_slot_names_map_to_the_slots_the_client_uses():
    # The services take "comida"/"cena"; the client only knows "lunch"/"dinner". A missing mapping reached
    # production once: every asignar_plato call failed with "unknown slot 'comida'".
    assert slot_from_name("comida") == LUNCH
    assert slot_from_name("cena") == DINNER
    with pytest.raises(ValueError):
        slot_from_name("brunch")


def test_a_payload_without_the_expected_keys_is_a_value_error():
    with pytest.raises(ValueError):
        parse_meal({"nombre": "sin id"})
    with pytest.raises(ValueError):
        parse_day_menu({"id": 1, "mes": 13, "año": 2026, "dia": 1})
