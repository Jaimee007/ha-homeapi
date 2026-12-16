"""What each `homeapi.*` service does against the menu database. Pure Python, tested without Home Assistant.

Every service returns a dict, even when it has nothing to say. The card calls the services with
`return_response=True`, and Home Assistant answers a service that returns None with HTTP 500 ("expected a
dictionary") even though the change was already applied.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from .store import Store


async def dispatch(store: Store, service: str, data: Mapping[str, Any]) -> dict[str, Any]:
    match service:
        case "asignar_plato":
            await store.set_slot(data["fecha"], data["momento"], data["plato_id"])
        case "quitar_plato":
            await store.set_slot(data["fecha"], data["momento"], None)
        case "mover_plato":
            await store.swap_slots(data["fecha"], data["momento"], data["fecha_destino"], data["momento_destino"])
        case "crear_plato":
            meal = await store.create_meal(
                data["nombre"], data.get("categorias"), data.get("ingredientes"), data.get("pasos")
            )
            return {"plato_id": meal.id}
        case "editar_plato":
            await store.update_meal(
                data["plato_id"],
                nombre=data.get("nombre"),
                category_ids=data.get("categorias"),
                ingredients=data.get("ingredientes"),
                steps=data.get("pasos"),
            )
        case "borrar_plato":
            await store.delete_meal(data["plato_id"])
        case "crear_categoria":
            return {"categoria_id": (await store.create_category(data["nombre"])).id}
        case "borrar_categoria":
            await store.delete_category(data["categoria_id"])
        case "crear_ingrediente":
            return {"ingrediente_id": (await store.create_ingredient(data["nombre"])).id}
        case "editar_ingrediente":
            await store.rename_ingredient(data["ingrediente_id"], data["nombre"])
        case "borrar_ingrediente":
            await store.delete_ingredient(data["ingrediente_id"])
        case _:
            raise ValueError(f"unknown service {service!r}")
    return {}
