"""Panel's settings: several Panels, defaults per device type, and per-tablet overrides.

Stored in the config entry's options:

    panels:   {panel id: {url_path, title, <flat CONF_* settings>}}
              "main" is the Panel created at setup (its url_path/title live in entry.data).
    tablets:  {device id: {"panel": panel id or "", "default": "auto"|"yes"|"no",
                           "overrides": {<flat CONF_* settings this tablet sets itself>}}}
    default_panel_phone / default_panel_tablet: panel id for devices without their own choice
    default_for: device types that open their Panel instead of the normal default dashboard
    show_on:  where Panel runs: "ha_app", "vaca" and/or "browser" (unset = the two apps)
    voice_satellites: {VACA satellite: "__none__" or a device id} (pins; unset = automatic link)

Before 0.11 everything was flat in the options (one Panel); raw_options() reads both.
"""

from __future__ import annotations

import copy
from typing import Any

from homeassistant.config_entries import ConfigEntry

from .const import (
    AWAY_ACTIONS,
    CONF_APPROACH,
    CONF_AWAY_ACTION,
    CONF_AWAY_MINUTES,
    CONF_BELL_CAMERA,
    CONF_BELL_ENABLED,
    CONF_BELL_ENTITY,
    CONF_BELL_HIDDEN,
    CONF_BELL_HOLD,
    CONF_BELL_SOUND,
    CONF_BELL_STATE,
    CONF_BELL_STILL,
    CONF_DARK_BELOW,
    CONF_DEFAULT_DEVICES,
    CONF_DEFAULT_FOR,
    CONF_DOCK_ENABLED,
    CONF_DOCK_HIDE_AFTER,
    CONF_DOCK_ON_SCROLL,
    CONF_DOCK_SIZE,
    CONF_DOCK_STYLE,
    CONF_DOCK_WIDTH,
    CONF_GESTURES,
    CONF_HOME_DEVICES,
    CONF_HOME_VIEW,
    CONF_IDLE_TIMEOUT,
    CONF_MEDIA,
    CONF_NAV,
    CONF_SHOW_ON,
    CONF_SOURCE,
    CONF_TAB_ENABLED,
    CONF_TAB_HIDDEN,
    CONF_TAB_ICON,
    CONF_TAB_STYLE,
    CONF_TAB_WIDTH,
    CONF_TIMERS,
    CONF_TITLE,
    CONF_URL_PATH,
    CONF_VOICE_CORNER,
    CONF_VOICE_DEVICES,
    CONF_VOICE_ENABLED,
    CONF_VOICE_HOLD,
    CONF_VOICE_ICONS,
    CONF_VOICE_SATS,
    CONF_VOICE_TEXT,
    DEFAULT_AWAY_ACTION,
    DEFAULT_BELL_HOLD,
    DEFAULT_DOCK_SIZE,
    DEFAULT_DOCK_WIDTH,
    DEFAULT_IDLE_TIMEOUT,
    DEFAULT_SHOW_ON,
    DEFAULT_SOURCE,
    DEFAULT_TAB_STYLE,
    DEFAULT_TAB_WIDTH,
    DEFAULT_TITLE,
    DEFAULT_VOICE_CORNER,
    DEFAULT_VOICE_HOLD,
    SHOW_ON_APPS,
    VOICE_CORNERS,
)
from .devices import default_groups, hide_after_seconds

MAIN = "main"
PANELS = "panels"
TABLETS = "tablets"
DEFAULT_PANEL = {"phone": "default_panel_phone", "tablet": "default_panel_tablet"}
TABLET_DEFAULT = ("auto", "yes", "no")
# The source dashboard's views a Panel leaves out (view keys); empty = all views.
HIDDEN_VIEWS = "hidden_views"

# Settings that belong to the whole integration, not to one Panel.
GLOBAL_KEYS = (CONF_DEFAULT_FOR, CONF_SHOW_ON, CONF_VOICE_SATS, *DEFAULT_PANEL.values())

# The flat settings each section of the options sets (a tablet overrides whole sections).
SECTION_KEYS: dict[str, tuple[str, ...]] = {
    "page_tab": (CONF_TAB_ENABLED, CONF_TAB_HIDDEN, CONF_TAB_STYLE, CONF_TAB_WIDTH, CONF_TAB_ICON),
    "bottom_menu": (
        CONF_DOCK_ENABLED,
        CONF_DOCK_ON_SCROLL,
        CONF_DOCK_WIDTH,
        CONF_DOCK_SIZE,
        CONF_DOCK_HIDE_AFTER,
        CONF_DOCK_STYLE,
    ),
    "doorbell": (
        CONF_BELL_ENABLED,
        CONF_BELL_ENTITY,
        CONF_BELL_STATE,
        CONF_BELL_CAMERA,
        CONF_BELL_STILL,
        CONF_BELL_HOLD,
        CONF_BELL_SOUND,
        CONF_BELL_HIDDEN,
    ),
    "voice_assistant": (CONF_VOICE_ENABLED, CONF_VOICE_ICONS, CONF_VOICE_CORNER, CONF_VOICE_TEXT, CONF_VOICE_HOLD),
    "tablet_extras": (
        CONF_TIMERS,
        CONF_NAV,
        CONF_MEDIA,
        CONF_AWAY_MINUTES,
        CONF_AWAY_ACTION,
        CONF_APPROACH,
        CONF_GESTURES,
        CONF_DARK_BELOW,
    ),
}


def raw_options(entry: ConfigEntry) -> dict[str, Any]:
    """The options in the current layout (a deep copy; old flat options converted)."""
    opts = copy.deepcopy(dict(entry.options))
    if PANELS not in opts:
        flat = {**entry.data, **opts}
        main = {k: v for k, v in flat.items() if k not in GLOBAL_KEYS}
        for key in (CONF_HOME_DEVICES, CONF_DEFAULT_DEVICES, CONF_VOICE_DEVICES, CONF_URL_PATH, CONF_TITLE):
            main.pop(key, None)
        tablets: dict[str, dict[str, Any]] = {}
        for device_id, view in (flat.get(CONF_HOME_DEVICES) or {}).items():
            tablets.setdefault(device_id, {}).setdefault("overrides", {})[CONF_HOME_VIEW] = view
        for device_id in flat.get(CONF_DEFAULT_DEVICES) or []:
            tablets.setdefault(device_id, {})["default"] = "yes"
        opts = {
            PANELS: {MAIN: main},
            TABLETS: tablets,
            CONF_DEFAULT_FOR: default_groups(flat.get(CONF_DEFAULT_FOR)),
            CONF_VOICE_SATS: dict(flat.get(CONF_VOICE_SATS) or {}),
            # Kept until linked: 0.10 picks, turned into links at start-up.
            CONF_VOICE_DEVICES: dict(flat.get(CONF_VOICE_DEVICES) or {}),
        }
    opts.setdefault(PANELS, {}).setdefault(MAIN, {})
    opts.setdefault(TABLETS, {})
    # The main Panel's address and title come from setup.
    opts[PANELS][MAIN][CONF_URL_PATH] = entry.data[CONF_URL_PATH]
    opts[PANELS][MAIN].setdefault(CONF_TITLE, entry.data.get(CONF_TITLE, DEFAULT_TITLE))
    return opts


def show_on(opts: dict[str, Any]) -> list[str]:
    """Where Panel runs (see CONF_SHOW_ON); the two companion apps until changed."""
    value = opts.get(CONF_SHOW_ON)
    if not isinstance(value, list):
        return list(DEFAULT_SHOW_ON)
    return [app for app in SHOW_ON_APPS if app in value]


def panel_title(opts: dict[str, Any], panel_id: str) -> str:
    panel = opts[PANELS].get(panel_id) or {}
    return f"{panel.get(CONF_TITLE) or panel_id} (/{panel.get(CONF_URL_PATH, '?')})"


def normalize(raw: dict[str, Any]) -> dict[str, Any]:
    """One Panel's settings (plus a tablet's overrides) with defaults filled in."""
    return {
        CONF_URL_PATH: raw[CONF_URL_PATH],
        CONF_TITLE: raw.get(CONF_TITLE) or DEFAULT_TITLE,
        CONF_SOURCE: raw.get(CONF_SOURCE, DEFAULT_SOURCE),
        HIDDEN_VIEWS: [str(k) for k in raw.get(HIDDEN_VIEWS) or []],
        CONF_IDLE_TIMEOUT: int(raw.get(CONF_IDLE_TIMEOUT, DEFAULT_IDLE_TIMEOUT)),
        CONF_HOME_VIEW: str(raw.get(CONF_HOME_VIEW) or ""),
        CONF_BELL_ENABLED: bool(raw.get(CONF_BELL_ENABLED, False)),
        CONF_BELL_ENTITY: str(raw.get(CONF_BELL_ENTITY) or ""),
        CONF_BELL_STATE: str(raw.get(CONF_BELL_STATE) or "on"),
        CONF_BELL_CAMERA: str(raw.get(CONF_BELL_CAMERA) or ""),
        CONF_BELL_STILL: str(raw.get(CONF_BELL_STILL) or ""),
        CONF_BELL_HOLD: int(raw.get(CONF_BELL_HOLD, DEFAULT_BELL_HOLD)),
        CONF_BELL_SOUND: bool(raw.get(CONF_BELL_SOUND, True)),
        CONF_BELL_HIDDEN: list(raw.get(CONF_BELL_HIDDEN, [])),
        CONF_VOICE_ENABLED: bool(raw.get(CONF_VOICE_ENABLED, True)),
        CONF_VOICE_ICONS: bool(raw.get(CONF_VOICE_ICONS, True)),
        CONF_VOICE_CORNER: (
            raw.get(CONF_VOICE_CORNER) if raw.get(CONF_VOICE_CORNER) in VOICE_CORNERS else DEFAULT_VOICE_CORNER
        ),
        CONF_VOICE_TEXT: bool(raw.get(CONF_VOICE_TEXT, True)),
        CONF_VOICE_HOLD: int(raw.get(CONF_VOICE_HOLD, DEFAULT_VOICE_HOLD)),
        CONF_TIMERS: bool(raw.get(CONF_TIMERS, True)),
        CONF_NAV: bool(raw.get(CONF_NAV, True)),
        CONF_MEDIA: bool(raw.get(CONF_MEDIA, True)),
        CONF_AWAY_MINUTES: int(raw.get(CONF_AWAY_MINUTES, 0)),
        CONF_AWAY_ACTION: (
            raw.get(CONF_AWAY_ACTION) if raw.get(CONF_AWAY_ACTION) in AWAY_ACTIONS else DEFAULT_AWAY_ACTION
        ),
        CONF_APPROACH: bool(raw.get(CONF_APPROACH, True)),
        CONF_GESTURES: bool(raw.get(CONF_GESTURES, False)),
        CONF_DARK_BELOW: int(raw.get(CONF_DARK_BELOW, 0)),
        CONF_TAB_ENABLED: bool(raw.get(CONF_TAB_ENABLED, False)),
        CONF_TAB_HIDDEN: list(raw.get(CONF_TAB_HIDDEN, [])),
        CONF_TAB_STYLE: str(raw.get(CONF_TAB_STYLE, DEFAULT_TAB_STYLE)),
        CONF_TAB_WIDTH: int(raw.get(CONF_TAB_WIDTH, DEFAULT_TAB_WIDTH)),
        CONF_TAB_ICON: bool(raw.get(CONF_TAB_ICON, True)),
        CONF_DOCK_ENABLED: bool(raw.get(CONF_DOCK_ENABLED, False)),
        # "minimize" (0.5.0) was dropped: it now means "stay".
        CONF_DOCK_ON_SCROLL: "fade" if raw.get(CONF_DOCK_ON_SCROLL) == "fade" else "stay",
        CONF_DOCK_WIDTH: int(raw.get(CONF_DOCK_WIDTH, DEFAULT_DOCK_WIDTH)),
        CONF_DOCK_SIZE: int(raw.get(CONF_DOCK_SIZE, DEFAULT_DOCK_SIZE)),
        CONF_DOCK_HIDE_AFTER: hide_after_seconds(raw),
        CONF_DOCK_STYLE: str(raw.get(CONF_DOCK_STYLE) or ""),
    }


def panel_settings(opts: dict[str, Any], panel_id: str) -> dict[str, Any]:
    """A Panel's own settings (no tablet overrides)."""
    return normalize(opts[PANELS].get(panel_id) or opts[PANELS][MAIN])


# A VACA tablet is kept under "vaca:<its satellite>", so it can be set up before
# (and independently of) the Panel page in its app linking to it.
VACA_PREFIX = "vaca:"
OVERRIDES_PANEL = "overrides_panel"  # the Panel a device's own settings were made for


def tablet_entry(opts: dict[str, Any], device_id: str | None, satellite: str | None = None) -> dict[str, Any]:
    """A device's own settings; for a page in a VACA tablet, the tablet's merged under them."""
    base = dict(opts[TABLETS].get(f"{VACA_PREFIX}{satellite}") or {}) if satellite else {}
    own = opts[TABLETS].get(device_id or "") or {}
    merged = {**base, **own}
    merged["overrides"] = {**(base.get("overrides") or {}), **(own.get("overrides") or {})}
    merged["voice"] = {**(base.get("voice") or {}), **(own.get("voice") or {})}
    return merged


def overrides_for(tablet: dict[str, Any], panel_id: str) -> dict[str, Any]:
    """A device's own settings count only on the Panel they were made for
    (General for those from before 0.12.3)."""
    if (tablet.get(OVERRIDES_PANEL) or MAIN) != panel_id:
        return {}
    return dict(tablet.get("overrides") or {})


def assigned_panel(
    opts: dict[str, Any], device_id: str | None, kind: str | None = None, satellite: str | None = None
) -> str:
    """The Panel a device shows: the dedicated Panel it is assigned to, else General (main)."""
    choice = tablet_entry(opts, device_id, satellite).get("panel")
    return choice if choice and choice in opts[PANELS] else MAIN


def device_settings(
    opts: dict[str, Any],
    device_id: str | None,
    kind: str | None,
    url_path: str | None = None,
    satellite: str | None = None,
) -> tuple[str, dict[str, Any]]:
    """(panel id, settings) for a device: the Panel it is looking at if that is one,
    else its assigned Panel, with the device's own overrides on top."""
    panel_id = next(
        (pid for pid, p in opts[PANELS].items() if url_path and p.get(CONF_URL_PATH) == url_path),
        None,
    ) or assigned_panel(opts, device_id, kind, satellite)
    tablet = tablet_entry(opts, device_id, satellite)
    # A VACA tablet's voice and extras settings go with it to any Panel.
    raw = {**opts[PANELS][panel_id], **overrides_for(tablet, panel_id), **(tablet.get("voice") or {})}
    raw[CONF_URL_PATH] = opts[PANELS][panel_id][CONF_URL_PATH]
    return panel_id, normalize(raw)


def default_here(
    opts: dict[str, Any], device_id: str | None, kind: str | None, satellite: str | None = None
) -> bool:
    """Should this device open its Panel instead of the normal default dashboard?
    Yes for every device (Panel only runs in the companion apps), unless turned off for it."""
    return tablet_entry(opts, device_id, satellite).get("default", "auto") != "no"


def all_paths(opts: dict[str, Any]) -> list[str]:
    return [p[CONF_URL_PATH] for p in opts[PANELS].values() if p.get(CONF_URL_PATH)]
