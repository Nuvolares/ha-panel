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
from homeassistant.data_entry_flow import section
from homeassistant.helpers.selector import (
    BooleanSelector,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    SelectOptionDict,
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
    TextSelector,
    TextSelectorConfig,
)

from .const import (
    CONF_DEFAULT_DEVICES,
    CONF_DEFAULT_FOR,
    CONF_IDLE_TIMEOUT,
    CONF_HOME_VIEW,
    CONF_SOURCE,
    CONF_TAB_ENABLED,
    CONF_TAB_HIDDEN,
    CONF_TAB_STYLE,
    CONF_TAB_WIDTH,
    CONF_TAB_ICON,
    CONF_DOCK_ENABLED,
    CONF_DOCK_ON_SCROLL,
    CONF_DOCK_STYLE,
    CONF_DOCK_WIDTH,
    CONF_DOCK_SIZE,
    CONF_DOCK_HIDE_AFTER,
    CONF_TITLE,
    CONF_URL_PATH,
    DEFAULT_IDLE_TIMEOUT,
    DEFAULT_SOURCE,
    DEFAULT_TAB_STYLE,
    DEFAULT_TAB_WIDTH,
    DEFAULT_DOCK_ON_SCROLL,
    DEFAULT_DOCK_WIDTH,
    DEFAULT_DOCK_SIZE,
    DEFAULT_DOCK_HIDE_AFTER,
    DOCK_SCROLL_MODES,
    DEFAULT_TITLE,
    DEFAULT_URL_PATH,
    DEVICE_KINDS,
    DOMAIN,
)
from .devices import default_groups, device_label, device_list, hide_after_seconds
from .mirror import LOVELACE, MirrorDashboard, lovelace_dashboards, source_views, view_key

SECTION_TAB = "page_tab"
SECTION_DOCK = "bottom_menu"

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


async def _view_entries(hass: HomeAssistant, source: str) -> list[dict[str, Any]]:
    """Views for the page-tab list: read from the source dashboard, or else the
    list a Panel tablet last reported (e.g. for an auto-generated Overview)."""
    views = await source_views(hass, source)
    if views:
        return [
            {
                "key": view_key(views, i),
                "title": v.get("title") or (str(v["path"]) if v.get("path") is not None else None),
                "subview": bool(v.get("subview")),
            }
            for i, v in enumerate(views)
        ]
    devices = device_list(hass)
    return list(devices.views) if devices else []


# Select value for "no main page picked" (a select can't hold an empty string).
HOME_FIRST = "__first__"


def _home_value(value: Any) -> str:
    return "" if not value or value == HOME_FIRST else str(value)


def _view_options(
    views: list[dict[str, Any]], view_keys: list[str], skip_subviews: bool = False
) -> list[SelectOptionDict]:
    options = []
    for index, view in enumerate(views):
        if skip_subviews and view.get("subview"):
            continue
        name = view.get("title") or view.get("path") or f"View {index + 1}"
        extra = " (subview)" if view.get("subview") else ""
        options.append(SelectOptionDict(value=view_keys[index], label=f"{index + 1}. {name}{extra}"))
    return options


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
        """Edit source, idle timeout, default devices and the page tab."""
        url_path = self.config_entry.data[CONF_URL_PATH]
        current = dict(self.config_entry.options)
        current[CONF_DEFAULT_FOR] = default_groups(current.get(CONF_DEFAULT_FOR))
        selected = list(current.get(CONF_DEFAULT_DEVICES, []))
        devices = device_list(self.hass)
        known = devices.sorted() if devices else []
        hidden = list(current.get(CONF_TAB_HIDDEN, []))
        views = await _view_entries(self.hass, current.get(CONF_SOURCE, DEFAULT_SOURCE))
        view_keys = [v["key"] for v in views]
        errors: dict[str, str] = {}
        if user_input is not None:
            tab = user_input.get(SECTION_TAB, {})
            dock = user_input.get(SECTION_DOCK, {})
            if "tab_views" in tab:
                # Stored as the views to leave out, so new views get the tab.
                shown = set(tab["tab_views"])
                hidden = [key for key in view_keys if key not in shown]
            if user_input[CONF_SOURCE] == url_path:
                errors[CONF_SOURCE] = "source_is_self"
            else:
                return self.async_create_entry(
                    data={
                        CONF_SOURCE: user_input[CONF_SOURCE],
                        CONF_IDLE_TIMEOUT: int(user_input[CONF_IDLE_TIMEOUT]),
                        # Without a view list the field isn't shown: keep what was there.
                        CONF_HOME_VIEW: _home_value(
                            user_input.get(CONF_HOME_VIEW, current.get(CONF_HOME_VIEW))
                        ),
                        CONF_DEFAULT_FOR: default_groups(user_input.get(CONF_DEFAULT_FOR)),
                        # Without known devices the field isn't shown: keep what was there.
                        CONF_DEFAULT_DEVICES: list(user_input.get(CONF_DEFAULT_DEVICES, selected)),
                        CONF_TAB_ENABLED: bool(tab.get(CONF_TAB_ENABLED, False)),
                        CONF_TAB_HIDDEN: hidden,
                        CONF_TAB_STYLE: (tab.get(CONF_TAB_STYLE) or DEFAULT_TAB_STYLE).strip(),
                        CONF_TAB_WIDTH: int(tab.get(CONF_TAB_WIDTH, DEFAULT_TAB_WIDTH)),
                        CONF_TAB_ICON: bool(tab.get(CONF_TAB_ICON, True)),
                        CONF_DOCK_ENABLED: bool(dock.get(CONF_DOCK_ENABLED, False)),
                        CONF_DOCK_ON_SCROLL: dock.get(CONF_DOCK_ON_SCROLL, DEFAULT_DOCK_ON_SCROLL),
                        CONF_DOCK_WIDTH: int(dock.get(CONF_DOCK_WIDTH, DEFAULT_DOCK_WIDTH)),
                        CONF_DOCK_SIZE: int(dock.get(CONF_DOCK_SIZE, DEFAULT_DOCK_SIZE)),
                        CONF_DOCK_HIDE_AFTER: int(dock.get(CONF_DOCK_HIDE_AFTER, DEFAULT_DOCK_HIDE_AFTER)),
                        CONF_DOCK_STYLE: (dock.get(CONF_DOCK_STYLE) or "").strip(),
                    }
                )

        fields = _settings_schema(self.hass, url_path)
        if views:
            # The view Panel opens on and returns to; views before it sit to its left.
            current[CONF_HOME_VIEW] = current.get(CONF_HOME_VIEW) or HOME_FIRST
            fields[vol.Required(CONF_HOME_VIEW, default=HOME_FIRST)] = SelectSelector(
                SelectSelectorConfig(
                    options=[SelectOptionDict(value=HOME_FIRST, label="First view")]
                    + _view_options(views, view_keys, skip_subviews=True),
                    mode=SelectSelectorMode.DROPDOWN,
                )
            )
        # Tick any combination of groups; ticked devices below are added on top.
        fields[vol.Optional(CONF_DEFAULT_FOR, default=[])] = SelectSelector(
            SelectSelectorConfig(
                options=list(DEVICE_KINDS),
                multiple=True,
                mode=SelectSelectorMode.LIST,
                translation_key=CONF_DEFAULT_FOR,
            )
        )
        if known:
            fields[vol.Optional(CONF_DEFAULT_DEVICES, default=[])] = SelectSelector(
                SelectSelectorConfig(
                    options=[
                        SelectOptionDict(value=device_id, label=device_label(info))
                        for device_id, info in known
                    ],
                    multiple=True,
                    mode=SelectSelectorMode.LIST,
                )
            )
        schema = self.add_suggested_values_to_schema(vol.Schema(fields), user_input or current)
        schema = schema.extend(
            {
                vol.Required(SECTION_TAB): section(
                    self._tab_schema(current, views, view_keys), {"collapsed": False}
                ),
                vol.Required(SECTION_DOCK): section(self._dock_schema(current), {"collapsed": False}),
            }
        )
        return self.async_show_form(
            step_id="init",
            data_schema=schema,
            description_placeholders={"device_count": str(len(known))},
            errors=errors,
        )

    @staticmethod
    def _dock_schema(current: dict[str, Any]) -> vol.Schema:
        """The bottom menu section (suggested values set by hand: it's nested)."""

        def suggest(value: Any) -> dict[str, Any]:
            return {"suggested_value": value}

        return vol.Schema(
            {
                vol.Required(
                    CONF_DOCK_ENABLED,
                    default=False,
                    description=suggest(bool(current.get(CONF_DOCK_ENABLED))),
                ): BooleanSelector(),
                vol.Required(
                    CONF_DOCK_ON_SCROLL,
                    default=DEFAULT_DOCK_ON_SCROLL,
                    description=suggest(
                        "fade" if current.get(CONF_DOCK_ON_SCROLL) == "fade" else DEFAULT_DOCK_ON_SCROLL
                    ),
                ): SelectSelector(
                    SelectSelectorConfig(
                        options=list(DOCK_SCROLL_MODES),
                        mode=SelectSelectorMode.DROPDOWN,
                        translation_key=CONF_DOCK_ON_SCROLL,
                    )
                ),
                vol.Optional(
                    CONF_DOCK_WIDTH,
                    default=DEFAULT_DOCK_WIDTH,
                    description=suggest(current.get(CONF_DOCK_WIDTH, DEFAULT_DOCK_WIDTH)),
                ): NumberSelector(
                    NumberSelectorConfig(
                        min=30, max=100, step=1, unit_of_measurement="%", mode=NumberSelectorMode.SLIDER
                    )
                ),
                vol.Optional(
                    CONF_DOCK_SIZE,
                    default=DEFAULT_DOCK_SIZE,
                    description=suggest(current.get(CONF_DOCK_SIZE, DEFAULT_DOCK_SIZE)),
                ): NumberSelector(
                    NumberSelectorConfig(
                        min=40, max=88, step=2, unit_of_measurement="px", mode=NumberSelectorMode.SLIDER
                    )
                ),
                vol.Optional(
                    CONF_DOCK_HIDE_AFTER,
                    default=DEFAULT_DOCK_HIDE_AFTER,
                    description=suggest(hide_after_seconds(current)),
                ): NumberSelector(
                    NumberSelectorConfig(
                        min=0, max=3600, step=5, unit_of_measurement="s", mode=NumberSelectorMode.BOX
                    )
                ),
                vol.Optional(
                    CONF_DOCK_STYLE, description=suggest(current.get(CONF_DOCK_STYLE, ""))
                ): TextSelector(TextSelectorConfig(multiline=True)),
            }
        )

    @staticmethod
    def _tab_schema(
        current: dict[str, Any], views: list[dict[str, Any]], view_keys: list[str]
    ) -> vol.Schema:
        """The page tab section (suggested values set by hand: it's nested)."""

        def suggest(value: Any) -> dict[str, Any]:
            return {"suggested_value": value}

        hidden = set(current.get(CONF_TAB_HIDDEN, []))
        fields: dict[Any, Any] = {
            vol.Required(
                CONF_TAB_ENABLED, default=False, description=suggest(bool(current.get(CONF_TAB_ENABLED)))
            ): BooleanSelector(),
        }
        if views:
            options = _view_options(views, view_keys)
            fields[
                vol.Optional(
                    "tab_views", default=[], description=suggest([k for k in view_keys if k not in hidden])
                )
            ] = SelectSelector(
                SelectSelectorConfig(options=options, multiple=True, mode=SelectSelectorMode.LIST)
            )
        fields[
            vol.Required(
                CONF_TAB_ICON, default=True, description=suggest(bool(current.get(CONF_TAB_ICON, True)))
            )
        ] = BooleanSelector()
        fields[
            vol.Optional(
                CONF_TAB_WIDTH,
                default=DEFAULT_TAB_WIDTH,
                description=suggest(current.get(CONF_TAB_WIDTH, DEFAULT_TAB_WIDTH)),
            )
        ] = NumberSelector(
            NumberSelectorConfig(
                min=15, max=100, step=1, unit_of_measurement="%", mode=NumberSelectorMode.SLIDER
            )
        )
        fields[
            vol.Optional(
                CONF_TAB_STYLE,
                default=DEFAULT_TAB_STYLE,
                description=suggest(current.get(CONF_TAB_STYLE, DEFAULT_TAB_STYLE)),
            )
        ] = TextSelector(TextSelectorConfig(multiline=True))
        return vol.Schema(fields)
