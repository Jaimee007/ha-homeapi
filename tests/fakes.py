"""An in-process fake of the HomeAPI (same routes and JSON shapes as its OpenAPI schema) for the client tests."""

from __future__ import annotations

from aiohttp import web

KEY = "test-key"


class FakeHomeApi:
    def __init__(self) -> None:
        self.categories = [{"id": 1, "nombre": "Pasta"}, {"id": 2, "nombre": "Carnes"}]
        self.ingredients = [{"id": 1, "nombre": "Huevos"}]
        self.meals = {
            1: {"id": 1, "nombre": "Tortilla ", "categories": [], "ingredients": [], "steps": []},
            2: {
                "id": 2,
                "nombre": "Macarrones",
                "categories": [self.categories[0]],
                "ingredients": [{"ingredient_id": 1, "nombre": "Huevos", "spec": "2"}],
                "steps": [{"orden": 2, "texto": "Servir"}, {"orden": 1, "texto": "Cocer"}],
            },
        }
        self.menu: dict[int, dict] = {}
        self.calls: list[tuple[str, str]] = []
        self.bring_requests: list[dict] = []
        self.bring_errors: list[str] = []
        self.fail_put: set[int] = set()  # ids of menu rows whose PUT answers 500
        self._next = {"meal": 3, "menu": 1, "category": 3}

    # helpers
    def _ingredient_name(self, ingredient_id: int) -> str:
        return next((i["nombre"] for i in self.ingredients if i["id"] == ingredient_id), "?")

    def _meal_out(self, meal_id: int | None):
        return self.meals.get(meal_id) if meal_id else None

    def _menu_out(self, row: dict) -> dict:
        return {
            "id": row["id"],
            "mes": row["mes"],
            "año": row["año"],
            "dia": row["dia"],
            "meal_lunch_id": row["meal_lunch_id"],
            "meal_lunch": self._meal_out(row["meal_lunch_id"]),
            "meal_dinner_id": row["meal_dinner_id"],
            "meal_dinner": self._meal_out(row["meal_dinner_id"]),
            "created_at": "2026-12-01T10:00:00",
            "updated_at": "2026-12-01T10:00:00",
        }

    @web.middleware
    async def _auth(self, request: web.Request, handler):
        self.calls.append((request.method, request.path))
        if request.path != "/" and request.headers.get("X-API-Key") != KEY:
            return web.json_response({"detail": "API key inválida"}, status=401)
        return await handler(request)

    def app(self) -> web.Application:
        app = web.Application(middlewares=[self._auth])
        r = app.router
        r.add_get("/", self.root)
        r.add_get("/categories/", self.list_categories)
        r.add_post("/categories/", self.create_category)
        r.add_delete("/categories/{id}", self.delete_category)
        r.add_get("/ingredients/", self.list_ingredients)
        r.add_post("/ingredients/", self.create_ingredient)
        r.add_put("/ingredients/{id}", self.update_ingredient)
        r.add_delete("/ingredients/{id}", self.delete_ingredient)
        r.add_post("/bring/add-recipe-ingredients", self.bring_add)
        r.add_get("/meals/", self.list_meals)
        r.add_get("/meals/{id}", self.get_meal)
        r.add_post("/meals/", self.create_meal)
        r.add_put("/meals/{id}", self.update_meal)
        r.add_delete("/meals/{id}", self.delete_meal)
        r.add_get("/daily-menu/", self.list_menu)
        r.add_post("/daily-menu/", self.create_menu)
        r.add_put("/daily-menu/{id}", self.update_menu)
        return app

    # handlers
    async def root(self, req):
        return web.json_response({"mensaje": "hola", "version": "1.0.0"})

    async def list_ingredients(self, req):
        return web.json_response(self.ingredients)

    async def create_ingredient(self, req):
        body = await req.json()
        ing = {"id": len(self.ingredients) + 1, "nombre": body["nombre"]}
        self.ingredients.append(ing)
        return web.json_response(ing, status=201)

    async def get_meal(self, req):
        meal = self.meals.get(int(req.match_info["id"]))
        if meal is None:
            return web.json_response({"detail": "Comida no encontrada"}, status=404)
        return web.json_response(meal)

    async def list_meals(self, req):
        return web.json_response(list(self.meals.values()))

    async def list_categories(self, req):
        return web.json_response(self.categories)

    async def create_category(self, req):
        body = await req.json()
        cat = {"id": self._next["category"], "nombre": body["nombre"]}
        self._next["category"] += 1
        self.categories.append(cat)
        return web.json_response(cat, status=201)

    async def delete_category(self, req):
        cid = int(req.match_info["id"])
        if not any(c["id"] == cid for c in self.categories):
            return web.json_response({"detail": "Categoría no encontrada"}, status=404)
        self.categories = [c for c in self.categories if c["id"] != cid]
        return web.Response(status=204)

    async def create_meal(self, req):
        body = await req.json()
        meal = {
            "id": self._next["meal"],
            "nombre": body["nombre"],
            "categories": [c for c in self.categories if c["id"] in body.get("category_ids", [])],
            "ingredients": [
                {"ingredient_id": e["ingredient_id"], "nombre": self._ingredient_name(e["ingredient_id"]), "spec": e.get("spec", "")}
                for e in body.get("ingredient_entries", [])
            ],
            "steps": [{"orden": i + 1, "texto": s["texto"]} for i, s in enumerate(body.get("steps", []))],
        }
        self._next["meal"] += 1
        self.meals[meal["id"]] = meal
        return web.json_response(meal, status=201)

    async def update_meal(self, req):
        meal = self.meals.get(int(req.match_info["id"]))
        if meal is None:
            return web.json_response({"detail": "Comida no encontrada"}, status=404)
        body = await req.json()
        if "nombre" in body:
            meal["nombre"] = body["nombre"]
        if "category_ids" in body:
            meal["categories"] = [c for c in self.categories if c["id"] in body["category_ids"]]
        return web.json_response(meal)

    async def delete_meal(self, req):
        if self.meals.pop(int(req.match_info["id"]), None) is None:
            return web.json_response({"detail": "Comida no encontrada"}, status=404)
        return web.Response(status=204)

    async def list_menu(self, req):
        mes, año = int(req.query["mes"]), int(req.query["año"])
        rows = [r for r in self.menu.values() if r["mes"] == mes and r["año"] == año]
        return web.json_response([self._menu_out(r) for r in rows])

    async def create_menu(self, req):
        body = await req.json()
        row = {"id": self._next["menu"], **body}
        self._next["menu"] += 1
        self.menu[row["id"]] = row
        return web.json_response(self._menu_out(row), status=201)

    async def update_menu(self, req):
        row = self.menu.get(int(req.match_info["id"]))
        if row is None:
            return web.json_response({"detail": "Menú no encontrado"}, status=404)
        if row["id"] in self.fail_put:
            return web.json_response({"detail": "boom"}, status=500)
        body = await req.json()
        row["meal_lunch_id"] = body.get("meal_lunch_id")
        row["meal_dinner_id"] = body.get("meal_dinner_id")
        return web.json_response(self._menu_out(row))

    async def update_ingredient(self, req):
        item = next((i for i in self.ingredients if i["id"] == int(req.match_info["id"])), None)
        if item is None:
            return web.json_response({"detail": "Ingrediente no encontrado"}, status=404)
        nombre = (await req.json())["nombre"]
        if any(i["nombre"] == nombre and i is not item for i in self.ingredients):
            return web.json_response({"detail": f"Ingrediente '{nombre}' ya existe"}, status=400)
        item["nombre"] = nombre
        return web.json_response(item)

    async def delete_ingredient(self, req):
        ingredient_id = int(req.match_info["id"])
        if not any(i["id"] == ingredient_id for i in self.ingredients):
            return web.json_response({"detail": "Ingrediente no encontrado"}, status=404)
        self.ingredients = [i for i in self.ingredients if i["id"] != ingredient_id]
        for meal in self.meals.values():  # the real API cascades the delete to the meals
            meal["ingredients"] = [i for i in meal["ingredients"] if i["ingredient_id"] != ingredient_id]
        return web.Response(status=204)

    async def bring_add(self, req):
        body = await req.json()
        self.bring_requests.append(body)
        added = [
            {"meal_id": mid, "ingredient_id": i["ingredient_id"], "name": i["nombre"], "spec": i.get("spec") or None}
            for mid in body["meal_ids"]
            for i in (self.meals.get(mid) or {}).get("ingredients", [])
        ]
        return web.json_response({"added": added, "skipped_duplicates": [], "errors": self.bring_errors})
