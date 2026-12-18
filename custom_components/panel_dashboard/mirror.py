"""Make the Panel dashboard show another dashboard's config.

Panel creates a normal storage dashboard (so it can be picked as the default
dashboard), then swaps its config object in Lovelace's dashboard registry for a
proxy that reads from the source dashboard. These are Lovelace internals, so
every lookup is defensive: if anything is missing, Panel falls back to the
dashboard's own (empty) config instead of breaking Lovelace.
"""

from __future__ import annotations

import inspect
import logging
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError

_LOGGER = logging.getLogger(__name__)

LOVELACE = "lovelace"


def lovelace_dashboards(hass: HomeAssistant) -> dict[str | None, Any] | None:
    """Return Lovelace's {url_path: dashboard config} registry (None = Overview)."""
    data = hass.data.get(LOVELACE)
    if data is None:
        return None
    if isinstance(data, dict):  # older Home Assistant
        return data.get("dashboards")
    return getattr(data, "dashboards", None)


def source_key(source: str | None) -> str | None:
    """Map the "lovelace" (Overview) option to the registry's None key."""
    return None if source in (None, "", LOVELACE) else source


def dashboards_collection(hass: HomeAssistant) -> Any | None:
    """Find Lovelace's dashboards storage collection.

    It isn't stored in hass.data, but its websocket "create" handler is a bound
    method of the object that holds it.
    """
    handlers = hass.data.get("websocket_api")
    if not isinstance(handlers, dict):
        return None
    entry = handlers.get("lovelace/dashboards/create")
    if not entry:
        return None
    func: Any = entry[0] if isinstance(entry, tuple) else entry
    for _ in range(10):
        owner = getattr(func, "__self__", None)
        coll = getattr(owner, "storage_collection", None)
        if coll is not None:
            return coll
        nxt = getattr(func, "__wrapped__", None) or getattr(func, "func", None)
        if nxt is None:
            try:
                nxt = inspect.unwrap(func)
            except ValueError:
                return None
            if nxt is func:
                return None
        func = nxt
    return None


def find_dashboard_item(coll: Any, url_path: str) -> dict[str, Any] | None:
    """Return the collection item with this url_path."""
    for item in getattr(coll, "data", {}).values():
        if item.get("url_path") == url_path:
            return item
    return None


class MirrorDashboard:
    """Stands in for the Panel dashboard's config and reads the source's."""

    def __init__(
        self, hass: HomeAssistant, original: Any, source: str | None, hidden: list[str] | None = None
    ) -> None:
        """Wrap the Panel dashboard's own config object."""
        self._hass = hass
        self._original = original
        self.source = source
        # Keys (see view_key) of the source's views this Panel leaves out.
        self.hidden: list[str] = list(hidden or [])

    @property
    def original(self) -> Any:
        """The Panel dashboard's own config object."""
        return self._original

    @property
    def url_path(self) -> str | None:
        """Keep the Panel dashboard's own URL."""
        return self._original.url_path

    # The dashboards collection reads/writes .config (title, icon, ...) on update.
    @property
    def config(self) -> Any:
        """The Panel dashboard's own settings."""
        return self._original.config

    @config.setter
    def config(self, value: Any) -> None:
        self._original.config = value

    def _target(self) -> Any:
        registry = lovelace_dashboards(self._hass) or {}
        key = source_key(self.source)
        target = registry.get(key) if key else (registry.get(LOVELACE) or registry.get(None))
        if target is None or target is self:
            return self._original
        return target

    async def async_delete(self) -> None:
        """Only ever delete Panel's own (unused) config, never the source's."""
        await self._original.async_delete()

    async def async_save(self, config: dict[str, Any]) -> None:
        """Edits made on the Panel dashboard go to the source dashboard."""
        target = self._target()
        if target is self._original:
            raise HomeAssistantError("Panel's source dashboard is not available")
        if self.hidden:
            # Saving the shortened list would delete the left-out views from the source.
            raise HomeAssistantError(
                "This Panel shows only some views of its source dashboard: edit the source dashboard instead"
            )
        await target.async_save(config)

    def _filtered(self, config: Any) -> Any:
        if not self.hidden or not isinstance(config, dict) or not isinstance(config.get("views"), list):
            return config
        views = [v for v in config["views"] if isinstance(v, dict)]
        hidden = set(self.hidden)
        kept = [v for i, v in enumerate(views) if view_key(views, i) not in hidden]
        return {**config, "views": kept or views[:1]}

    async def async_load(self, *args: Any, **kwargs: Any) -> Any:
        """The source's config, without the views this Panel leaves out."""
        return self._filtered(await self._target().async_load(*args, **kwargs))

    async def async_json(self, *args: Any, **kwargs: Any) -> Any:
        target = self._target()
        if not self.hidden:
            return await target.async_json(*args, **kwargs)
        return self._filtered(await target.async_load(*args, **kwargs))

    def __getattr__(self, name: str) -> Any:
        """Everything else (async_json, async_load, mode, ...) comes from the source."""
        return getattr(self._target(), name)


def install_mirror(
    hass: HomeAssistant, url_path: str, source: str | None, hidden: list[str] | None = None
) -> bool:
    """Put the proxy in place. Returns True if it was (re)installed or changed just now."""
    registry = lovelace_dashboards(hass)
    if registry is None:
        return False
    current = registry.get(url_path)
    if current is None:
        return False
    if isinstance(current, MirrorDashboard):
        changed = current.source != source or current.hidden != list(hidden or [])
        current.source = source
        current.hidden = list(hidden or [])
        return changed
    registry[url_path] = MirrorDashboard(hass, current, source, hidden)
    _LOGGER.debug("Panel dashboard /%s now mirrors %s", url_path, source)
    return True


def remove_mirror(hass: HomeAssistant, url_path: str) -> None:
    """Restore the Panel dashboard's own config object."""
    registry = lovelace_dashboards(hass)
    if registry is None:
        return
    current = registry.get(url_path)
    if isinstance(current, MirrorDashboard):
        registry[url_path] = current.original


async def source_views(hass: HomeAssistant, source: str | None) -> list[dict[str, Any]] | None:
    """The source dashboard's views (title, icon, path), or None if unreadable."""
    registry = lovelace_dashboards(hass) or {}
    key = source_key(source)
    # The Overview has been registered under None and under "lovelace" over time.
    candidates = [registry.get(key)]
    if key is None:
        candidates.append(registry.get(LOVELACE))
    for dash in candidates:
        if dash is None:
            continue
        if isinstance(dash, MirrorDashboard):
            dash = dash.original
        config: Any = None
        for args in ((False,), ()):
            try:
                config = await dash.async_load(*args)
                break
            except TypeError:
                continue  # different signature in this Home Assistant version
            except Exception as err:  # noqa: BLE001 - e.g. an auto-generated dashboard
                _LOGGER.debug("Couldn't read the views of %s: %r", source, err)
                break
        views = config.get("views") if isinstance(config, dict) else None
        if isinstance(views, list):
            return [v for v in views if isinstance(v, dict)]
    _LOGGER.debug("No readable views for source dashboard %s", source)
    return None


def _path(view: dict[str, Any]) -> str:
    path = view.get("path")
    return "" if path is None else str(path)


def view_key(views: list[dict[str, Any]], index: int) -> str:
    """Stable id of a view: its path if unique, else '#<position>'. Matches the JS."""
    path = _path(views[index])
    if path and sum(1 for v in views if _path(v) == path) == 1:
        return path
    return f"#{index}"


def key_map(views: list[dict[str, Any]], hidden: list[str]) -> dict[str, str]:
    """Source view key -> the key the same view has in a Panel that leaves some out
    (a view without its own path is known by its position, which shifts)."""
    hide = set(hidden)
    kept = [i for i in range(len(views)) if view_key(views, i) not in hide] or [0]
    shown = [views[i] for i in kept]
    return {view_key(views, i): view_key(shown, j) for j, i in enumerate(kept)}
