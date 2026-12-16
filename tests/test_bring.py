from logic.bring import BringOp, merge_specs, plan_bring
from logic.models import Meal, MealIngredient


def meal(*ings):
    return Meal(id=1, nombre="x", ingredients=tuple(MealIngredient(i, n, s) for i, n, s in ings))


def test_quantities_with_the_same_unit_are_added_up():
    assert merge_specs("2", "3") == "5"
    assert merge_specs("500 g", "250 g") == "750 g"
    assert merge_specs("1,5 kg", "0,5 kg") == "2 kg"
    assert merge_specs("1 kg", "200 g") == "1 kg, 200 g"
    assert merge_specs("vaporizado", "2") == "vaporizado, 2"
    assert merge_specs(None, "2") == "2" and merge_specs("2", " ") == "2" and merge_specs(None, None) is None


def test_new_products_are_added_and_known_ones_get_their_quantity_summed():
    ops = plan_bring(
        [meal((1, "Huevos", "2"), (2, "Harina", "500 g"), (3, "Sal", ""))],
        [{"summary": "huevos", "description": "4"}, {"summary": "Leche", "description": ""}],
    )
    assert ops == [BringOp("update", "huevos", "6"), BringOp("add", "Harina", "500 g"), BringOp("add", "Sal", "")]


def test_the_same_ingredient_in_two_dishes_is_one_item_with_the_total():
    a, b = meal((1, "Huevos", "2")), meal((1, "Huevos", "3"), (4, "Aceite", ""))
    assert plan_bring([a, b], []) == [BringOp("add", "Huevos", "5"), BringOp("add", "Aceite", "")]


def test_no_dishes_no_changes():
    assert plan_bring([], [{"summary": "Leche"}]) == []
