"""Panel: swipeable, chrome-free mirrors of your dashboards for wall tablets."""

from __future__ import annotations

import asyncio
from datetime import timedelta
import logging
from pathlib import Path
from typing import Any

import voluptuous as vol

from homeassistant.components import frontend, websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.helpers.typing import ConfigType

from .const import (
    CONF_BELL_CAMERA,
    CONF_BELL_ENABLED,
    CONF_BELL_ENTITY,
    CONF_BELL_HIDDEN,
    CONF_BELL_HOLD,
    CONF_BELL_SOUND,
    CONF_BELL_STATE,
    CONF_BELL_STILL,
    CONF_DEFAULT_FOR,
    CONF_DOCK_ENABLED,
    CONF_DOCK_HIDE_AFTER,
    CONF_DOCK_ON_SCROLL,
    CONF_DOCK_SIZE,
    CONF_DOCK_STYLE,
    CONF_DOCK_WIDTH,
    CONF_HOME_VIEW,
    CONF_IDLE_TIMEOUT,
    CONF_NAV,
    CONF_SOURCE,
    CONF_TAB_ENABLED,
    CONF_TAB_HIDDEN,
    CONF_TAB_ICON,
    CONF_TAB_STYLE,
    CONF_TAB_WIDTH,
    CONF_TITLE,
    CONF_URL_PATH,
    CONF_VOICE_DEVICES,
    CONF_VOICE_ENABLED,
    CONF_VOICE_SATS,
    DEFAULT_ICON,
    DOMAIN,
    EVENT_LOVELACE_UPDATED,
    SCRIPT_NAME,
    STATIC_URL,
    VERSION,
)
from .devices import DATA_DEVICES, DeviceList, default_groups, device_list
from .mirror import (
    dashboards_collection,
    find_dashboard_item,
    install_mirror,
    key_map,
    lovelace_dashboards,
    remove_mirror,
    source_key,
    source_views,
)
from .settings import (
    DEFAULT_PANEL,
    HIDDEN_VIEWS,
    MAIN,
    PANELS,
    all_paths,
    assigned_panel,
    default_here,
    device_settings,
    panel_settings,
    raw_options,
    show_on,
)
from .voice import (
    async_pair,
    async_update_navigation,
    assignments,
    hub,
    link_from_page,
    register_services,
    scan_paths,
    stop_navigation,
    vaca_satellites,
    voice_config,
    watch_paths,
    ws_subscribe,
    ws_timer_cancel,
    ws_timers,
    ws_where,
)

_LOGGER = logging.getLogger(__name__)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

SCRIPT_URL = f"{STATIC_URL}/{SCRIPT_NAME}?v={VERSION}"
DATA_INSTALLED = f"{DOMAIN}_installed"  # url paths whose mirror this run installed

type PanelConfigEntry = ConfigEntry


def _entry(hass: HomeAssistant) -> ConfigEntry | None:
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    return entries[0] if entries else None


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Serve the frontend script and register the websocket commands (once per run)."""
    await hass.http.async_register_static_paths(
        [StaticPathConfig(STATIC_URL, str(Path(__file__).parent / "frontend"), False)]
    )
    websocket_api.async_register_command(hass, ws_get_config)
    websocket_api.async_register_command(hass, ws_report_views)
    websocket_api.async_register_command(hass, ws_subscribe)
    websocket_api.async_register_command(hass, ws_timers)
    websocket_api.async_register_command(hass, ws_timer_cancel)
    websocket_api.async_register_command(hass, ws_where)
    register_services(hass)
    devices = DeviceList(hass)
    await devices.async_load()
    hass.data[DATA_DEVICES] = devices
    return True


async def _async_ensure_dashboard(hass: HomeAssistant, url_path: str, title: str) -> None:
    """Create a Panel dashboard if it doesn't exist yet."""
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
                "title": title,
                "icon": DEFAULT_ICON,
                "show_in_sidebar": True,
                "require_admin": False,
                "mode": "storage",
            }
        )
    except Exception:  # noqa: BLE001 - never break setup over this
        _LOGGER.exception("Couldn't create the Panel dashboard /%s", url_path)


async def async_delete_dashboard(hass: HomeAssistant, url_path: str) -> None:
    """Delete a Panel dashboard (when its Panel or the integration is removed)."""
    remove_mirror(hass, url_path)
    coll = dashboards_collection(hass)
    item = find_dashboard_item(coll, url_path) if coll is not None else None
    if item is None:
        return
    try:
        await coll.async_delete_item(item["id"])
    except Exception:  # noqa: BLE001
        _LOGGER.exception("Couldn't delete the Panel dashboard /%s", url_path)


async def async_rename_dashboard(hass: HomeAssistant, url_path: str, title: str) -> None:
    """Show a Panel's new name in the sidebar and the dashboard list."""
    coll = dashboards_collection(hass)
    item = find_dashboard_item(coll, url_path) if coll is not None else None
    if item is None:
        return
    try:
        await coll.async_update_item(item["id"], {"title": title})
    except Exception:  # noqa: BLE001
        _LOGGER.exception("Couldn't rename the Panel dashboard /%s", url_path)


async def async_setup_entry(hass: HomeAssistant, entry: PanelConfigEntry) -> bool:
    """Create/mirror every Panel's dashboard and load the frontend script on every page."""
    opts = raw_options(entry)
    installed: list[str] = []
    # Lovelace is a dependency, so its dashboards are loaded by now.
    for panel_id in opts[PANELS]:
        settings = panel_settings(opts, panel_id)
        url_path = settings[CONF_URL_PATH]
        await _async_ensure_dashboard(hass, url_path, settings[CONF_TITLE])
        if install_mirror(hass, url_path, settings[CONF_SOURCE], settings[HIDDEN_VIEWS]):
            # Tell open browsers to reload the dashboard's config.
            hass.bus.async_fire(EVENT_LOVELACE_UPDATED, {"url_path": url_path})
        installed.append(url_path)
    hass.data[DATA_INSTALLED] = installed

    @callback
    def _forward_update(event: Event) -> None:
        """When a source dashboard is saved, refresh the Panels that mirror it."""
        changed = event.data.get("url_path")
        current = raw_options(entry)
        if changed in all_paths(current):
            return
        refreshed = False
        for panel_id in current[PANELS]:
            settings = panel_settings(current, panel_id)
            if source_key(changed) == source_key(settings[CONF_SOURCE]):
                # A dashboard update may have replaced our proxy; put it back first.
                install_mirror(hass, settings[CONF_URL_PATH], settings[CONF_SOURCE], settings[HIDDEN_VIEWS])
                hass.bus.async_fire(EVENT_LOVELACE_UPDATED, {"url_path": settings[CONF_URL_PATH]})
                refreshed = True
        if refreshed:
            hass.async_create_task(async_refresh_navigation(hass))

    entry.async_on_unload(hass.bus.async_listen(EVENT_LOVELACE_UPDATED, _forward_update))
    entry.async_on_unload(entry.add_update_listener(_async_options_updated))

    h = hub(hass)
    h.settings = lambda: raw_options(entry)
    _migrate_voice_devices(hass, opts)

    async def _pair(force: bool = False) -> None:
        current = raw_options(entry)
        # Each unlinked tablet is asked to open the Panel set for it (General if none).
        def url_for(satellite: str) -> str:
            return panel_settings(current, assigned_panel(current, None, None, satellite))[CONF_URL_PATH]

        await async_pair(hass, url_for, force)

    async def _on_link() -> None:
        await async_refresh_navigation(hass)

    h.pair = _pair
    h.on_link = _on_link
    # Tablets that show a Panel link id in their reported address link themselves.
    entry.async_on_unload(watch_paths(hass))

    async def _start(_event: Event | None = None) -> None:
        await async_refresh_navigation(hass)
        scan_paths(hass)
        await asyncio.sleep(30)  # give the tablets' apps time to reconnect after a restart
        scan_paths(hass)
        await _pair()

    async def _every_5_min(_now: Any) -> None:
        scan_paths(hass)
        await _pair()  # tablets that were off, or are new

    entry.async_on_unload(async_track_time_interval(hass, _every_5_min, timedelta(minutes=5)))
    if hass.is_running:
        entry.async_create_background_task(hass, _start(), "panel_dashboard start")
    else:

        async def _started(_event: Event) -> None:
            entry.async_create_background_task(hass, _start(), "panel_dashboard start")

        hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STARTED, _started)

    frontend.add_extra_js_url(hass, SCRIPT_URL)
    return True


def _migrate_voice_devices(hass: HomeAssistant, opts: dict[str, Any]) -> None:
    """0.10/early 0.11 stored {Panel device: satellite} picks; turn them into links."""
    devices = device_list(hass)
    legacy = opts.get(CONF_VOICE_DEVICES) or {}
    if devices is None or not isinstance(legacy, dict):
        return
    for panel_id, satellite in legacy.items():
        if (
            isinstance(satellite, str)
            and satellite.startswith("assist_satellite.")
            and satellite not in devices.links
        ):
            devices.link(panel_id, satellite)
            _LOGGER.info("Panel: kept your earlier choice: %s shows on %s", satellite, panel_id)


async def async_refresh_navigation(hass: HomeAssistant) -> None:
    """Keep "show me the <view>" sentences in line with the Panels' views."""
    entry = _entry(hass)
    if entry is None:
        return
    opts = raw_options(entry)
    from .config_flow import _view_entries  # noqa: PLC0415 - avoid a circular import

    views: list[dict[str, Any]] = []
    # On when any VACA tablet has voice navigation on (its own settings).
    enabled = any(
        s[CONF_VOICE_ENABLED] and s[CONF_NAV]
        for s in (device_settings(opts, None, None, None, sat)[1] for sat in vaca_satellites(hass))
    )
    for panel_id in opts[PANELS]:
        settings = panel_settings(opts, panel_id)
        try:
            views += await _view_entries(hass, settings[CONF_SOURCE], settings[CONF_URL_PATH])
        except Exception:  # noqa: BLE001
            _LOGGER.debug("Panel: couldn't read the views for voice navigation", exc_info=True)
    # Registered even before a tablet is linked: then the reply says what's missing,
    # instead of the conversation agent answering that it can't show pages.
    await async_update_navigation(hass, views, enabled)


async def _async_options_updated(hass: HomeAssistant, entry: PanelConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: PanelConfigEntry) -> bool:
    """Stop mirroring and stop loading the script."""
    frontend.remove_extra_js_url(hass, SCRIPT_URL)
    for url_path in hass.data.pop(DATA_INSTALLED, []):
        remove_mirror(hass, url_path)
    stop_navigation(hass)
    h = hub(hass)
    h.settings = lambda: None
    h.pair = None
    h.on_link = None
    return True


async def async_remove_entry(hass: HomeAssistant, entry: PanelConfigEntry) -> None:
    """Delete every Panel dashboard when the integration is removed."""
    for url_path in all_paths(raw_options(entry)):
        await async_delete_dashboard(hass, url_path)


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
        # Which app the page runs in; Panel runs in those ticked under Show Panel on.
        vol.Optional("device_app", default="browser"): vol.In(["ha_app", "vaca", "browser"]),
        # Set by a page inside a View Assist Companion App that Panel has linked.
        vol.Optional("satellite"): vol.All(str, vol.Length(max=255)),
        # The dashboard the page is on: if it is a Panel, that Panel's settings.
        vol.Optional("url_path"): vol.All(str, vol.Length(max=100)),
    }
)
@websocket_api.async_response
async def ws_get_config(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Give the frontend script the settings for its device (and re-assert the mirror)."""
    entry = _entry(hass)
    if entry is None:
        connection.send_result(msg["id"], {"enabled": False})
        return
    opts = raw_options(entry)
    device_id = msg.get("device_id")
    kind = msg.get("device_kind")
    devices = device_list(hass)
    if device_id and devices is not None:
        user = connection.user.name if connection.user else None
        if msg.get("satellite"):
            link_from_page(hass, device_id, msg["satellite"])  # first: a linked page counts as VACA
        devices.seen(
            device_id,
            msg.get("device_name") or "Unknown device",
            kind or "desktop",
            user,
            msg["device_app"],
            show_on(opts),
        )
    # A page inside a VACA tablet also gets what is set for that tablet.
    satellite = next((s for s, d in (devices.links if devices else {}).items() if d == device_id), None)
    panel_id, settings = device_settings(opts, device_id, kind, msg.get("url_path"), satellite)
    url_path = settings[CONF_URL_PATH]
    if settings[HIDDEN_VIEWS]:
        # The settings name views by their place in the source; this Panel shows fewer.
        source = await source_views(hass, settings[CONF_SOURCE])
        if source:
            keys = key_map(source, settings[HIDDEN_VIEWS])
            home = settings[CONF_HOME_VIEW]
            settings[CONF_HOME_VIEW] = keys.get(home, "") if home else ""
            settings[CONF_TAB_HIDDEN] = [keys[k] for k in settings[CONF_TAB_HIDDEN] if k in keys]
            settings[CONF_BELL_HIDDEN] = [keys[k] for k in settings[CONF_BELL_HIDDEN] if k in keys]
    if install_mirror(hass, url_path, settings[CONF_SOURCE], settings[HIDDEN_VIEWS]):
        hass.bus.async_fire(EVENT_LOVELACE_UPDATED, {"url_path": url_path})
    registry = lovelace_dashboards(hass) or {}
    home_panel = assigned_panel(opts, device_id, kind, satellite)
    connection.send_result(
        msg["id"],
        {
            "enabled": True,
            "version": VERSION,
            "panel": panel_id,
            "url_path": url_path,
            # Every Panel's address: moving to another one reloads these settings.
            "paths": all_paths(opts),
            # The Panel this device opens by default (its own, or the default for its type).
            "default_url": panel_settings(opts, home_panel)[CONF_URL_PATH],
            "title": settings[CONF_TITLE],
            "icon": DEFAULT_ICON,
            "idle_timeout": settings[CONF_IDLE_TIMEOUT],
            "home_view": settings[CONF_HOME_VIEW],
            "dashboard_exists": url_path in registry,
            "source": settings[CONF_SOURCE],
            "source_title": _dashboard_title(registry, settings[CONF_SOURCE]),
            "default_for": default_groups(opts.get(CONF_DEFAULT_FOR)),
            # Where Panel runs; elsewhere the dashboard only loses the top bar.
            "show_on": show_on(opts),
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
            "bell": {
                "enabled": settings[CONF_BELL_ENABLED] and bool(settings[CONF_BELL_ENTITY]),
                "entity": settings[CONF_BELL_ENTITY],
                "state": settings[CONF_BELL_STATE],
                "camera": settings[CONF_BELL_CAMERA],
                "still": settings[CONF_BELL_STILL],
                "hold": settings[CONF_BELL_HOLD],
                "sound": settings[CONF_BELL_SOUND],
                "hidden": settings[CONF_BELL_HIDDEN],
            },
            "voice": voice_config(hass, {**settings, CONF_VOICE_SATS: opts.get(CONF_VOICE_SATS) or {}}, device_id),
            "default_here": default_here(opts, device_id, kind, satellite),
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/views",
        vol.Optional("url_path"): vol.All(str, vol.Length(max=100)),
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
            ],
            msg.get("url_path"),
        )
        hass.async_create_task(async_refresh_navigation(hass))
    connection.send_result(msg["id"])


__all__ = ["DEFAULT_PANEL", "MAIN", "async_delete_dashboard"]
