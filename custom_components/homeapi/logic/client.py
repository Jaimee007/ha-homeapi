"""Minimal async client for the HomeAPI REST API (FastAPI, `X-API-Key` header).

Every failure (HTTP error, timeout, connection problem, unexpected payload) surfaces as `ApiError`, so callers can
show a message instead of crashing. The key never appears in an error message: aiohttp's own exceptions print the
request headers, so only the exception type or the HTTP status is kept.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import date
from typing import Any

import aiohttp

from .menu import merge_slot, slot_meal_id
from .models import (
    DINNER,
    LUNCH,
    Category,
    DayMenu,
    Ingredient,
    Meal,
    parse_category,
    parse_day_menu,
    parse_ingredient,
    parse_meal,
)


class ApiError(Exception):
    """HomeAPI could not be reached or answered with an error. `status` is the HTTP status, None if not reached."""

    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


def connection_problem(err: ApiError) -> str:
    """The config flow's error key for a failed connection check: a rejected key or anything else."""
    return "invalid_auth" if err.status in (401, 403) else "cannot_connect"


def _failure_detail(err: BaseException) -> str:
    if isinstance(err, aiohttp.ClientResponseError):
        return f"HTTP {err.status}"
    return type(err).__name__


def _parsed(fn: Callable[[Any], Any], data: Any) -> Any:
    try:
        return fn(data)
    except ValueError as err:
        raise ApiError(str(err)) from err


class HomeApiClient:
    def __init__(self, session: aiohttp.ClientSession, base_url: str, api_key: str, timeout: float = 10.0):
        self._session = session
        self._base = base_url.rstrip("/")
        self._headers = {"X-API-Key": api_key, "Accept": "application/json"}
        self._timeout = aiohttp.ClientTimeout(total=timeout)

    async def _request(self, method: str, path: str, *, params: dict | None = None, json: Any = None) -> Any:
        try:
            async with self._session.request(
                method, self._base + path, params=params, json=json, headers=self._headers, timeout=self._timeout
            ) as resp:
                if resp.status >= 400:
                    detail = await _error_detail(resp)
                    raise ApiError(f"{method} {path}: HTTP {resp.status}{detail}", status=resp.status)
                if resp.status == 204:
                    return None
                return await resp.json(content_type=None)
        except (aiohttp.ClientError, asyncio.TimeoutError, ValueError) as err:
            raise ApiError(f"{method} {path}: {_failure_detail(err)}") from err

    async def check_connection(self) -> None:
        """Raise ApiError unless the API answers an authenticated route (the root route is public)."""
        await self._request("GET", "/categories/")

    # Catalogs -------------------------------------------------------------------------------------------------

    async def categories(self) -> list[Category]:
        return [_parsed(parse_category, c) for c in await self._request("GET", "/categories/")]

    async def create_category(self, nombre: str) -> Category:
        return _parsed(parse_category, await self._request("POST", "/categories/", json={"nombre": nombre}))

    async def delete_category(self, category_id: int) -> None:
        await self._request("DELETE", f"/categories/{category_id}")

    async def ingredients(self) -> list[Ingredient]:
        return [_parsed(parse_ingredient, i) for i in await self._request("GET", "/ingredients/")]

    async def create_ingredient(self, nombre: str) -> Ingredient:
        return _parsed(parse_ingredient, await self._request("POST", "/ingredients/", json={"nombre": nombre}))

    async def rename_ingredient(self, ingredient_id: int, nombre: str) -> Ingredient:
        return _parsed(parse_ingredient, await self._request("PUT", f"/ingredients/{ingredient_id}", json={"nombre": nombre}))

    async def delete_ingredient(self, ingredient_id: int) -> None:
        """The API also removes the ingredient from every dish that uses it."""
        await self._request("DELETE", f"/ingredients/{ingredient_id}")

    async def send_to_bring(self, meal_ids: list[int]) -> dict:
        """Put the ingredients of these dishes on the Bring! list. The API logs in to Bring! with its own credentials.

        Answers {"added": [...names], "errors": [...]}: the API reports a partial failure in the body, not as an HTTP
        error, so the caller must look at `errors`.
        """
        body = await self._request("POST", "/bring/add-recipe-ingredients", json={"meal_ids": meal_ids})
        if not isinstance(body, dict):
            raise ApiError("POST /bring/add-recipe-ingredients: unexpected answer")
        return {"added": [str(i.get("name")) for i in body.get("added") or []], "errors": [str(e) for e in body.get("errors") or []]}

    async def meals(self) -> list[Meal]:
        return [_parsed(parse_meal, m) for m in await self._request("GET", "/meals/")]

    async def create_meal(
        self,
        nombre: str,
        category_ids: list[int] | None = None,
        ingredients: list[dict] | None = None,
        steps: list[str] | None = None,
    ) -> Meal:
        body = {
            "nombre": nombre,
            "category_ids": category_ids or [],
            "ingredient_entries": ingredients or [],
            "steps": [{"texto": s} for s in steps or []],
        }
        return _parsed(parse_meal, await self._request("POST", "/meals/", json=body))

    async def update_meal(
        self,
        meal_id: int,
        *,
        nombre: str | None = None,
        category_ids: list[int] | None = None,
        ingredients: list[dict] | None = None,
        steps: list[str] | None = None,
    ) -> Meal:
        """Only the fields given are sent, so the others keep their value."""
        body: dict[str, Any] = {}
        if nombre is not None:
            body["nombre"] = nombre
        if category_ids is not None:
            body["category_ids"] = category_ids
        if ingredients is not None:
            body["ingredient_entries"] = ingredients
        if steps is not None:
            body["steps"] = [{"texto": s} for s in steps]
        return _parsed(parse_meal, await self._request("PUT", f"/meals/{meal_id}", json=body))

    async def delete_meal(self, meal_id: int) -> None:
        await self._request("DELETE", f"/meals/{meal_id}")

    # Menu -----------------------------------------------------------------------------------------------------

    async def menu(self, year: int, month: int) -> list[DayMenu]:
        rows = await self._request("GET", "/daily-menu/", params={"mes": month, "año": year})
        return [_parsed(parse_day_menu, r) for r in rows]

    async def _entry(self, day: date) -> DayMenu | None:
        """The row of a day, looked up fresh from the API: another client (the old web page) may have changed it."""
        return next((e for e in await self.menu(day.year, day.month) if e.day == day), None)

    async def _write_day(self, day: date, entry: DayMenu | None, lunch_id: int | None, dinner_id: int | None) -> DayMenu:
        """Create the day's row, or replace both of its meal ids (the API's PUT always writes both)."""
        body = {"meal_lunch_id": lunch_id, "meal_dinner_id": dinner_id}
        if entry is None:
            body.update({"mes": day.month, "año": day.year, "dia": day.day})
            return _parsed(parse_day_menu, await self._request("POST", "/daily-menu/", json=body))
        return _parsed(parse_day_menu, await self._request("PUT", f"/daily-menu/{entry.id}", json=body))

    async def set_slot(self, day: date, slot: str, meal_id: int | None) -> DayMenu:
        """Put a meal (or None to clear) in the lunch or dinner of a day, keeping the other slot."""
        if slot not in (LUNCH, DINNER):
            raise ValueError(f"unknown slot {slot!r}")
        if meal_id is not None:
            # The API answers HTTP 500 to a meal id that does not exist; this gives "Comida no encontrada" (404).
            await self._request("GET", f"/meals/{meal_id}")
        entry = await self._entry(day)
        lunch_id, dinner_id = merge_slot(entry, slot, meal_id)
        return await self._write_day(day, entry, lunch_id, dinner_id)

    async def swap_slots(self, src_day: date, src_slot: str, dst_day: date, dst_slot: str) -> None:
        """Swap the meals of two slots; when the destination is empty this is a move.

        Two different days are two writes: if the second fails the first is undone, so a meal is never lost.
        """
        for slot in (src_slot, dst_slot):
            if slot not in (LUNCH, DINNER):
                raise ValueError(f"unknown slot {slot!r}")
        if (src_day, src_slot) == (dst_day, dst_slot):
            return
        src_entry = await self._entry(src_day)
        dst_entry = src_entry if dst_day == src_day else await self._entry(dst_day)
        a, b = slot_meal_id(src_entry, src_slot), slot_meal_id(dst_entry, dst_slot)
        if a is None and b is None:
            return
        if src_day == dst_day:
            ids = {LUNCH: slot_meal_id(src_entry, LUNCH), DINNER: slot_meal_id(src_entry, DINNER)}
            ids[src_slot], ids[dst_slot] = b, a
            await self._write_day(src_day, src_entry, ids[LUNCH], ids[DINNER])
            return
        written = await self._write_day(src_day, src_entry, *merge_slot(src_entry, src_slot, b))
        try:
            await self._write_day(dst_day, dst_entry, *merge_slot(dst_entry, dst_slot, a))
        except ApiError:
            try:
                await self._write_day(src_day, written, *merge_slot(written, src_slot, a))
            except ApiError:
                pass  # best effort: the original error is the one worth reporting
            raise


async def _error_detail(resp: aiohttp.ClientResponse) -> str:
    """The API's own `detail` text for an error (e.g. "Comida no encontrada"), never the request headers."""
    try:
        data = await resp.json(content_type=None)
    except (aiohttp.ClientError, ValueError):
        return ""
    detail = data.get("detail") if isinstance(data, dict) else None
    return f" ({detail})" if isinstance(detail, str) else ""
