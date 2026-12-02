"""Devices (browsers/apps) that have opened Home Assistant, so Panel can be their default."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    CONF_DOCK_HIDE_AFTER,
    CONF_DOCK_HIDE_AFTER_MINUTES,
    DEFAULT_DOCK_HIDE_AFTER,
    DEVICE_KINDS,
    DOMAIN,
)

STORAGE_VERSION = 1
STORAGE_KEY = f"{DOMAIN}.devices"
DATA_DEVICES = f"{DOMAIN}_devices"
SEEN_RESAVE = timedelta(hours=1)  # don't write the file on every page load


class DeviceList:
    """Known devices, kept in .storage/panel_dashboard.devices."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self.devices: dict[str, dict[str, Any]] = {}
        # The views a Panel tablet last showed: [{key, title, icon, subview}].
        # Fallback for the options page when the source config can't be read.
        self.views: list[dict[str, Any]] = []

    async def async_load(self) -> None:
        data = await self._store.async_load() or {}
        self.devices = dict(data.get("devices", {}))
        self.views = list(data.get("views", []))

    def _save(self) -> None:
        self._store.async_delay_save(lambda: {"devices": self.devices, "views": self.views}, 5)

    def set_views(self, views: list[dict[str, Any]]) -> None:
        if views != self.views:
            self.views = views
            self._save()

    def seen(self, device_id: str, name: str, kind: str, user: str | None) -> None:
        """Record a visit; saves only when something changed (or once an hour)."""
        now = dt_util.utcnow()
        old = self.devices.get(device_id)
        new = {"name": name[:80], "kind": kind, "user": user, "last_seen": now.isoformat()}
        if old:
            same = all(old.get(k) == new[k] for k in ("name", "kind", "user"))
            last = dt_util.parse_datetime(old.get("last_seen") or "")
            if same and last and now - last < SEEN_RESAVE:
                return
        self.devices[device_id] = new
        self._save()

    def sorted(self) -> list[tuple[str, dict[str, Any]]]:
        """Most recently seen first."""
        return sorted(
            self.devices.items(), key=lambda item: item[1].get("last_seen") or "", reverse=True
        )


def device_list(hass: HomeAssistant) -> DeviceList | None:
    return hass.data.get(DATA_DEVICES)


def device_label(info: dict[str, Any]) -> str:
    """e.g. 'iPad · Safari — Alex, tablet, last seen 1 Dec 2026'."""
    parts = [info.get("user"), info.get("kind")]
    last = dt_util.parse_datetime(info.get("last_seen") or "")
    if isinstance(last, datetime):
        local = dt_util.as_local(last)
        parts.append(f"last seen {local.day} {local:%b %Y}")
    extra = ", ".join(p for p in parts if p)
    return f"{info.get('name') or 'Unknown device'} — {extra}" if extra else info.get("name", "")


def default_groups(value: Any) -> list[str]:
    """Device groups as a list; also reads the single choice that 0.3.0 stored."""
    if isinstance(value, str):
        return {"tablets": ["tablet"], "mobile": ["phone", "tablet"]}.get(value, [])
    if isinstance(value, (list, tuple)):
        return [kind for kind in value if kind in DEVICE_KINDS]
    return []


def is_default_for(
    groups: list[str], selected: list[str], device_id: str | None, kind: str | None
) -> bool:
    """Should Panel open instead of the normal default dashboard on this device?"""
    if device_id and device_id in selected:
        return True
    return kind in groups


def hide_after_seconds(options: dict[str, Any]) -> int:
    """Seconds before the bottom menu is put away; reads 0.6.0's minutes too."""
    if CONF_DOCK_HIDE_AFTER in options:
        return int(options[CONF_DOCK_HIDE_AFTER])
    if CONF_DOCK_HIDE_AFTER_MINUTES in options:
        return int(options[CONF_DOCK_HIDE_AFTER_MINUTES]) * 60
    return DEFAULT_DOCK_HIDE_AFTER
