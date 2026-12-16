"""What each `homeapi.*` service does against the API. Pure Python, tested without Home Assistant.

Every service returns a dict, even when it has nothing to say. The card calls the services with
`return_response=True`, and Home Assistant answers a service that returns None with HTTP 500 ("expected a
dictionary") even though the change was already applied.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from .client import HomeApiClient


async def dispatch(client: HomeApiClient, service: str, data: Mapping[str, Any]) -> dict[str, Any]:
    match service:
        case "asignar_plato":
            await client.set_slot(data["fecha"], data["momento"], data["plato_id"])
        case "quitar_plato":
            await client.set_slot(data["fecha"], data["momento"], None)
        case "mover_plato":
            await client.swap_slots(data["fecha"], data["momento"], data["fecha_destino"], data["momento_destino"])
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
        case "editar_ingrediente":
            await client.rename_ingredient(data["ingrediente_id"], data["nombre"])
        case "borrar_ingrediente":
            await client.delete_ingredient(data["ingrediente_id"])
        case "enviar_a_bring":
            sent = await client.send_to_bring(list(data["plato_ids"]))
            return {"anadidos": sent["added"], "errores": sent["errors"]}
        case _:
            raise ValueError(f"unknown service {service!r}")
    return {}
