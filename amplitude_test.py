"""
Amplitude analytics test script for Chinese-to-Pinyin Chrome Extension.
Sends sample events to verify the API key works and the event schema is correct.
"""

import time
import uuid
from amplitude import Amplitude, BaseEvent, EventOptions, IdentifyEvent, Identify

API_KEY = "6768d92e071e71910de104a7fa68b53b"

client = Amplitude(API_KEY)

# Generate a stable test user ID
TEST_USER_ID = "test_user_python_" + str(uuid.uuid4())[:8]
TEST_DEVICE_ID = "test_device_" + str(uuid.uuid4())[:8]

print(f"Testing Amplitude with API key: {API_KEY[:8]}...")
print(f"User ID: {TEST_USER_ID}")
print(f"Device ID: {TEST_DEVICE_ID}\n")


def send_event(event_type: str, properties: dict = None):
    event = BaseEvent(
        event_type=event_type,
        user_id=TEST_USER_ID,
        device_id=TEST_DEVICE_ID,
        event_properties=properties or {},
        platform="Chrome Extension",
        os_name="Chrome",
        app_version="1.0.0",
        time=int(time.time() * 1000),
    )
    client.track(event)
    print(f"  [sent] {event_type}  {properties or ''}")


print("=== Sending test events ===\n")

# 1. Extension installed
send_event("extension_installed", {
    "version": "1.0.0",
    "browser": "Chrome",
    "locale": "ru",
})

time.sleep(0.1)

# 2. Popup opened
send_event("popup_opened", {
    "source": "toolbar_icon",
})

time.sleep(0.1)

# 3. Chinese text converted
send_event("chinese_converted", {
    "char_count": 12,
    "mode": "tone_marks",          # tone_marks | tone_numbers | no_tones
    "source_page": "taobao.com",
    "pinyin_result": "nǐ hǎo shìjiè",
})

time.sleep(0.1)

# 4. Settings changed
send_event("settings_changed", {
    "setting": "display_mode",
    "old_value": "tone_marks",
    "new_value": "tone_numbers",
})

time.sleep(0.1)

# 5. Context menu used
send_event("context_menu_used", {
    "action": "convert_selection",
    "char_count": 5,
})

time.sleep(0.1)

# 6. Error event
send_event("conversion_error", {
    "error_type": "empty_input",
    "page": "1688.com",
})

# Flush all queued events
client.flush()
print("\n=== All events flushed to Amplitude ===")
print("Check your Amplitude dashboard → Events → Live View")
print(f"\nFilter by user_id = '{TEST_USER_ID}' to see these exact events.")
