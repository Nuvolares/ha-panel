"""Constants for Panel."""

DOMAIN = "panel_dashboard"
VERSION = "0.2.3"

# Where the frontend script is served from.
STATIC_URL = "/panel_dashboard_static"
SCRIPT_NAME = "panel-dashboard.js"

CONF_URL_PATH = "url_path"
CONF_TITLE = "title"
CONF_SOURCE = "source_dashboard"
CONF_IDLE_TIMEOUT = "idle_timeout"

DEFAULT_URL_PATH = "wall-panel"
DEFAULT_TITLE = "Panel"
DEFAULT_ICON = "mdi:tablet-dashboard"
# "lovelace" is the built-in Overview dashboard.
DEFAULT_SOURCE = "lovelace"
DEFAULT_IDLE_TIMEOUT = 60

EVENT_LOVELACE_UPDATED = "lovelace_updated"
