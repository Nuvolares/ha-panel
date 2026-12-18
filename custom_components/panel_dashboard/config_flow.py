"""Config flow for Panel: set-up, then a menu for the defaults, each Panel and each tablet."""

from __future__ import annotations

import copy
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
    EntitySelector,
    EntitySelectorConfig,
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
    AWAY_ACTIONS,
    BELL_DOMAINS,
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
    CONF_DEFAULT_FOR,
    CONF_DOCK_ENABLED,
    CONF_DOCK_HIDE_AFTER,
    CONF_DOCK_ON_SCROLL,
    CONF_DOCK_SIZE,
    CONF_DOCK_STYLE,
    CONF_DOCK_WIDTH,
    CONF_GESTURES,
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
    CONF_VOICE_ENABLED,
    CONF_VOICE_HOLD,
    CONF_VOICE_ICONS,
    CONF_VOICE_SATS,
    CONF_VOICE_TEXT,
    DEFAULT_AWAY_ACTION,
    DEFAULT_BELL_HOLD,
    DEFAULT_DOCK_HIDE_AFTER,
    DEFAULT_DOCK_ON_SCROLL,
    DEFAULT_DOCK_SIZE,
    DEFAULT_DOCK_WIDTH,
    DEFAULT_IDLE_TIMEOUT,
    DEFAULT_SOURCE,
    DEFAULT_TAB_STYLE,
    DEFAULT_TAB_WIDTH,
    DEFAULT_TITLE,
    DEFAULT_URL_PATH,
    DEFAULT_VOICE_CORNER,
    DEFAULT_VOICE_HOLD,
    DEVICE_KINDS,
    SHOW_ON_APPS,
    DOCK_SCROLL_MODES,
    DOMAIN,
    VOICE_CORNERS,
)
from .devices import default_groups, device_label, device_list, hide_after_seconds, supported
from .mirror import LOVELACE, MirrorDashboard, lovelace_dashboards, source_views, view_key
from .settings import (
    DEFAULT_PANEL,
    MAIN,
    PANELS,
    HIDDEN_VIEWS,
    OVERRIDES_PANEL,
    SECTION_KEYS,
    VACA_PREFIX,
    TABLETS,
    all_paths,
    assigned_panel,
    normalize,
    overrides_for,
    panel_title,
    raw_options,
    show_on,
)
from .voice import VOICE_AUTO, VOICE_NONE, current_paths, vaca_satellites

SECTION_TAB = "page_tab"
SECTION_DOCK = "bottom_menu"
SECTION_BELL = "doorbell"
SECTION_VOICE = "voice_assistant"
SECTION_EXTRAS = "tablet_extras"
SECTION_VOICE_TABLETS = "voice_tablets"
SECTIONS = (SECTION_TAB, SECTION_DOCK, SECTION_BELL, SECTION_VOICE, SECTION_EXTRAS)
# On General and every Panel: what applies to any device.
PANEL_SECTIONS = (SECTION_TAB, SECTION_DOCK, SECTION_BELL)
# Only on a VACA tablet's own page: they need its satellite and sensors.
VACA_SECTIONS = (SECTION_VOICE, SECTION_EXTRAS)
OWN = "own"  # in a tablet's section: "this device uses its own settings here"

# Select value for "the default for its type" (a select can't hold an empty string).
PANEL_DEFAULT = "__default__"


def _suggest(value: Any) -> dict[str, Any]:
    return {"suggested_value": value}


def _tablet_fields(hass: HomeAssistant) -> dict[str, str]:
    """Form field name (the tablet's name) -> its VACA satellite entity id."""
    names: dict[str, str] = {}
    for sat in vaca_satellites(hass):
        state = hass.states.get(sat)
        name = (state.attributes.get("friendly_name") if state else None) or sat
        names[sat] = str(name)
    counts: dict[str, int] = {}
    for name in names.values():
        counts[name] = counts.get(name, 0) + 1
    return {(f"{name} ({sat})" if counts[name] > 1 else name): sat for sat, name in names.items()}


def _tablet_options(
    known: list[tuple[str, dict[str, Any]]],
    linked: str | None,
    showing: str | None = None,
    pinned: str | None = None,
    vaca_pages: set[str] | None = None,
) -> list[SelectOptionDict]:
    """Automatic (the Panel page in the tablet's own app), off, or by hand one of the
    Panel pages running inside a View Assist app (never a phone or iPad)."""
    labels = {device_id: label for label, device_id in _device_fields(known).items()}
    if linked:
        auto = f"Automatic: {labels.get(linked, 'its Panel page')}"
    else:
        auto = f"Automatic (not linked yet; tablet shows: {showing or 'nothing reported'})"
    options = [SelectOptionDict(value=VOICE_AUTO, label=auto), SelectOptionDict(value=VOICE_NONE, label="Off")]
    pages = {d for d, info in known if info.get("app") == "vaca"} | (vaca_pages or set())
    if pinned and pinned not in (VOICE_AUTO, VOICE_NONE):
        pages.add(pinned)  # keep an earlier pick visible so it can be undone
    options += [
        SelectOptionDict(value=device_id, label=label) for device_id, label in labels.items() if device_id in pages
    ]
    return options


# Home Assistant requires a hyphen in dashboard URLs.
URL_PATH_RE = re.compile(r"^[a-z0-9_]+(-[a-z0-9_]+)+$")


def _source_options(hass: HomeAssistant, exclude: list[str]) -> list[SelectOptionDict]:
    options = [SelectOptionDict(value=LOVELACE, label="Overview (built-in default)")]
    for key, dash in (lovelace_dashboards(hass) or {}).items():
        if key in (None, LOVELACE) or key in exclude or isinstance(dash, MirrorDashboard):
            continue
        conf = getattr(dash, "config", None) or {}
        title = conf.get("title") if isinstance(conf, dict) else None
        options.append(SelectOptionDict(value=key, label=f"{title or key} (/{key})"))
    return options


def _source_field(hass: HomeAssistant, exclude: list[str]) -> dict[Any, Any]:
    return {
        vol.Required(CONF_SOURCE, default=DEFAULT_SOURCE): SelectSelector(
            SelectSelectorConfig(
                options=_source_options(hass, exclude),
                mode=SelectSelectorMode.DROPDOWN,
                custom_value=True,
            )
        )
    }


def _idle_field(required: bool = True) -> dict[Any, Any]:
    marker = vol.Required(CONF_IDLE_TIMEOUT, default=DEFAULT_IDLE_TIMEOUT) if required else vol.Optional(
        CONF_IDLE_TIMEOUT
    )
    return {
        marker: NumberSelector(
            NumberSelectorConfig(min=0, max=3600, step=5, unit_of_measurement="s", mode=NumberSelectorMode.BOX)
        )
    }


async def _view_entries(hass: HomeAssistant, source: str, url_path: str | None = None) -> list[dict[str, Any]]:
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
    return devices.views_for(url_path) if devices else []


# Select value for "no main page picked" (a select can't hold an empty string).
HOME_FIRST = "__first__"
# A tablet's main page: "use its Panel's main page".
HOME_DEFAULT = "__default__"


def _home_value(value: Any) -> str:
    return "" if not value or value == HOME_FIRST else str(value)


def _device_fields(known: list[tuple[str, dict[str, Any]]]) -> dict[str, str]:
    """Form field name -> device id. The field name is what the form shows as the
    label, so it is the device's name (plus user and type), made unique and kept
    stable between showing the form and saving it (no "last seen" date)."""
    labels: dict[str, str] = {}
    for device_id, info in known:
        extra = ", ".join(p for p in (info.get("user"), info.get("kind")) if p)
        name = info.get("name") or "Unknown device"
        labels[device_id] = f"{name} ({extra})" if extra else name
    counts: dict[str, int] = {}
    for label in labels.values():
        counts[label] = counts.get(label, 0) + 1
    return {
        (f"{label} · {device_id[:6]}" if counts[label] > 1 else label): device_id
        for device_id, label in labels.items()
    }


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


def _device_choices(hass: HomeAssistant, known: list[tuple[str, dict[str, Any]]]) -> list[SelectOptionDict]:
    """Devices for a list: VACA tablets by name, then Home Assistant apps."""
    options = []
    for device_id, info in known:
        if device_id.startswith(VACA_PREFIX):
            label = f"{info['name']} (VACA tablet{'' if info.get('linked') else ', Panel not linked yet'})"
        else:
            label = device_label(info)
        options.append(SelectOptionDict(value=device_id, label=label))
    return options


def _all_devices(hass: HomeAssistant, apps: list[str]) -> list[tuple[str, dict[str, Any]]]:
    """Every device Panel can serve, in the places it runs (`apps`, Show Panel on): each
    VACA tablet (straight from the VACA integration, linked or not), then every Home
    Assistant app (and, if ticked, browser) that has opened Home Assistant."""
    devices = device_list(hass)
    links = devices.links if devices else {}
    out: list[tuple[str, dict[str, Any]]] = []
    if "vaca" in apps:
        for label, sat in _tablet_fields(hass).items():
            out.append((f"{VACA_PREFIX}{sat}", {"name": label, "kind": "tablet", "app": "vaca", "linked": sat in links}))
    in_vaca = set(links.values())
    for device_id, info in devices.sorted() if devices else []:
        # Pages inside VACA are covered by their tablet above.
        if device_id in in_vaca or info.get("app") == "vaca":
            continue
        if supported(device_id, info, in_vaca, apps):
            out.append((device_id, info))
    return out


def _panel_options(opts: dict[str, Any]) -> list[SelectOptionDict]:
    return [SelectOptionDict(value=pid, label=panel_title(opts, pid)) for pid in opts[PANELS]]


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
            elif user_input[CONF_SOURCE] == url_path:
                errors[CONF_SOURCE] = "source_is_self"
            else:
                title = user_input[CONF_TITLE].strip() or DEFAULT_TITLE
                return self.async_create_entry(
                    title=title,
                    data={CONF_URL_PATH: url_path, CONF_TITLE: title},
                    options={
                        PANELS: {
                            MAIN: {
                                CONF_SOURCE: user_input[CONF_SOURCE],
                                CONF_IDLE_TIMEOUT: int(user_input[CONF_IDLE_TIMEOUT]),
                            }
                        },
                        TABLETS: {},
                        CONF_DEFAULT_FOR: [],
                    },
                )

        schema = vol.Schema(
            {
                vol.Required(CONF_TITLE, default=DEFAULT_TITLE): TextSelector(),
                vol.Required(CONF_URL_PATH, default=DEFAULT_URL_PATH): TextSelector(),
                **_source_field(self.hass, []),
                **_idle_field(),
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
        return PanelOptionsFlow()


class PanelOptionsFlow(OptionsFlow):
    """Configure: General · a Panel · add/remove a Panel · one device's own settings."""

    def __init__(self) -> None:
        self._opts: dict[str, Any] = {}
        self._panel: str = MAIN
        self._device: str = ""

    def _link_status(self) -> str:
        """'Basement_Tablet: linked' etc., for the menu."""
        devices = device_list(self.hass)
        links = devices.links if devices else {}
        pins = self._opts.get(CONF_VOICE_SATS) or {}
        parts = []
        for name, sat in _tablet_fields(self.hass).items():
            pin = pins.get(sat)
            if pin == VOICE_NONE:
                state = "off"
            elif pin and pin != VOICE_AUTO:
                state = "linked by hand ✓"
            elif sat in links:
                state = "linked ✓"
            else:
                state = "NOT linked yet (open Panel on it)"
            parts.append(f"{name}: {state}")
        return "; ".join(parts) or "none found"

    def _known(self) -> list[tuple[str, dict[str, Any]]]:
        return _all_devices(self.hass, show_on(self._opts))

    def _pages(self) -> list[tuple[str, dict[str, Any]]]:
        """The Panel pages themselves (for pinning a VACA tablet's link by hand)."""
        devices = device_list(self.hass)
        return devices.sorted() if devices else []

    def _move_to_tablets(self) -> None:
        """Settings made for a VACA tablet's page before 0.12.1 now belong to the tablet."""
        devices = device_list(self.hass)
        for sat, device_id in (devices.links if devices else {}).items():
            key = f"{VACA_PREFIX}{sat}"
            if device_id in self._opts[TABLETS] and key not in self._opts[TABLETS]:
                self._opts[TABLETS][key] = self._opts[TABLETS].pop(device_id)

    def _save(self) -> ConfigFlowResult:
        return self.async_create_entry(data=self._opts)

    def __getattr__(self, name: str) -> Any:
        """The menu's "Edit Panel: …" lines are steps edit_0, edit_1, … (one per Panel)."""
        prefix = "async_step_edit_"
        if name.startswith(prefix) and name[len(prefix):].isdigit():
            index = int(name[len(prefix):])

            async def step(user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
                others = self._others()
                if index >= len(others):
                    return await self.async_step_init()
                self._panel = others[index]
                return await self.async_step_panel()

            return step
        raise AttributeError(name)

    # ---- menu ------------------------------------------------------------

    def _others(self) -> list[str]:
        """The Panels besides the default one."""
        return [pid for pid in self._opts[PANELS] if pid != MAIN]

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        self._opts = raw_options(self.config_entry)
        self._move_to_tablets()
        # Each dedicated Panel gets its own line (labels the translations don't cover).
        menu: dict[str, str] = {"general": "General (default for every device)"}
        for index, pid in enumerate(self._others()):
            menu[f"edit_{index}"] = f"Edit Panel: {panel_title(self._opts, pid)}"
        menu["panel_add"] = "Add a Panel"
        if self._others():
            menu["panel_remove"] = "Remove a Panel"
        menu["tablet_pick"] = "Settings for one device"
        panels = ", ".join(panel_title(self._opts, pid) for pid in self._others()) or "none yet"
        return self.async_show_menu(
            step_id="init",
            menu_options=menu,
            description_placeholders={
                "default": panel_title(self._opts, MAIN),
                "panels": panels,
                "device_count": str(len(self._known())),
                "vaca": self._link_status(),
            },
        )

    # ---- General: the default Panel, for every device without its own ------

    async def async_step_general(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        self._panel = MAIN
        return await self._panel_form("general", user_input)

    # ---- the other Panels ------------------------------------------------

    async def async_step_panel_pick(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        others = self._others()
        if not others:
            return self.async_abort(reason="no_panels")
        if len(others) == 1:
            self._panel = others[0]
            return await self.async_step_panel()
        if user_input is not None:
            self._panel = user_input["panel"] if user_input.get("panel") in others else others[0]
            return await self.async_step_panel()
        schema = vol.Schema(
            {
                vol.Required("panel", default=others[0]): SelectSelector(
                    SelectSelectorConfig(
                        options=[o for o in _panel_options(self._opts) if o["value"] != MAIN],
                        mode=SelectSelectorMode.DROPDOWN,
                    )
                )
            }
        )
        return self.async_show_form(step_id="panel_pick", data_schema=schema)

    async def async_step_panel(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        return await self._panel_form("panel", user_input)

    async def _panel_form(self, step_id: str, user_input: dict[str, Any] | None) -> ConfigFlowResult:
        """A Panel's settings. General (the default for every device) also has the VACA
        links; a dedicated Panel also has the devices that use it."""
        opts = self._opts
        pid = self._panel
        stored = opts[PANELS][pid]
        current = normalize(stored)
        tablets: dict[str, str] = {}  # the VACA links are on each VACA tablet's own page now
        known = self._known()
        # A device belongs to one Panel: those on another dedicated Panel aren't offered.
        free = [
            (d, info)
            for d, info in known
            if (opts[TABLETS].get(d) or {}).get("panel") in (None, "", pid)
            or (opts[TABLETS].get(d) or {}).get("panel") not in opts[PANELS]
        ]
        views = await _view_entries(self.hass, current[CONF_SOURCE], current[CONF_URL_PATH])
        view_keys = [v["key"] for v in views]
        errors: dict[str, str] = {}
        if user_input is not None:
            if user_input[CONF_SOURCE] in all_paths(opts):
                errors[CONF_SOURCE] = "source_is_self"
            else:
                title = (user_input.get(CONF_TITLE) or "").strip() or current[CONF_TITLE]
                if title != current[CONF_TITLE]:
                    stored[CONF_TITLE] = title
                    from . import async_rename_dashboard  # noqa: PLC0415 - circular import

                    await async_rename_dashboard(self.hass, current[CONF_URL_PATH], title)
                same_source = user_input[CONF_SOURCE] == current[CONF_SOURCE]
                stored[CONF_SOURCE] = user_input[CONF_SOURCE]
                stored[CONF_IDLE_TIMEOUT] = int(user_input[CONF_IDLE_TIMEOUT])
                # Without a view list the field isn't shown: keep what was there.
                stored[CONF_HOME_VIEW] = _home_value(user_input.get(CONF_HOME_VIEW, current[CONF_HOME_VIEW]))
                if not same_source:
                    stored[HIDDEN_VIEWS] = []  # another dashboard: its views all show until picked
                elif "shown_views" in user_input:
                    shown = set(user_input["shown_views"] or [])
                    # Nothing ticked means all views.
                    stored[HIDDEN_VIEWS] = [k for k in view_keys if k not in shown] if shown else []
                for values in _parse_sections(user_input, current, view_keys).values():
                    stored.update(values)
                if step_id == "general":
                    if CONF_SHOW_ON in user_input:
                        opts[CONF_SHOW_ON] = [a for a in SHOW_ON_APPS if a in (user_input[CONF_SHOW_ON] or [])]
                    self._save_voice_tablets(tablets, user_input.get(SECTION_VOICE_TABLETS, {}))
                else:
                    self._save_users(pid, free, user_input)
                return self._save()

        fields: dict[Any, Any] = {}
        if step_id == "general":
            # Where Panel runs, for every Panel.
            fields[vol.Optional(CONF_SHOW_ON, default=[])] = SelectSelector(
                SelectSelectorConfig(
                    options=[
                        SelectOptionDict(value="ha_app", label="Home Assistant app (phones and tablets)"),
                        SelectOptionDict(value="vaca", label="View Assist Companion App (VACA)"),
                        SelectOptionDict(value="browser", label="Web browsers (computers, Fully Kiosk, ...)"),
                    ],
                    multiple=True,
                    mode=SelectSelectorMode.LIST,
                )
            )
        fields |= {
            vol.Required(CONF_TITLE): TextSelector(),
            **_source_field(self.hass, all_paths(opts)),
            **_idle_field(),
        }
        suggested: dict[str, Any] = {
            **current,
            CONF_HOME_VIEW: current[CONF_HOME_VIEW] or HOME_FIRST,
            CONF_SHOW_ON: show_on(opts),
        }
        if views:
            hidden = set(current[HIDDEN_VIEWS])
            fields[vol.Optional("shown_views", default=[])] = SelectSelector(
                SelectSelectorConfig(options=_view_options(views, view_keys), multiple=True, mode=SelectSelectorMode.LIST)
            )
            suggested["shown_views"] = [k for k in view_keys if k not in hidden]
            # The view Panel opens on and returns to; views before it sit to its left.
            fields[vol.Required(CONF_HOME_VIEW, default=HOME_FIRST)] = SelectSelector(
                SelectSelectorConfig(
                    options=[SelectOptionDict(value=HOME_FIRST, label="First view")]
                    + _view_options(views, view_keys, skip_subviews=True),
                    mode=SelectSelectorMode.DROPDOWN,
                )
            )
        if step_id != "general" and free:
            fields[vol.Optional("devices", default=[])] = SelectSelector(
                SelectSelectorConfig(
                    options=_device_choices(self.hass, free),
                    multiple=True,
                    mode=SelectSelectorMode.LIST,
                )
            )
            suggested["devices"] = [d for d, _ in free if (opts[TABLETS].get(d) or {}).get("panel") == pid]
        schema = self.add_suggested_values_to_schema(vol.Schema(fields), user_input or suggested)
        schema = schema.extend(_sections_schema(current, views, view_keys, own=None))
        if tablets:
            schema = schema.extend(
                {vol.Required(SECTION_VOICE_TABLETS): section(self._voice_tablets_schema(tablets, self._pages()), {"collapsed": True})}
            )
        return self.async_show_form(
            step_id=step_id,
            data_schema=schema,
            errors=errors,
            description_placeholders={"panel": panel_title(opts, pid)},
        )

    def _save_users(self, pid: str, free: list[tuple[str, dict[str, Any]]], user_input: dict[str, Any]) -> None:
        """The devices that use this Panel (only ones not on another dedicated Panel)."""
        opts = self._opts
        chosen = set(user_input.get("devices") or [])
        for device_id, _ in free:
            tablet = opts[TABLETS].get(device_id) or {}
            if device_id in chosen:
                tablet["panel"] = pid
            elif tablet.get("panel") == pid:
                tablet.pop("panel")
            if tablet:
                opts[TABLETS][device_id] = tablet
            else:
                opts[TABLETS].pop(device_id, None)

    def _voice_tablets_schema(self, tablets: dict[str, str], known: list[tuple[str, dict[str, Any]]]) -> vol.Schema:
        chosen = self._opts.get(CONF_VOICE_SATS) or {}
        devices = device_list(self.hass)
        links = devices.links if devices else {}
        paths = current_paths(self.hass)
        fields: dict[Any, Any] = {}
        for label, sat in tablets.items():
            fields[
                vol.Required(label, default=VOICE_AUTO, description=_suggest(chosen.get(sat, VOICE_AUTO)))
            ] = SelectSelector(
                SelectSelectorConfig(
                    options=_tablet_options(known, links.get(sat), paths.get(sat), chosen.get(sat), set(links.values())),
                    mode=SelectSelectorMode.DROPDOWN,
                )
            )
        return vol.Schema(fields)

    def _save_voice_tablets(self, tablets: dict[str, str], voice: dict[str, Any]) -> None:
        sats = dict(self._opts.get(CONF_VOICE_SATS) or {})
        for label, sat in tablets.items():
            if label in voice:
                value = voice[label]
                if value and value != VOICE_AUTO:
                    sats[sat] = value
                else:
                    sats.pop(sat, None)
        self._opts[CONF_VOICE_SATS] = sats

    async def async_step_panel_add(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """A new Panel dashboard: it starts with the main Panel's settings."""
        opts = self._opts
        errors: dict[str, str] = {}
        if user_input is not None:
            url_path = user_input[CONF_URL_PATH].strip().lower()
            registry = lovelace_dashboards(self.hass) or {}
            if not URL_PATH_RE.match(url_path):
                errors[CONF_URL_PATH] = "invalid_url_path"
            elif url_path in registry or url_path in all_paths(opts) or url_path in opts[PANELS]:
                errors[CONF_URL_PATH] = "url_path_taken"
            elif user_input[CONF_SOURCE] in (url_path, *all_paths(opts)):
                errors[CONF_SOURCE] = "source_is_self"
            else:
                new = copy.deepcopy(opts[PANELS][MAIN])
                for key in (CONF_HOME_VIEW, CONF_TAB_HIDDEN, CONF_BELL_HIDDEN):
                    new.pop(key, None)  # those belong to the main Panel's views
                new.update(
                    {
                        CONF_URL_PATH: url_path,
                        CONF_TITLE: user_input[CONF_TITLE].strip() or url_path,
                        CONF_SOURCE: user_input[CONF_SOURCE],
                    }
                )
                opts[PANELS][url_path] = new
                return self._save()
        schema = vol.Schema(
            {
                vol.Required(CONF_TITLE): TextSelector(),
                vol.Required(CONF_URL_PATH): TextSelector(),
                **_source_field(self.hass, all_paths(opts)),
            }
        )
        return self.async_show_form(
            step_id="panel_add",
            data_schema=self.add_suggested_values_to_schema(schema, user_input),
            errors=errors,
        )

    async def async_step_panel_remove(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Delete a Panel (not the main one) and its dashboard."""
        opts = self._opts
        choices = [o for o in _panel_options(opts) if o["value"] != MAIN]
        if not choices:
            return self.async_abort(reason="no_panels")
        if user_input is not None:
            pid = user_input["panel"]
            if pid in opts[PANELS] and pid != MAIN:
                url_path = opts[PANELS][pid].get(CONF_URL_PATH)
                del opts[PANELS][pid]
                for key in DEFAULT_PANEL.values():
                    if opts.get(key) == pid:
                        opts.pop(key)
                for tablet in opts[TABLETS].values():
                    if tablet.get("panel") == pid:
                        tablet.pop("panel")
                if url_path:
                    from . import async_delete_dashboard  # noqa: PLC0415 - circular import

                    await async_delete_dashboard(self.hass, url_path)
            return self._save()
        schema = vol.Schema(
            {
                vol.Required("panel"): SelectSelector(
                    SelectSelectorConfig(options=choices, mode=SelectSelectorMode.DROPDOWN)
                )
            }
        )
        return self.async_show_form(step_id="panel_remove", data_schema=schema)

    # ---- one device ------------------------------------------------------

    async def async_step_tablet_pick(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        known = self._known()
        if not known:
            return self.async_abort(reason="no_devices")
        if user_input is not None:
            self._device = user_input["device"]
            return await self.async_step_tablet()
        schema = vol.Schema(
            {
                vol.Required("device"): SelectSelector(
                    SelectSelectorConfig(
                        options=_device_choices(self.hass, known),
                        mode=SelectSelectorMode.DROPDOWN,
                    )
                )
            }
        )
        return self.async_show_form(step_id="tablet_pick", data_schema=schema)

    async def async_step_tablet(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """One device: its Panel, whether Panel is its default, and settings it changes for itself."""
        opts = self._opts
        info = dict(self._known()).get(self._device, {})
        kind = info.get("kind")
        tablet = opts[TABLETS].get(self._device) or {}
        panel_id = assigned_panel(opts, self._device, kind)
        overrides = overrides_for(tablet, panel_id)  # only those made for this Panel
        base = normalize(opts[PANELS][panel_id])
        current = normalize({**opts[PANELS][panel_id], **overrides, CONF_URL_PATH: base[CONF_URL_PATH]})
        # A VACA tablet's voice and extras: its own, whatever Panel it shows.
        is_vaca = self._device.startswith(VACA_PREFIX)
        satellite = self._device[len(VACA_PREFIX):] if is_vaca else ""
        current_voice = normalize(
            {**opts[PANELS][panel_id], **(tablet.get("voice") or {}), CONF_URL_PATH: base[CONF_URL_PATH]}
        )
        views = await _view_entries(self.hass, base[CONF_SOURCE], base[CONF_URL_PATH])
        view_keys = [v["key"] for v in views]
        own = {name: any(k in overrides for k in keys) for name, keys in SECTION_KEYS.items()}

        if user_input is not None:
            new: dict[str, Any] = {}
            choice = user_input.get("panel")
            if choice in opts[PANELS]:
                new["panel"] = choice
            default = user_input.get("default", "auto")
            if default in ("yes", "no"):
                new["default"] = default
            new_overrides: dict[str, Any] = {}
            home = user_input.get(CONF_HOME_VIEW, overrides.get(CONF_HOME_VIEW, HOME_DEFAULT))
            if home and home != HOME_DEFAULT:
                new_overrides[CONF_HOME_VIEW] = _home_value(home)
            if user_input.get(CONF_IDLE_TIMEOUT) is not None:
                new_overrides[CONF_IDLE_TIMEOUT] = int(user_input[CONF_IDLE_TIMEOUT])
            voice: dict[str, Any] = {}
            for name, values in _parse_sections(user_input, current, view_keys).items():
                if name in VACA_SECTIONS:
                    voice.update(values)
                elif user_input.get(name, {}).get(OWN):
                    new_overrides.update(values)
            if is_vaca:
                new["voice"] = voice
                sats = dict(opts.get(CONF_VOICE_SATS) or {})
                link = user_input.get("link", VOICE_AUTO)
                if link and link != VOICE_AUTO:
                    sats[satellite] = link
                else:
                    sats.pop(satellite, None)
                opts[CONF_VOICE_SATS] = sats
            if new_overrides:
                new["overrides"] = new_overrides
                new[OVERRIDES_PANEL] = panel_id  # they belong to the Panel shown in this form
            if new:
                opts[TABLETS][self._device] = new
            else:
                opts[TABLETS].pop(self._device, None)
            return self._save()

        panel_choices = [SelectOptionDict(value=PANEL_DEFAULT, label="General")] + [
            o for o in _panel_options(opts) if o["value"] != MAIN
        ]
        current_panel = tablet.get("panel") if tablet.get("panel") in opts[PANELS] and tablet.get("panel") != MAIN else PANEL_DEFAULT
        fields: dict[Any, Any] = {}
        if is_vaca:
            devices = device_list(self.hass)
            links = devices.links if devices else {}
            chosen = (opts.get(CONF_VOICE_SATS) or {}).get(satellite, VOICE_AUTO)
            fields[vol.Required("link", default=VOICE_AUTO, description=_suggest(chosen))] = SelectSelector(
                SelectSelectorConfig(
                    options=_tablet_options(
                        self._pages(),
                        links.get(satellite),
                        current_paths(self.hass).get(satellite),
                        chosen,
                        set(links.values()),
                    ),
                    mode=SelectSelectorMode.DROPDOWN,
                )
            )
        fields |= {
            vol.Required("panel", default=PANEL_DEFAULT, description=_suggest(current_panel)): SelectSelector(
                SelectSelectorConfig(options=panel_choices, mode=SelectSelectorMode.DROPDOWN)
            ),
            vol.Required(
                "default", default="auto", description=_suggest("no" if tablet.get("default") == "no" else "auto")
            ): SelectSelector(
                SelectSelectorConfig(options=["auto", "no"], mode=SelectSelectorMode.DROPDOWN, translation_key="tablet_default")
            ),
        }
        if views:
            fields[
                vol.Required(
                    CONF_HOME_VIEW,
                    default=HOME_DEFAULT,
                    description=_suggest(overrides.get(CONF_HOME_VIEW) or HOME_DEFAULT),
                )
            ] = SelectSelector(
                SelectSelectorConfig(
                    options=[SelectOptionDict(value=HOME_DEFAULT, label="Same as its Panel")]
                    + _view_options(views, view_keys, skip_subviews=True),
                    mode=SelectSelectorMode.DROPDOWN,
                )
            )
        idle = overrides.get(CONF_IDLE_TIMEOUT)
        fields[vol.Optional(CONF_IDLE_TIMEOUT, description=_suggest(idle) if idle is not None else None)] = (
            NumberSelector(
                NumberSelectorConfig(min=0, max=3600, step=5, unit_of_measurement="s", mode=NumberSelectorMode.BOX)
            )
        )
        schema = vol.Schema(fields).extend(_sections_schema(current, views, view_keys, own=own))
        if is_vaca:
            schema = schema.extend(_sections_schema(current_voice, views, view_keys, own=None, names=VACA_SECTIONS))
        return self.async_show_form(
            step_id="tablet",
            data_schema=schema,
            description_placeholders={
                "device": device_label(info) if info else self._device,
                "panel": panel_title(opts, panel_id),
            },
        )


# ---- the feature sections (shared by a Panel and a device) -----------------


def _sections_schema(
    current: dict[str, Any],
    views: list[dict[str, Any]],
    view_keys: list[str],
    own: dict[str, bool] | None,
    names: tuple[str, ...] = PANEL_SECTIONS,
) -> dict[Any, Any]:
    """Feature sections. With own (a device), each starts with "use own settings"."""
    builders = {
        SECTION_TAB: lambda: _tab_schema(current, views, view_keys),
        SECTION_DOCK: lambda: _dock_schema(current),
        SECTION_BELL: lambda: _bell_schema(current, views, view_keys),
        SECTION_VOICE: lambda: _voice_schema(current),
        SECTION_EXTRAS: lambda: _extras_schema(current),
    }
    collapsed_panel = {
        SECTION_TAB: False,
        SECTION_DOCK: False,
        SECTION_BELL: not current[CONF_BELL_ENABLED],
        SECTION_VOICE: not current[CONF_VOICE_ENABLED],
        SECTION_EXTRAS: not current[CONF_VOICE_ENABLED],
    }
    extra: dict[Any, Any] = {}
    for name in names:
        schema = builders[name]()
        if own is None:
            collapsed = collapsed_panel[name]
        else:
            schema = vol.Schema(
                {vol.Required(OWN, default=False, description=_suggest(own[name])): BooleanSelector()}
            ).extend(schema.schema)
            collapsed = not own[name]
        extra[vol.Required(name)] = section(schema, {"collapsed": collapsed})
    return extra


def _parse_sections(
    user_input: dict[str, Any], current: dict[str, Any], view_keys: list[str]
) -> dict[str, dict[str, Any]]:
    """Flat settings from each submitted section."""
    out: dict[str, dict[str, Any]] = {}
    if SECTION_TAB in user_input:
        tab = user_input[SECTION_TAB]
        hidden = list(current[CONF_TAB_HIDDEN])
        if "tab_views" in tab:
            # Stored as the views to leave out, so new views get the tab.
            shown = set(tab["tab_views"])
            hidden = [key for key in view_keys if key not in shown]
        out[SECTION_TAB] = {
            CONF_TAB_ENABLED: bool(tab.get(CONF_TAB_ENABLED, False)),
            CONF_TAB_HIDDEN: hidden,
            CONF_TAB_STYLE: (tab.get(CONF_TAB_STYLE) or DEFAULT_TAB_STYLE).strip(),
            CONF_TAB_WIDTH: int(tab.get(CONF_TAB_WIDTH, DEFAULT_TAB_WIDTH)),
            CONF_TAB_ICON: bool(tab.get(CONF_TAB_ICON, True)),
        }
    if SECTION_DOCK in user_input:
        dock = user_input[SECTION_DOCK]
        out[SECTION_DOCK] = {
            CONF_DOCK_ENABLED: bool(dock.get(CONF_DOCK_ENABLED, False)),
            CONF_DOCK_ON_SCROLL: dock.get(CONF_DOCK_ON_SCROLL, DEFAULT_DOCK_ON_SCROLL),
            CONF_DOCK_WIDTH: int(dock.get(CONF_DOCK_WIDTH, DEFAULT_DOCK_WIDTH)),
            CONF_DOCK_SIZE: int(dock.get(CONF_DOCK_SIZE, DEFAULT_DOCK_SIZE)),
            CONF_DOCK_HIDE_AFTER: int(dock.get(CONF_DOCK_HIDE_AFTER, DEFAULT_DOCK_HIDE_AFTER)),
            CONF_DOCK_STYLE: (dock.get(CONF_DOCK_STYLE) or "").strip(),
        }
    if SECTION_BELL in user_input:
        bell = user_input[SECTION_BELL]
        bell_hidden = list(current[CONF_BELL_HIDDEN])
        if "bell_views" in bell:
            # Stored as the views to leave out, so new views get the popup.
            shown = set(bell["bell_views"])
            bell_hidden = [key for key in view_keys if key not in shown]
        out[SECTION_BELL] = {
            CONF_BELL_ENABLED: bool(bell.get(CONF_BELL_ENABLED, False)),
            CONF_BELL_ENTITY: bell.get(CONF_BELL_ENTITY) or "",
            CONF_BELL_STATE: (bell.get(CONF_BELL_STATE) or "on").strip() or "on",
            CONF_BELL_CAMERA: bell.get(CONF_BELL_CAMERA) or "",
            CONF_BELL_STILL: bell.get(CONF_BELL_STILL) or "",
            CONF_BELL_HOLD: int(bell.get(CONF_BELL_HOLD, DEFAULT_BELL_HOLD)),
            CONF_BELL_SOUND: bool(bell.get(CONF_BELL_SOUND, True)),
            CONF_BELL_HIDDEN: bell_hidden,
        }
    if SECTION_VOICE in user_input:
        voice = user_input[SECTION_VOICE]
        out[SECTION_VOICE] = {
            CONF_VOICE_ENABLED: bool(voice.get(CONF_VOICE_ENABLED, True)),
            CONF_VOICE_ICONS: bool(voice.get(CONF_VOICE_ICONS, True)),
            CONF_VOICE_CORNER: voice.get(CONF_VOICE_CORNER, DEFAULT_VOICE_CORNER),
            CONF_VOICE_TEXT: bool(voice.get(CONF_VOICE_TEXT, True)),
            CONF_VOICE_HOLD: int(voice.get(CONF_VOICE_HOLD, DEFAULT_VOICE_HOLD)),
        }
    if SECTION_EXTRAS in user_input:
        extras = user_input[SECTION_EXTRAS]
        out[SECTION_EXTRAS] = {
            CONF_TIMERS: bool(extras.get(CONF_TIMERS, True)),
            CONF_NAV: bool(extras.get(CONF_NAV, True)),
            CONF_MEDIA: bool(extras.get(CONF_MEDIA, True)),
            CONF_AWAY_MINUTES: int(extras.get(CONF_AWAY_MINUTES, 0)),
            CONF_AWAY_ACTION: extras.get(CONF_AWAY_ACTION, DEFAULT_AWAY_ACTION),
            CONF_APPROACH: bool(extras.get(CONF_APPROACH, True)),
            CONF_GESTURES: bool(extras.get(CONF_GESTURES, False)),
            CONF_DARK_BELOW: int(extras.get(CONF_DARK_BELOW, 0)),
        }
    return out


def _bell_schema(current: dict[str, Any], views: list[dict[str, Any]], view_keys: list[str]) -> vol.Schema:
    """The doorbell popup section (suggested values set by hand: it's nested)."""

    def entity(key: str, domains: list[str]) -> tuple[Any, Any]:
        value = current.get(key) or None
        return (
            vol.Optional(key, description=_suggest(value) if value else None),
            EntitySelector(EntitySelectorConfig(domain=domains)),
        )

    hidden = set(current.get(CONF_BELL_HIDDEN, []))
    fields: dict[Any, Any] = {
        vol.Required(
            CONF_BELL_ENABLED, default=False, description=_suggest(bool(current.get(CONF_BELL_ENABLED)))
        ): BooleanSelector(),
    }
    key, sel = entity(CONF_BELL_ENTITY, list(BELL_DOMAINS))
    fields[key] = sel
    fields[
        vol.Optional(CONF_BELL_STATE, default="on", description=_suggest(current.get(CONF_BELL_STATE, "on")))
    ] = TextSelector()
    key, sel = entity(CONF_BELL_CAMERA, ["camera"])
    fields[key] = sel
    key, sel = entity(CONF_BELL_STILL, ["image", "camera"])
    fields[key] = sel
    fields[
        vol.Optional(
            CONF_BELL_HOLD,
            default=DEFAULT_BELL_HOLD,
            description=_suggest(current.get(CONF_BELL_HOLD, DEFAULT_BELL_HOLD)),
        )
    ] = NumberSelector(
        NumberSelectorConfig(min=5, max=600, step=5, unit_of_measurement="s", mode=NumberSelectorMode.BOX)
    )
    fields[
        vol.Required(CONF_BELL_SOUND, default=True, description=_suggest(bool(current.get(CONF_BELL_SOUND, True))))
    ] = BooleanSelector()
    if views:
        fields[
            vol.Optional("bell_views", default=[], description=_suggest([k for k in view_keys if k not in hidden]))
        ] = SelectSelector(
            SelectSelectorConfig(options=_view_options(views, view_keys), multiple=True, mode=SelectSelectorMode.LIST)
        )
    return vol.Schema(fields)


def _voice_schema(current: dict[str, Any]) -> vol.Schema:
    """The voice assistant section (the tablets' links are on the General page)."""
    return vol.Schema(
        {
            vol.Required(
                CONF_VOICE_ENABLED, default=True, description=_suggest(bool(current.get(CONF_VOICE_ENABLED, True)))
            ): BooleanSelector(),
            vol.Required(
                CONF_VOICE_ICONS, default=True, description=_suggest(bool(current.get(CONF_VOICE_ICONS, True)))
            ): BooleanSelector(),
            vol.Required(
                CONF_VOICE_CORNER,
                default=DEFAULT_VOICE_CORNER,
                description=_suggest(
                    current.get(CONF_VOICE_CORNER)
                    if current.get(CONF_VOICE_CORNER) in VOICE_CORNERS
                    else DEFAULT_VOICE_CORNER
                ),
            ): SelectSelector(
                SelectSelectorConfig(
                    options=list(VOICE_CORNERS), mode=SelectSelectorMode.DROPDOWN, translation_key=CONF_VOICE_CORNER
                )
            ),
            vol.Required(
                CONF_VOICE_TEXT, default=True, description=_suggest(bool(current.get(CONF_VOICE_TEXT, True)))
            ): BooleanSelector(),
            vol.Optional(
                CONF_VOICE_HOLD,
                default=DEFAULT_VOICE_HOLD,
                description=_suggest(current.get(CONF_VOICE_HOLD, DEFAULT_VOICE_HOLD)),
            ): NumberSelector(
                NumberSelectorConfig(min=1, max=120, step=1, unit_of_measurement="s", mode=NumberSelectorMode.BOX)
            ),
        }
    )


def _extras_schema(current: dict[str, Any]) -> vol.Schema:
    """Tablet extras: timers, voice navigation, media, presence, gestures, dark mode."""

    def switch(key: str, default: bool) -> tuple[Any, Any]:
        return (
            vol.Required(key, default=default, description=_suggest(bool(current.get(key, default)))),
            BooleanSelector(),
        )

    fields: dict[Any, Any] = dict([switch(CONF_TIMERS, True), switch(CONF_NAV, True), switch(CONF_MEDIA, True)])
    fields[
        vol.Optional(CONF_AWAY_MINUTES, default=0, description=_suggest(current.get(CONF_AWAY_MINUTES, 0)))
    ] = NumberSelector(
        NumberSelectorConfig(min=0, max=240, step=1, unit_of_measurement="min", mode=NumberSelectorMode.BOX)
    )
    fields[
        vol.Required(
            CONF_AWAY_ACTION,
            default=DEFAULT_AWAY_ACTION,
            description=_suggest(
                current.get(CONF_AWAY_ACTION) if current.get(CONF_AWAY_ACTION) in AWAY_ACTIONS else DEFAULT_AWAY_ACTION
            ),
        )
    ] = SelectSelector(
        SelectSelectorConfig(options=list(AWAY_ACTIONS), mode=SelectSelectorMode.DROPDOWN, translation_key=CONF_AWAY_ACTION)
    )
    key, sel = switch(CONF_APPROACH, True)
    fields[key] = sel
    key, sel = switch(CONF_GESTURES, False)
    fields[key] = sel
    fields[
        vol.Optional(CONF_DARK_BELOW, default=0, description=_suggest(current.get(CONF_DARK_BELOW, 0)))
    ] = NumberSelector(
        NumberSelectorConfig(min=0, max=500, step=1, unit_of_measurement="lx", mode=NumberSelectorMode.BOX)
    )
    return vol.Schema(fields)


def _dock_schema(current: dict[str, Any]) -> vol.Schema:
    """The bottom menu section (suggested values set by hand: it's nested)."""
    return vol.Schema(
        {
            vol.Required(
                CONF_DOCK_ENABLED, default=False, description=_suggest(bool(current.get(CONF_DOCK_ENABLED)))
            ): BooleanSelector(),
            vol.Required(
                CONF_DOCK_ON_SCROLL,
                default=DEFAULT_DOCK_ON_SCROLL,
                description=_suggest("fade" if current.get(CONF_DOCK_ON_SCROLL) == "fade" else DEFAULT_DOCK_ON_SCROLL),
            ): SelectSelector(
                SelectSelectorConfig(
                    options=list(DOCK_SCROLL_MODES), mode=SelectSelectorMode.DROPDOWN, translation_key=CONF_DOCK_ON_SCROLL
                )
            ),
            vol.Optional(
                CONF_DOCK_WIDTH,
                default=DEFAULT_DOCK_WIDTH,
                description=_suggest(current.get(CONF_DOCK_WIDTH, DEFAULT_DOCK_WIDTH)),
            ): NumberSelector(
                NumberSelectorConfig(min=30, max=100, step=1, unit_of_measurement="%", mode=NumberSelectorMode.SLIDER)
            ),
            vol.Optional(
                CONF_DOCK_SIZE,
                default=DEFAULT_DOCK_SIZE,
                description=_suggest(current.get(CONF_DOCK_SIZE, DEFAULT_DOCK_SIZE)),
            ): NumberSelector(
                NumberSelectorConfig(min=40, max=88, step=2, unit_of_measurement="px", mode=NumberSelectorMode.SLIDER)
            ),
            vol.Optional(
                CONF_DOCK_HIDE_AFTER,
                default=DEFAULT_DOCK_HIDE_AFTER,
                description=_suggest(hide_after_seconds(current)),
            ): NumberSelector(
                NumberSelectorConfig(min=0, max=3600, step=5, unit_of_measurement="s", mode=NumberSelectorMode.BOX)
            ),
            vol.Optional(CONF_DOCK_STYLE, description=_suggest(current.get(CONF_DOCK_STYLE, ""))): TextSelector(
                TextSelectorConfig(multiline=True)
            ),
        }
    )


def _tab_schema(current: dict[str, Any], views: list[dict[str, Any]], view_keys: list[str]) -> vol.Schema:
    """The page tab section (suggested values set by hand: it's nested)."""
    hidden = set(current.get(CONF_TAB_HIDDEN, []))
    fields: dict[Any, Any] = {
        vol.Required(
            CONF_TAB_ENABLED, default=False, description=_suggest(bool(current.get(CONF_TAB_ENABLED)))
        ): BooleanSelector(),
    }
    if views:
        fields[
            vol.Optional("tab_views", default=[], description=_suggest([k for k in view_keys if k not in hidden]))
        ] = SelectSelector(
            SelectSelectorConfig(options=_view_options(views, view_keys), multiple=True, mode=SelectSelectorMode.LIST)
        )
    fields[
        vol.Required(CONF_TAB_ICON, default=True, description=_suggest(bool(current.get(CONF_TAB_ICON, True))))
    ] = BooleanSelector()
    fields[
        vol.Optional(
            CONF_TAB_WIDTH, default=DEFAULT_TAB_WIDTH, description=_suggest(current.get(CONF_TAB_WIDTH, DEFAULT_TAB_WIDTH))
        )
    ] = NumberSelector(
        NumberSelectorConfig(min=15, max=100, step=1, unit_of_measurement="%", mode=NumberSelectorMode.SLIDER)
    )
    fields[
        vol.Optional(
            CONF_TAB_STYLE, default=DEFAULT_TAB_STYLE, description=_suggest(current.get(CONF_TAB_STYLE, DEFAULT_TAB_STYLE))
        )
    ] = TextSelector(TextSelectorConfig(multiline=True))
    return vol.Schema(fields)
