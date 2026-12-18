"""Voice satellites on Panel tablets: entities, push channel, timers, voice navigation, services."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
import logging
import re
from typing import Any
from urllib.parse import urlsplit

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import entity_registry as er

from .const import (
    CONF_APPROACH,
    CONF_AWAY_ACTION,
    CONF_AWAY_MINUTES,
    CONF_DARK_BELOW,
    CONF_GESTURES,
    CONF_MEDIA,
    CONF_NAV,
    CONF_TIMERS,
    CONF_VOICE_CORNER,
    CONF_VOICE_SATS,
    CONF_VOICE_ENABLED,
    CONF_VOICE_HOLD,
    CONF_VOICE_ICONS,
    CONF_VOICE_TEXT,
    DOMAIN,
    SERVICE_MESSAGE,
    SERVICE_SHOW_VIEW,
)
from .devices import device_list

_LOGGER = logging.getLogger(__name__)

DATA_HUB = f"{DOMAIN}_hub"
# Home Assistant keeps voice timers here (homeassistant/components/intent/const.py).
TIMER_DATA = "intent.timer"
HOME_KEY = "__home__"

# ---- A satellite's sibling entities ------------------------------------------
# Found by translation key (View Assist Companion App) or, failing that, by the
# end of the entity id.
_ROLES = {
    ("sensor", "stt"): "stt",
    ("sensor", "tts"): "tts",
    ("switch", "mute"): "mute",
    ("switch", "do_not_disturb"): "dnd",
    ("switch", "alarm"): "alarm",
    ("binary_sensor", "motion_detected"): "motion",
    ("sensor", "last_motion"): "last_motion",
    ("sensor", "light_level"): "light",
    ("media_player", "media_player"): "media",
    ("event", "gesture"): "gesture",
    ("event", "proximity"): "proximity",
    ("button", "wake"): "wake",
    ("button", "interrupt"): "interrupt",
}
_SUFFIXES = {
    ("sensor", "_stt"): "stt",
    ("sensor", "_tts"): "tts",
    ("switch", "_mute"): "mute",
    ("switch", "_do_not_disturb"): "dnd",
    ("switch", "_alarm"): "alarm",
    ("binary_sensor", "_motion_detected"): "motion",
    ("sensor", "_last_motion"): "last_motion",
    ("sensor", "_light_level"): "light",
    ("event", "_gesture"): "gesture",
    ("event", "_proximity"): "proximity",
    ("button", "_wake"): "wake",
    ("button", "_interrupt"): "interrupt",
}


def satellite_device(hass: HomeAssistant, satellite: str) -> str | None:
    """The Home Assistant device id of a satellite entity."""
    entry = er.async_get(hass).async_get(satellite) if satellite else None
    return entry.device_id if entry else None


def voice_entities(hass: HomeAssistant, satellite: str) -> dict[str, str]:
    """The satellite plus its sensors, switches, buttons and media player, by role."""
    found = {"satellite": satellite}
    reg = er.async_get(hass)
    device_id = satellite_device(hass, satellite)
    if not device_id:
        return found
    siblings = [e for e in er.async_entries_for_device(reg, device_id) if not e.disabled_by]
    for e in siblings:
        role = _ROLES.get((e.domain, e.translation_key))
        if role and role not in found:
            found[role] = e.entity_id
    for e in siblings:
        for (domain, suffix), role in _SUFFIXES.items():
            if role not in found and e.domain == domain and e.entity_id.endswith(suffix):
                found[role] = e.entity_id
    if "media" not in found:
        players = [e.entity_id for e in siblings if e.domain == "media_player"]
        if players:
            found["media"] = players[0]
    return found


# Per-device choice in the options: follow the automatic link, or no voice at all.
VOICE_AUTO = "__auto__"
VOICE_NONE = "__none__"


def assignments(hass: HomeAssistant, settings: dict[str, Any] | None) -> dict[str, str]:
    """Panel device id -> its satellite: the automatic links, then the options' overrides."""
    devices = device_list(hass)
    by_sat: dict[str, str] = dict(devices.links if devices else {})  # satellite -> Panel device
    for satellite, choice in ((settings or {}).get(CONF_VOICE_SATS) or {}).items():
        if choice == VOICE_NONE:
            by_sat.pop(satellite, None)
        elif choice and choice != VOICE_AUTO:
            by_sat[satellite] = choice
    return {panel_id: satellite for satellite, panel_id in by_sat.items()}


def voice_config(hass: HomeAssistant, settings: dict[str, Any], device_id: str | None) -> dict[str, Any]:
    """What the frontend needs for this device."""
    satellite = assignments(hass, settings).get(device_id or "") or ""
    on = settings[CONF_VOICE_ENABLED] and bool(satellite)
    return {
        "enabled": on,
        "linked": satellite,
        # The tablet's sensors are needed for the clock etc. even with the voice card off.
        "entities": voice_entities(hass, satellite) if satellite else {},
        "icons": settings[CONF_VOICE_ICONS],
        "corner": settings[CONF_VOICE_CORNER],
        "text": settings[CONF_VOICE_TEXT],
        "hold": settings[CONF_VOICE_HOLD],
        "timers": settings[CONF_TIMERS],
        "navigation": settings[CONF_NAV],
        "media": settings[CONF_MEDIA],
        "away_minutes": settings[CONF_AWAY_MINUTES],
        "away_action": settings[CONF_AWAY_ACTION],
        "approach": settings[CONF_APPROACH],
        "gestures": settings[CONF_GESTURES],
        "dark_below": settings[CONF_DARK_BELOW],
    }


# ---- Push channel to tablets --------------------------------------------------
class Hub:
    """Open Panel pages, by device id, for messages pushed from Home Assistant."""

    def __init__(self) -> None:
        self.listeners: dict[str, set[Callable[[dict[str, Any]], None]]] = {}
        self.settings: Callable[[], dict[str, Any] | None] = lambda: None
        self.nav_unsub: list[Callable[[], None]] = []
        self.nav_sig: str | None = None
        self.nav_lock = asyncio.Lock()
        self.pair_asked: dict[str, float] = {}  # satellite -> loop time it was last asked to link
        self.pair: Callable[[bool], Any] | None = None  # set while Panel is loaded
        self.on_link: Callable[[], Any] | None = None
        # Unlinked pages: device id -> (the address they show, loop time they said so).
        self.pages: dict[str, tuple[str, float]] = {}
        self.path_sensors: dict[str, str] = {}  # VACA current_path sensor -> satellite (cached)

    @callback
    def add(self, device_id: str, send: Callable[[dict[str, Any]], None]) -> Callable[[], None]:
        self.listeners.setdefault(device_id, set()).add(send)

        @callback
        def remove() -> None:
            group = self.listeners.get(device_id)
            if group:
                group.discard(send)
                if not group:
                    self.listeners.pop(device_id, None)

        return remove

    @callback
    def push(self, device_ids: set[str] | None, data: dict[str, Any]) -> int:
        """Send to these devices (None: every open Panel). Returns pages reached."""
        sent = 0
        for device_id, group in list(self.listeners.items()):
            if device_ids is not None and device_id not in device_ids:
                continue
            for send in list(group):
                send(data)
                sent += 1
        return sent

    def devices_for_satellite_device(self, hass: HomeAssistant, ha_device: str) -> set[str]:
        """Panel devices whose assigned satellite sits on this Home Assistant device."""
        return {
            panel_id
            for panel_id, sat in assignments(hass, self.settings()).items()
            if satellite_device(hass, sat) == ha_device
        }


def hub(hass: HomeAssistant) -> Hub:
    if DATA_HUB not in hass.data:
        hass.data[DATA_HUB] = Hub()
    return hass.data[DATA_HUB]


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/subscribe",
        vol.Required("device_id"): vol.All(str, vol.Length(min=8, max=64)),
    }
)
@callback
def ws_subscribe(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """A Panel page listens for navigation and messages meant for its device."""
    msg_id = msg["id"]

    @callback
    def send(data: dict[str, Any]) -> None:
        connection.send_message(websocket_api.event_message(msg_id, data))

    connection.subscriptions[msg_id] = hub(hass).add(msg["device_id"], send)
    connection.send_result(msg_id)


# ---- Voice timers ---------------------------------------------------------------
def _timer_manager(hass: HomeAssistant) -> Any:
    return hass.data.get(TIMER_DATA)


def _device_satellite_device(hass: HomeAssistant, device_id: str) -> str | None:
    sat = assignments(hass, hub(hass).settings()).get(device_id)
    return satellite_device(hass, sat) if sat else None


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/timers",
        vol.Required("device_id"): vol.All(str, vol.Length(min=8, max=64)),
    }
)
@callback
def ws_timers(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Voice timers running on this tablet's satellite."""
    manager = _timer_manager(hass)
    ha_device = _device_satellite_device(hass, msg["device_id"])
    timers = []
    if manager is not None and ha_device:
        for timer in list(getattr(manager, "timers", {}).values()):
            if getattr(timer, "device_id", None) != ha_device:
                continue
            total = (
                (timer.start_hours or 0) * 3600 + (timer.start_minutes or 0) * 60 + (timer.start_seconds or 0)
            )
            timers.append(
                {
                    "id": timer.id,
                    "name": timer.name or "",
                    "left": int(timer.seconds_left),
                    "total": total or int(timer.seconds),
                    "active": bool(timer.is_active),
                }
            )
    connection.send_result(msg["id"], {"supported": manager is not None, "timers": timers})


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/timer_cancel",
        vol.Required("device_id"): vol.All(str, vol.Length(min=8, max=64)),
        vol.Required("timer_id"): str,
    }
)
@websocket_api.async_response
async def ws_timer_cancel(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Cancel a timer of this tablet's satellite."""
    manager = _timer_manager(hass)
    ha_device = _device_satellite_device(hass, msg["device_id"])
    timer = getattr(manager, "timers", {}).get(msg["timer_id"]) if manager else None
    if timer is None or not ha_device or timer.device_id != ha_device:
        connection.send_error(msg["id"], "not_found", "No such timer on this device")
        return
    try:
        await manager.async_cancel_timer(msg["timer_id"])
    except Exception as err:  # noqa: BLE001 - finished meanwhile etc.
        connection.send_error(msg["id"], "cancel_failed", str(err))
        return
    connection.send_result(msg["id"])


# ---- Voice navigation -------------------------------------------------------------
# Characters with a meaning in sentence templates, and emoji etc.
_SPOKEN_RE = re.compile(r"[^\w\s'&-]+", re.UNICODE)


def spoken(title: str) -> str:
    """A view title as it would be said: no emoji, brackets or punctuation."""
    text = _SPOKEN_RE.sub(" ", title or "").replace("_", " ")
    return " ".join(text.split()).lower()


def _sentences(name: str) -> list[str]:
    tail = " [page|view|screen]"
    return [f"show [me] [the] {name}{tail}", f"go to [the] {name}{tail}", f"switch to [the] {name}{tail}"]


async def _update_navigation(hass: HomeAssistant, views: list[dict[str, Any]], enabled: bool) -> None:
    """(Re)register "show me the <view>" sentences when the list of views changes."""
    h = hub(hass)
    targets: dict[str, tuple[str, str]] = {}  # spoken name -> (view key, title for the reply)
    if enabled:
        for view in views:
            if view.get("subview"):
                continue
            name = spoken(view.get("title") or "")
            if len(name) >= 2 and name not in targets:
                targets[name] = (view["key"], " ".join(_SPOKEN_RE.sub(" ", view.get("title") or "").split()))
    sig = repr(sorted(targets.items())) if enabled else ""
    if sig == h.nav_sig:
        return
    for unsub in h.nav_unsub:
        unsub()
    h.nav_unsub = []
    h.nav_sig = sig
    if not enabled:
        return

    try:
        from homeassistant.helpers.trigger import (  # noqa: PLC0415
            async_initialize_triggers,
            async_validate_trigger_config,
        )
    except ImportError:
        _LOGGER.warning("Panel: this Home Assistant can't register voice navigation sentences")
        return

    def make_action(key: str, title: str) -> Callable[..., Any]:
        async def action(run_variables: dict[str, Any], context: Any = None) -> Any:
            trigger = run_variables.get("trigger") or {}
            ha_device = trigger.get("device_id")
            if not ha_device:
                return _reply("Ask me on a tablet and I'll switch that tablet.")
            devices = h.devices_for_satellite_device(hass, ha_device)
            if not devices:
                return _reply("This tablet isn't linked to Panel yet. Open Panel in the app once.")
            # The title too: with several Panels the tablet may show another Panel's copy of it.
            if not h.push(devices, {"type": "navigate", "view": key, "title": title}):
                return _reply("This tablet isn't showing Panel right now.")
            return _reply("Here's the main page." if key == HOME_KEY else f"Here's {title}.")

        return action

    entries = [(HOME_KEY, "", ["go home", "show [me] [the] (main|home) (page|screen|view)"])]
    entries += [(key, title, _sentences(name)) for name, (key, title) in targets.items()]
    for key, title, sentences in entries:
        try:
            conf = await async_validate_trigger_config(hass, [{"platform": "conversation", "command": sentences}])
            unsub = await async_initialize_triggers(
                hass, conf, make_action(key, title), DOMAIN, "Panel voice navigation", _LOGGER.log
            )
        except Exception:  # noqa: BLE001 - a bad title must not break the rest
            _LOGGER.warning("Panel: couldn't register voice navigation for %s", sentences[0], exc_info=True)
            continue
        if unsub:
            h.nav_unsub.append(unsub)
    _LOGGER.debug("Panel: voice navigation for %d views", len(targets))


@callback
def stop_navigation(hass: HomeAssistant) -> None:
    h = hub(hass)
    for unsub in h.nav_unsub:
        unsub()
    h.nav_unsub = []
    h.nav_sig = None


# ---- Services ------------------------------------------------------------------------
_TARGETS = {
    vol.Optional("devices", default=[]): vol.All(cv.ensure_list, [cv.string]),
    vol.Optional("satellites", default=[]): vol.All(cv.ensure_list, [cv.entity_id]),
}
MESSAGE_SCHEMA = vol.Schema(
    {
        vol.Required("message"): cv.string,
        vol.Optional("title", default=""): cv.string,
        vol.Optional("icon", default=""): cv.string,
        vol.Optional("seconds", default=15): vol.All(vol.Coerce(int), vol.Range(min=0, max=3600)),
        vol.Optional("sound", default=False): cv.boolean,
        **_TARGETS,
    }
)
SHOW_VIEW_SCHEMA = vol.Schema({vol.Required("view"): cv.string, **_TARGETS})


def _target_devices(hass: HomeAssistant, call: ServiceCall) -> set[str] | None:
    """Panel device ids named by the call; None when it names none (all of them)."""
    names = [n.strip().lower() for n in call.data["devices"] if n.strip()]
    sats = call.data["satellites"]
    if not names and not sats:
        return None
    wanted: set[str] = set()
    devices = device_list(hass)
    for device_id, info in devices.sorted() if devices else []:
        if device_id.lower() in names or str(info.get("name") or "").lower() in names:
            wanted.add(device_id)
    for panel_id, sat in assignments(hass, hub(hass).settings()).items():
        if sat in sats:
            wanted.add(panel_id)
    return wanted


# ---- Linking VACA tablets to their Panel page ------------------------------------------
# The page inside a View Assist Companion App can't tell which satellite it belongs to.
# So Panel asks each app (VACA's navigate is addressed to one tablet) to open its Panel
# page with ?panel_satellite=<its satellite>; the page remembers that and reports it.
PAIR_PARAM = "panel_satellite"
PAIR_RETRY = 1800  # seconds before asking an unlinked tablet again


def vaca_satellites(hass: HomeAssistant) -> list[str]:
    reg = er.async_get(hass)
    return sorted(
        e.entity_id
        for e in reg.entities.values()
        if e.platform == "vaca" and e.domain == "assist_satellite" and not e.disabled_by
    )


async def async_pair(hass: HomeAssistant, url_for: Callable[[str], str], force: bool = False) -> list[str]:
    """Ask VACA tablets that aren't linked yet (all of them with force) to open Panel."""
    if not hass.services.has_service("vaca", "send_event"):
        return []
    devices = device_list(hass)
    linked = set(devices.links) if devices else set()
    h = hub(hass)
    now = hass.loop.time()
    asked = []
    pinned = set(((h.settings() or {}).get(CONF_VOICE_SATS) or {}))  # set by hand: leave alone
    for satellite in vaca_satellites(hass):
        if satellite in pinned:
            continue
        if not force and (satellite in linked or now - h.pair_asked.get(satellite, -PAIR_RETRY) < PAIR_RETRY):
            continue
        state = hass.states.get(satellite)
        if state is None or state.state == "unavailable":
            continue  # app not connected: try again later
        h.pair_asked[satellite] = now
        try:
            await hass.services.async_call(
                "vaca",
                "send_event",
                {
                    "entity_id": satellite,
                    "event_name": "navigate",
                    "event_value": {"path": f"/{url_for(satellite)}?{PAIR_PARAM}={satellite}"},
                },
                blocking=True,
            )
            asked.append(satellite)
        except Exception:  # noqa: BLE001 - one tablet failing mustn't stop the rest
            _LOGGER.debug("Panel: couldn't ask %s to open Panel", satellite, exc_info=True)
    if asked:
        _LOGGER.info("Panel: asked %s to open Panel so they link themselves", ", ".join(asked))
    return asked


@callback
def link_from_page(hass: HomeAssistant, device_id: str, satellite: str) -> None:
    """A Panel page runs inside this satellite's app."""
    devices = device_list(hass)
    if devices is None or not satellite.startswith("assist_satellite."):
        return
    if er.async_get(hass).async_get(satellite) is None:
        return
    if devices.link(device_id, satellite):
        _LOGGER.info("Panel: %s is linked to Panel device %s", satellite, device_id)
        hass.async_create_task(_refresh_after_link(hass))
    # Tell the page, so it remembers it (and stops showing its link id in the address).
    hub(hass).push({device_id}, {"type": "linked", "satellite": satellite})


# Second way to link, without navigating: an unlinked Panel page inside VACA puts
# ?panel_link=<its device id> in its address, VACA reports the address as the
# tablet's current_path sensor, and the sensor's device tells us the satellite.
LINK_RE = re.compile(r"panel_link=([A-Za-z0-9-]{8,64})")


def _path_sensors(hass: HomeAssistant) -> dict[str, str]:
    """VACA current_path sensor -> the satellite on the same device."""
    reg = er.async_get(hass)
    sats = {}
    for entry in reg.entities.values():
        if entry.platform == "vaca" and entry.domain == "assist_satellite" and entry.device_id:
            sats[entry.device_id] = entry.entity_id
    return {
        entry.entity_id: sats[entry.device_id]
        for entry in reg.entities.values()
        if entry.platform == "vaca"
        and entry.domain == "sensor"
        and (entry.translation_key == "current_path" or entry.entity_id.endswith("_current_path"))
        and entry.device_id in sats
    }


def current_paths(hass: HomeAssistant) -> dict[str, str]:
    """Satellite -> the address its tablet reports showing (for the options page)."""
    out = {}
    for sensor, satellite in _path_sensors(hass).items():
        state = hass.states.get(sensor)
        if state is not None:
            out[satellite] = state.state
    return out


@callback
def _check_path(hass: HomeAssistant, sensor: str, value: str | None) -> None:
    satellite = hub(hass).path_sensors.get(sensor) or _path_sensors(hass).get(sensor)
    if not satellite:
        return
    match = LINK_RE.search(value or "")
    if match:
        link_from_page(hass, match.group(1), satellite)
        return
    match_pages(hass)


# Third way, needing nothing from the app but its current_path sensor: unlinked
# pages tell Home Assistant which address they show. When exactly one unlinked
# VACA tablet and exactly one unlinked page show the same address, they belong together.
PAGE_FRESH = 90.0  # seconds a page's report counts


def _norm_path(path: str | None) -> str:
    path = str(path or "").strip()
    if "://" in path:
        path = urlsplit(path).path  # a full URL: just its path
    path = path.split("?", 1)[0].split("#", 1)[0].strip("/").lower()
    return f"/{path}"  # same form whether reported with or without slashes


@callback
def match_pages(hass: HomeAssistant) -> None:
    devices = device_list(hass)
    if devices is None:
        return
    h = hub(hass)
    now = hass.loop.time()
    h.pages = {d: (p, t) for d, (p, t) in h.pages.items() if now - t < PAGE_FRESH}
    linked_pages = set(devices.links.values())
    pinned = set(((h.settings() or {}).get(CONF_VOICE_SATS) or {}))
    tablets: dict[str, list[str]] = {}  # address -> unlinked satellites showing it
    for sensor, satellite in (h.path_sensors or _path_sensors(hass)).items():
        if satellite in devices.links or satellite in pinned:
            continue
        state = hass.states.get(sensor)
        if state is None or state.state in ("unknown", "unavailable", ""):
            continue
        tablets.setdefault(_norm_path(state.state), []).append(satellite)
    pages: dict[str, list[str]] = {}
    for device_id, (path, _t) in h.pages.items():
        if device_id not in linked_pages:
            pages.setdefault(path, []).append(device_id)
    # One unlinked VACA tablet and one unlinked page in a VACA app: they belong together,
    # whatever the addresses say.
    all_sats = [s for s in vaca_satellites(hass) if s not in devices.links and s not in pinned]
    vaca_pages = [
        d for ds in pages.values() for d in ds if (devices.devices.get(d) or {}).get("app") == "vaca"
    ]
    if len(all_sats) == 1 and len(vaca_pages) == 1:
        h.pages.pop(vaca_pages[0], None)
        link_from_page(hass, vaca_pages[0], all_sats[0])
        return
    for path, sats in tablets.items():
        found = pages.get(path) or []
        # An iPhone or iPad in the Home Assistant app on the same page isn't the tablet.
        not_ha_app = [d for d in found if (devices.devices.get(d) or {}).get("app") != "ha_app"]
        if not_ha_app:
            found = not_ha_app
        if len(sats) == 1 and len(found) == 1:
            h.pages.pop(found[0], None)
            link_from_page(hass, found[0], sats[0])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/where",
        vol.Required("device_id"): vol.All(str, vol.Length(min=8, max=64)),
        vol.Required("path"): vol.All(str, vol.Length(max=300)),
    }
)
@callback
def ws_where(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """An unlinked page tells us which address it shows."""
    h = hub(hass)
    h.pages[msg["device_id"]] = (_norm_path(msg["path"]), hass.loop.time())
    match_pages(hass)
    connection.send_result(msg["id"])


@callback
def watch_paths(hass: HomeAssistant) -> Callable[[], None]:
    """Link tablets whose current_path shows a Panel link id. Returns the unsubscribe."""
    from homeassistant.const import EVENT_STATE_CHANGED  # noqa: PLC0415

    @callback
    def changed(event: Any) -> None:
        entity_id = event.data.get("entity_id", "")
        new = event.data.get("new_state")
        if new is None or entity_id not in hub(hass).path_sensors:
            return
        _check_path(hass, entity_id, new.state)

    scan_paths(hass)
    return hass.bus.async_listen(EVENT_STATE_CHANGED, changed)


@callback
def scan_paths(hass: HomeAssistant) -> None:
    """Check every tablet's current address once (e.g. after a restart)."""
    hub(hass).path_sensors = _path_sensors(hass)  # also picks up tablets added since
    for sensor in hub(hass).path_sensors:
        state = hass.states.get(sensor)
        if state is not None:
            _check_path(hass, sensor, state.state)


async def _refresh_after_link(hass: HomeAssistant) -> None:
    refresh = hub(hass).on_link
    if refresh:
        await refresh()


@callback
def register_services(hass: HomeAssistant) -> None:
    async def message(call: ServiceCall) -> None:
        data = {k: call.data[k] for k in ("message", "title", "icon", "seconds", "sound")}
        hub(hass).push(_target_devices(hass, call), {"type": "message", **data})

    async def show_view(call: ServiceCall) -> None:
        hub(hass).push(_target_devices(hass, call), {"type": "navigate", "view": call.data["view"]})

    async def link_tablets(call: ServiceCall) -> None:
        if hub(hass).pair:
            await hub(hass).pair(True)

    hass.services.async_register(DOMAIN, SERVICE_MESSAGE, message, schema=MESSAGE_SCHEMA)
    hass.services.async_register(DOMAIN, SERVICE_SHOW_VIEW, show_view, schema=SHOW_VIEW_SCHEMA)
    hass.services.async_register(DOMAIN, "link_tablets", link_tablets)


async def async_update_navigation(hass: HomeAssistant, views: list[dict[str, Any]], enabled: bool) -> None:
    """One update at a time, so two tablets reporting together don't double up."""
    async with hub(hass).nav_lock:
        await _update_navigation(hass, views, enabled)


def _reply(text: str) -> Any:
    """What Assist says back. A conversation trigger only speaks a script's result."""
    try:
        from homeassistant.helpers.script import ScriptRunResult  # noqa: PLC0415

        return ScriptRunResult(conversation_response=text, service_response=None, variables={})
    except Exception:  # noqa: BLE001 - other versions: Assist just says "Done"
        return None
