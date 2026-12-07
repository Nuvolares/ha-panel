"""Panel: a swipeable, chrome-free mirror of your dashboard for wall tablets."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import voluptuous as vol

from homeassistant.components import frontend, websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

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
    DEFAULT_ICON,
    DEFAULT_IDLE_TIMEOUT,
    DEFAULT_SOURCE,
    DEFAULT_TAB_STYLE,
    DEFAULT_TAB_WIDTH,
    DEFAULT_DOCK_WIDTH,
    DEFAULT_DOCK_SIZE,
    DEFAULT_TITLE,
    DOMAIN,
    EVENT_LOVELACE_UPDATED,
    SCRIPT_NAME,
    STATIC_URL,
    VERSION,
)
from .devices import (
    DATA_DEVICES,
    DeviceList,
    default_groups,
    device_list,
    hide_after_seconds,
    is_default_for,
)
from .mirror import (
    dashboards_collection,
    find_dashboard_item,
    install_mirror,
    lovelace_dashboards,
    remove_mirror,
    source_key,
)

_LOGGER = logging.getLogger(__name__)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

SCRIPT_URL = f"{STATIC_URL}/{SCRIPT_NAME}?v={VERSION}"

type PanelConfigEntry = ConfigEntry


def _settings(entry: ConfigEntry) -> dict[str, Any]:
    """Merge setup data with options (options win)."""
    merged = {**entry.data, **entry.options}
    return {
        CONF_URL_PATH: entry.data[CONF_URL_PATH],
        CONF_TITLE: entry.data.get(CONF_TITLE, DEFAULT_TITLE),
        CONF_SOURCE: merged.get(CONF_SOURCE, DEFAULT_SOURCE),
        CONF_IDLE_TIMEOUT: int(merged.get(CONF_IDLE_TIMEOUT, DEFAULT_IDLE_TIMEOUT)),
        CONF_HOME_VIEW: str(merged.get(CONF_HOME_VIEW) or ""),
        CONF_DEFAULT_FOR: default_groups(merged.get(CONF_DEFAULT_FOR)),
        CONF_DEFAULT_DEVICES: list(merged.get(CONF_DEFAULT_DEVICES, [])),
        CONF_TAB_ENABLED: bool(merged.get(CONF_TAB_ENABLED, False)),
        CONF_TAB_HIDDEN: list(merged.get(CONF_TAB_HIDDEN, [])),
        CONF_TAB_STYLE: str(merged.get(CONF_TAB_STYLE, DEFAULT_TAB_STYLE)),
        CONF_TAB_WIDTH: int(merged.get(CONF_TAB_WIDTH, DEFAULT_TAB_WIDTH)),
        CONF_TAB_ICON: bool(merged.get(CONF_TAB_ICON, True)),
        CONF_DOCK_ENABLED: bool(merged.get(CONF_DOCK_ENABLED, False)),
        # "minimize" (0.5.0) was dropped: it now means "stay".
        CONF_DOCK_ON_SCROLL: "fade" if merged.get(CONF_DOCK_ON_SCROLL) == "fade" else "stay",
        CONF_DOCK_WIDTH: int(merged.get(CONF_DOCK_WIDTH, DEFAULT_DOCK_WIDTH)),
        CONF_DOCK_SIZE: int(merged.get(CONF_DOCK_SIZE, DEFAULT_DOCK_SIZE)),
        CONF_DOCK_HIDE_AFTER: hide_after_seconds(merged),
        CONF_DOCK_STYLE: str(merged.get(CONF_DOCK_STYLE) or ""),
    }


def _entry(hass: HomeAssistant) -> ConfigEntry | None:
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    return entries[0] if entries else None


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Serve the frontend script and register the websocket command (once per run)."""
    await hass.http.async_register_static_paths(
        [StaticPathConfig(STATIC_URL, str(Path(__file__).parent / "frontend"), False)]
    )
    websocket_api.async_register_command(hass, ws_get_config)
    websocket_api.async_register_command(hass, ws_report_views)
    devices = DeviceList(hass)
    await devices.async_load()
    hass.data[DATA_DEVICES] = devices
    return True


async def _async_ensure_dashboard(hass: HomeAssistant, settings: dict[str, Any]) -> None:
    """Create the Panel dashboard if it doesn't exist yet."""
    url_path = settings[CONF_URL_PATH]
    registry = lovelace_dashboards(hass)
    if registry is not None and url_path in registry:
        return
    coll = dashboards_collection(hass)
    if coll is None:
        _LOGGER.warning(
            "Couldn't reach Lovelace's dashboard list; Panel will create /%s the next "
            "time an admin opens Home Assistant in a browser",
            url_path,
        )
        return
    if find_dashboard_item(coll, url_path):
        return
    try:
        await coll.async_create_item(
            {
                "url_path": url_path,
                "title": settings[CONF_TITLE],
                "icon": DEFAULT_ICON,
                "show_in_sidebar": True,
                "require_admin": False,
                "mode": "storage",
            }
        )
    except Exception:  # noqa: BLE001 - never break setup over this
        _LOGGER.exception("Couldn't create the Panel dashboard /%s", url_path)


async def async_setup_entry(hass: HomeAssistant, entry: PanelConfigEntry) -> bool:
    """Create/mirror the dashboard and load the frontend script on every page."""
    settings = _settings(entry)
    url_path = settings[CONF_URL_PATH]

    # Lovelace is a dependency, so its dashboards are loaded by now.
    await _async_ensure_dashboard(hass, settings)
    if install_mirror(hass, url_path, settings[CONF_SOURCE]):
        # Tell open browsers to reload the dashboard's config.
        hass.bus.async_fire(EVENT_LOVELACE_UPDATED, {"url_path": url_path})

    @callback
    def _forward_update(event: Event) -> None:
        """When the source dashboard is saved, refresh the Panel dashboard too."""
        changed = event.data.get("url_path")
        if changed == url_path:
            return
        if source_key(changed) == source_key(_settings(entry)[CONF_SOURCE]):
            # A dashboard update may have replaced our proxy; put it back first.
            install_mirror(hass, url_path, _settings(entry)[CONF_SOURCE])
            hass.bus.async_fire(EVENT_LOVELACE_UPDATED, {"url_path": url_path})

    entry.async_on_unload(hass.bus.async_listen(EVENT_LOVELACE_UPDATED, _forward_update))
    entry.async_on_unload(entry.add_update_listener(_async_options_updated))

    frontend.add_extra_js_url(hass, SCRIPT_URL)
    return True


async def _async_options_updated(hass: HomeAssistant, entry: PanelConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: PanelConfigEntry) -> bool:
    """Stop mirroring and stop loading the script."""
    frontend.remove_extra_js_url(hass, SCRIPT_URL)
    remove_mirror(hass, entry.data[CONF_URL_PATH])
    return True


async def async_remove_entry(hass: HomeAssistant, entry: PanelConfigEntry) -> None:
    """Delete the Panel dashboard when the integration is removed."""
    coll = dashboards_collection(hass)
    if coll is None:
        return
    item = find_dashboard_item(coll, entry.data[CONF_URL_PATH])
    if item is None:
        return
    try:
        await coll.async_delete_item(item["id"])
    except Exception:  # noqa: BLE001
        _LOGGER.exception("Couldn't delete the Panel dashboard")


def _dashboard_title(registry: dict[str | None, Any], source: str) -> str:
    """Human name of the source dashboard, for the debug overlay."""
    key = source_key(source)
    if key is None:
        return "Overview (/lovelace)"
    conf = getattr(registry.get(key), "config", None)
    title = conf.get("title") if isinstance(conf, dict) else None
    return f"{title or key} (/{key})"


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/config",
        # Optional: the browser/app asking, so Panel can know it and be its default.
        vol.Optional("device_id"): vol.All(str, vol.Length(min=8, max=64)),
        vol.Optional("device_name"): vol.All(str, vol.Length(max=80)),
        vol.Optional("device_kind"): vol.In(["phone", "tablet", "desktop"]),
    }
)
@websocket_api.async_response
async def ws_get_config(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Give the frontend script its settings (and re-assert the mirror)."""
    entry = _entry(hass)
    if entry is None:
        connection.send_result(msg["id"], {"enabled": False})
        return
    settings = _settings(entry)
    url_path = settings[CONF_URL_PATH]
    if install_mirror(hass, url_path, settings[CONF_SOURCE]):
        hass.bus.async_fire(EVENT_LOVELACE_UPDATED, {"url_path": url_path})
    registry = lovelace_dashboards(hass) or {}
    device_id = msg.get("device_id")
    kind = msg.get("device_kind")
    devices = device_list(hass)
    if device_id and devices is not None:
        user = connection.user.name if connection.user else None
        devices.seen(device_id, msg.get("device_name") or "Unknown device", kind or "desktop", user)
    connection.send_result(
        msg["id"],
        {
            "enabled": True,
            "version": VERSION,
            "url_path": url_path,
            "title": settings[CONF_TITLE],
            "icon": DEFAULT_ICON,
            "idle_timeout": settings[CONF_IDLE_TIMEOUT],
            "home_view": settings[CONF_HOME_VIEW],
            "dashboard_exists": url_path in registry,
            "source": settings[CONF_SOURCE],
            "source_title": _dashboard_title(registry, settings[CONF_SOURCE]),
            "default_for": settings[CONF_DEFAULT_FOR],
            "tab": {
                "enabled": settings[CONF_TAB_ENABLED],
                "hidden": settings[CONF_TAB_HIDDEN],
                "style": settings[CONF_TAB_STYLE],
                "width": settings[CONF_TAB_WIDTH],
                "show_icon": settings[CONF_TAB_ICON],
            },
            "dock": {
                "enabled": settings[CONF_DOCK_ENABLED],
                "on_scroll": settings[CONF_DOCK_ON_SCROLL],
                "width": settings[CONF_DOCK_WIDTH],
                "size": settings[CONF_DOCK_SIZE],
                "hide_after": settings[CONF_DOCK_HIDE_AFTER],
                "style": settings[CONF_DOCK_STYLE] or settings[CONF_TAB_STYLE],
            },
            "default_here": is_default_for(
                settings[CONF_DEFAULT_FOR], settings[CONF_DEFAULT_DEVICES], device_id, kind
            ),
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/views",
        vol.Required("views"): vol.All(
            [
                {
                    vol.Required("key"): vol.All(str, vol.Length(max=100)),
                    vol.Optional("title"): vol.Any(None, vol.All(str, vol.Length(max=100))),
                    vol.Optional("icon"): vol.Any(None, vol.All(str, vol.Length(max=100))),
                    vol.Optional("subview"): bool,
                }
            ],
            vol.Length(max=100),
        ),
    }
)
@callback
def ws_report_views(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """A Panel tablet tells us which views it shows, for the options page."""
    devices = device_list(hass)
    if devices is not None:
        devices.set_views(
            [
                {
                    "key": v["key"],
                    "title": v.get("title"),
                    "icon": v.get("icon"),
                    "subview": bool(v.get("subview")),
                }
                for v in msg["views"]
            ]
        )
    connection.send_result(msg["id"])
