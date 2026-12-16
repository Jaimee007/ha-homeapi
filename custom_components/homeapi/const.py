"""Names shared by the integration's Home Assistant modules."""

from datetime import time, timedelta

DOMAIN = "homeapi"
# Relative to the Home Assistant config folder: this is the file to copy to a new machine, and part of every backup.
DB_FILE = "homeapi/menu.db"

REFRESH_INTERVAL = timedelta(minutes=5)

# The calendar entity shows each meal as an event at these times (local time zone).
LUNCH_START, LUNCH_END = time(14, 0), time(15, 30)
DINNER_START, DINNER_END = time(21, 0), time(22, 0)

# Google Calendar publication (options of the config entry).
OPT_CAL_ENABLED = "calendar_enabled"
OPT_CAL_ID = "calendar_id"
OPT_CAL_CREDENTIALS = "calendar_credentials"
OPT_CAL_LUNCH = "calendar_lunch_time"
OPT_CAL_DINNER = "calendar_dinner_time"
OPT_CAL_MINUTES = "calendar_minutes"
DEFAULT_CREDENTIALS = "homeapi/google-service-account.json"  # relative to the config folder
WORKER_INTERVAL = timedelta(seconds=20)

# Ingredient pictures (Bring! catalog), downloaded once. `www/` is served by Home Assistant as `/local/`.
IMAGES_DIR = "www/homeapi/items"
IMAGES_URL = "/local/homeapi/items"
CATALOG_FILE = "homeapi/image_catalog.json"
