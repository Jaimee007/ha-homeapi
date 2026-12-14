"""Names shared by the integration's Home Assistant modules."""

from datetime import time, timedelta

DOMAIN = "homeapi"
CONF_URL = "url"
CONF_API_KEY = "api_key"

REFRESH_INTERVAL = timedelta(minutes=5)

# The calendar entity shows each meal as an event at these times (local time zone).
LUNCH_START, LUNCH_END = time(14, 0), time(15, 30)
DINNER_START, DINNER_END = time(21, 0), time(22, 0)
