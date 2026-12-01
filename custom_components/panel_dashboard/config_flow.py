"""Config flow for Panel."""

from __future__ import annotations

import re
from typing import Any

import voluptuous as vol

from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.selector import (
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    SelectOptionDict,
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
    TextSelector,
)

from .const import (
    CONF_IDLE_TIMEOUT,
    CONF_SOURCE,
    CONF_TITLE,
    CONF_URL_PATH,
    DEFAULT_IDLE_TIMEOUT,
    DEFAULT_SOURCE,
    DEFAULT_TITLE,
    DEFAULT_URL_PATH,
    DOMAIN,
)
from .mirror import LOVELACE, MirrorDashboard, lovelace_dashboards

# Home Assistant requires a hyphen in dashboard URLs.
URL_PATH_RE = re.compile(r"^[a-z0-9_]+(-[a-z0-9_]+)+$")


def _source_options(hass: HomeAssistant, exclude: str | None) -> list[SelectOptionDict]:
    options = [SelectOptionDict(value=LOVELACE, label="Overview (built-in default)")]
    for key, dash in (lovelace_dashboards(hass) or {}).items():
        if key in (None, LOVELACE, exclude) or isinstance(dash, MirrorDashboard):
            continue
        conf = getattr(dash, "config", None) or {}
        title = conf.get("title") if isinstance(conf, dict) else None
        options.append(SelectOptionDict(value=key, label=f"{title or key} (/{key})"))
    return options


def _settings_schema(hass: HomeAssistant, exclude: str | None) -> dict[Any, Any]:
    return {
        vol.Required(CONF_SOURCE, default=DEFAULT_SOURCE): SelectSelector(
            SelectSelectorConfig(
                options=_source_options(hass, exclude),
                mode=SelectSelectorMode.DROPDOWN,
                custom_value=True,
            )
        ),
        vol.Required(CONF_IDLE_TIMEOUT, default=DEFAULT_IDLE_TIMEOUT): NumberSelector(
            NumberSelectorConfig(
                min=0, max=3600, step=5, unit_of_measurement="s", mode=NumberSelectorMode.BOX
            )
        ),
    }


class PanelConfigFlow(ConfigFlow, domain=DOMAIN):
    """Set up Panel."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Pick the dashboard URL, title, source and idle timeout."""
        errors: dict[str, str] = {}
        if user_input is not None:
            url_path = user_input[CONF_URL_PATH].strip().lower()
            registry = lovelace_dashboards(self.hass) or {}
            if not URL_PATH_RE.match(url_path):
                errors[CONF_URL_PATH] = "invalid_url_path"
            elif url_path in registry:
                errors[CONF_URL_PATH] = "url_path_taken"
            elif user_input[CONF_SOURCE] in (url_path,):
                errors[CONF_SOURCE] = "source_is_self"
            else:
                return self.async_create_entry(
                    title=user_input[CONF_TITLE].strip() or DEFAULT_TITLE,
                    data={
                        CONF_URL_PATH: url_path,
                        CONF_TITLE: user_input[CONF_TITLE].strip() or DEFAULT_TITLE,
                    },
                    options={
                        CONF_SOURCE: user_input[CONF_SOURCE],
                        CONF_IDLE_TIMEOUT: int(user_input[CONF_IDLE_TIMEOUT]),
                    },
                )

        schema = vol.Schema(
            {
                vol.Required(CONF_TITLE, default=DEFAULT_TITLE): TextSelector(),
                vol.Required(CONF_URL_PATH, default=DEFAULT_URL_PATH): TextSelector(),
                **_settings_schema(self.hass, None),
            }
        )
        return self.async_show_form(
            step_id="user",
            data_schema=self.add_suggested_values_to_schema(schema, user_input),
            errors=errors,
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        """Change source dashboard and idle timeout later."""
        return PanelOptionsFlow()


class PanelOptionsFlow(OptionsFlow):
    """Options for Panel."""

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Edit source dashboard and idle timeout."""
        url_path = self.config_entry.data[CONF_URL_PATH]
        errors: dict[str, str] = {}
        if user_input is not None:
            if user_input[CONF_SOURCE] == url_path:
                errors[CONF_SOURCE] = "source_is_self"
            else:
                return self.async_create_entry(
                    data={
                        CONF_SOURCE: user_input[CONF_SOURCE],
                        CONF_IDLE_TIMEOUT: int(user_input[CONF_IDLE_TIMEOUT]),
                    }
                )
        schema = vol.Schema(_settings_schema(self.hass, url_path))
        return self.async_show_form(
            step_id="init",
            data_schema=self.add_suggested_values_to_schema(
                schema, user_input or dict(self.config_entry.options)
            ),
            errors=errors,
        )
