"""Constants for Panel."""

DOMAIN = "panel_dashboard"
VERSION = "0.7.0"

# Where the frontend script is served from.
STATIC_URL = "/panel_dashboard_static"
SCRIPT_NAME = "panel-dashboard.js"

CONF_URL_PATH = "url_path"
CONF_TITLE = "title"
CONF_SOURCE = "source_dashboard"
CONF_IDLE_TIMEOUT = "idle_timeout"
# The main page: a view key (see mirror.view_key); "" means the first view.
CONF_HOME_VIEW = "home_view"
CONF_DEFAULT_FOR = "default_for"
CONF_DEFAULT_DEVICES = "default_devices"
CONF_TAB_ENABLED = "tab_enabled"
CONF_TAB_HIDDEN = "tab_hidden_views"
CONF_TAB_STYLE = "tab_style"
CONF_TAB_WIDTH = "tab_width"
CONF_TAB_ICON = "tab_show_icon"
CONF_DOCK_ENABLED = "dock_enabled"
CONF_DOCK_ON_SCROLL = "dock_on_scroll"
CONF_DOCK_WIDTH = "dock_width"
CONF_DOCK_STYLE = "dock_style"
CONF_DOCK_SIZE = "dock_size"
CONF_DOCK_HIDE_AFTER = "dock_hide_after_seconds"
CONF_DOCK_HIDE_AFTER_MINUTES = "dock_hide_after"  # 0.6.0 stored minutes under this key

# Device groups that open Panel instead of the normal default dashboard.
DEVICE_KINDS = ["phone", "tablet", "desktop"]

DEFAULT_URL_PATH = "wall-panel"
DEFAULT_TITLE = "Panel"
DEFAULT_ICON = "mdi:tablet-dashboard"
# "lovelace" is the built-in Overview dashboard.
DEFAULT_SOURCE = "lovelace"
DEFAULT_IDLE_TIMEOUT = 60
# The page tab: a small rounded tab at the top centre showing the view's icon and name.
DEFAULT_TAB_STYLE = "background: rgba(38, 40, 52, 0.55);"
DEFAULT_TAB_WIDTH = 33  # percent of the dashboard width
# The bottom menu: a floating bar with an icon per view.
DOCK_SCROLL_MODES = ["stay", "fade"]
DEFAULT_DOCK_ON_SCROLL = "stay"
DEFAULT_DOCK_WIDTH = 90  # maximum, percent of the dashboard width
DEFAULT_DOCK_SIZE = 60  # button size in px; icons scale with it
DEFAULT_DOCK_HIDE_AFTER = 180  # seconds unused before it slides away (0 = never)

EVENT_LOVELACE_UPDATED = "lovelace_updated"
