"""Constants for Panel."""

DOMAIN = "panel_dashboard"
VERSION = "0.12.15"

# Where the frontend script is served from.
STATIC_URL = "/panel_dashboard_static"
SCRIPT_NAME = "panel-dashboard.js"

CONF_URL_PATH = "url_path"
CONF_TITLE = "title"
CONF_SOURCE = "source_dashboard"
CONF_IDLE_TIMEOUT = "idle_timeout"
# The main page: a view key (see mirror.view_key); "" means the first view.
CONF_HOME_VIEW = "home_view"
# Per-device main pages: {device id: view key}; devices not listed use CONF_HOME_VIEW.
CONF_HOME_DEVICES = "home_view_devices"
# Doorbell popup: a ding-dong and a centred live camera when the doorbell rings.
CONF_BELL_ENABLED = "bell_enabled"
CONF_BELL_ENTITY = "bell_entity"  # rings while in CONF_BELL_STATE; an event entity on each new event
CONF_BELL_STATE = "bell_state"
CONF_BELL_CAMERA = "bell_camera"
CONF_BELL_STILL = "bell_still"  # picture until the live feed plays ("" = automatic)
CONF_BELL_HOLD = "bell_hold"  # seconds the popup stays open after a ring
CONF_BELL_SOUND = "bell_sound"
CONF_BELL_HIDDEN = "bell_hidden_views"  # views without the popup (e.g. the calendar)
BELL_DOMAINS = ("binary_sensor", "event", "sensor", "input_boolean", "switch")
DEFAULT_BELL_HOLD = 60
# Voice assistant: status icons (muted, do not disturb, alarm) and a card showing
# what was heard and the reply, for a voice satellite (e.g. View Assist Companion App).
CONF_VOICE_ENABLED = "voice_enabled"
CONF_VOICE_DEVICES = "voice_devices"  # 0.10.0: {Panel device id: satellite}; no longer used
CONF_VOICE_SATS = "voice_satellites"  # {VACA satellite: "__none__" or a Panel device id}; unset = automatic link
CONF_VOICE_ICONS = "voice_icons"
CONF_VOICE_CORNER = "voice_icons_corner"
CONF_VOICE_TEXT = "voice_text"
CONF_VOICE_HOLD = "voice_hold"  # seconds the card stays after the reply
VOICE_CORNERS = ["top_right", "top_left", "bottom_right", "bottom_left"]
DEFAULT_VOICE_CORNER = "top_right"
DEFAULT_VOICE_HOLD = 6
# Tablet extras: features that use the satellite's other entities.
CONF_TIMERS = "voice_timers"  # countdowns for voice timers, alert when done
CONF_NAV = "voice_navigation"  # "show me the calendar" switches the tablet that heard it
CONF_MEDIA = "media_bar"  # now-playing bar for the tablet's media player
CONF_AWAY_MINUTES = "away_minutes"  # nobody seen (motion or touch) for this long: CONF_AWAY_ACTION
CONF_AWAY_ACTION = "away_action"
AWAY_ACTIONS = ["clock", "home"]
DEFAULT_AWAY_ACTION = "clock"
CONF_APPROACH = "wake_on_approach"  # proximity sensor "near" counts as someone there
CONF_GESTURES = "two_finger_talk"  # two-finger swipe down: listen; up: stop talking
CONF_DARK_BELOW = "dark_below_lux"  # dark theme below this light level (0 = off)
# Pushed to tablets over the panel_dashboard/subscribe websocket.
SERVICE_MESSAGE = "message"
SERVICE_SHOW_VIEW = "show_view"
# Where Panel runs (General, for every Panel): "ha_app" Home Assistant Companion App,
# "vaca" View Assist Companion App, "browser" any other browser. Elsewhere a Panel
# dashboard shows its cards without Home Assistant's top bar, but no Panel features.
CONF_SHOW_ON = "show_on"
SHOW_ON_APPS = ["ha_app", "vaca", "browser"]
DEFAULT_SHOW_ON = ["ha_app", "vaca"]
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
