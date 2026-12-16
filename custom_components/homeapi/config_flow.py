"""Config flow: nothing to ask. The menu lives in a file inside the Home Assistant config folder."""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.core import callback

from .const import (
    DEFAULT_CREDENTIALS,
    DOMAIN,
    OPT_CAL_CREDENTIALS,
    OPT_CAL_DINNER,
    OPT_CAL_ENABLED,
    OPT_CAL_ID,
    OPT_CAL_LUNCH,
    OPT_CAL_MINUTES,
)

TITLE = "HomeAPI"


class HomeApiConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        if user_input is not None:
            return self.async_create_entry(title=TITLE, data={})
        return self.async_show_form(step_id="user")

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return HomeApiOptionsFlow()


class HomeApiOptionsFlow(OptionsFlow):
    """Google Calendar publication. Off by default: the menu works without it."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(data=user_input)
        o = self.config_entry.options
        schema = vol.Schema(
            {
                vol.Required(OPT_CAL_ENABLED, default=o.get(OPT_CAL_ENABLED, False)): bool,
                vol.Optional(OPT_CAL_ID, default=o.get(OPT_CAL_ID, "")): str,
                vol.Optional(OPT_CAL_CREDENTIALS, default=o.get(OPT_CAL_CREDENTIALS, DEFAULT_CREDENTIALS)): str,
                vol.Optional(OPT_CAL_LUNCH, default=o.get(OPT_CAL_LUNCH, "14:00")): str,
                vol.Optional(OPT_CAL_DINNER, default=o.get(OPT_CAL_DINNER, "21:00")): str,
                vol.Optional(OPT_CAL_MINUTES, default=o.get(OPT_CAL_MINUTES, 60)): vol.All(vol.Coerce(int), vol.Range(min=5, max=480)),
            }
        )
        return self.async_show_form(step_id="init", data_schema=schema)
