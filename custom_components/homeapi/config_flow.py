"""Config flow: the API address and key, checked against the API before the entry is created."""

from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.selector import TextSelector, TextSelectorConfig, TextSelectorType

from .const import CONF_API_KEY, CONF_URL, DOMAIN
from .logic.client import ApiError, HomeApiClient, connection_problem

TITLE = "HomeAPI"


async def _check(hass: HomeAssistant, url: str, key: str) -> str | None:
    """None when the API answers and accepts the key, otherwise the error key to show."""
    try:
        await HomeApiClient(async_get_clientsession(hass), url, key, timeout=5.0).check_connection()
    except ApiError as err:
        return connection_problem(err)
    return None


def _schema(url: str = "", key: str = "") -> vol.Schema:
    # Selectors, not `cv.url`: a form's schema is serialized for the browser and a plain validator cannot be.
    return vol.Schema(
        {
            vol.Required(CONF_URL, default=url): TextSelector(TextSelectorConfig(type=TextSelectorType.URL)),
            vol.Required(CONF_API_KEY, default=key): TextSelector(TextSelectorConfig(type=TextSelectorType.PASSWORD)),
        }
    )


def _valid_url(url: str) -> bool:
    try:
        cv.url(url)
    except vol.Invalid:
        return False
    return True


class HomeApiConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def _validated(self, user_input: dict[str, Any]) -> str | None:
        if not _valid_url(user_input[CONF_URL]):
            return "invalid_url"
        return await _check(self.hass, user_input[CONF_URL], user_input[CONF_API_KEY])

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        errors: dict[str, str] = {}
        if user_input is not None:
            error = await self._validated(user_input)
            if error is None:
                return self.async_create_entry(title=TITLE, data=user_input)
            errors["base"] = error
        user_input = user_input or {}
        schema = _schema(user_input.get(CONF_URL, "http://192.168.0.16:8000"), user_input.get(CONF_API_KEY, ""))
        return self.async_show_form(step_id="user", data_schema=schema, errors=errors)

    async def async_step_reconfigure(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        entry = self._get_reconfigure_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            error = await self._validated(user_input)
            if error is None:
                return self.async_update_reload_and_abort(entry, data_updates=user_input)
            errors["base"] = error
        current = user_input or entry.data
        schema = _schema(current.get(CONF_URL, ""), current.get(CONF_API_KEY, ""))
        return self.async_show_form(step_id="reconfigure", data_schema=schema, errors=errors)
