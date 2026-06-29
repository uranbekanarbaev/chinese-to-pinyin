const _AMP_API_KEY     = '916679c660861c2c9888b2f93f0675f2';
const _AMP_ENDPOINT    = 'https://api2.amplitude.com/2/httpapi';
const _AMP_ID_ENDPOINT = 'https://api2.amplitude.com/identify';

async function _ampGetDeviceId() {
  const KEY = 'amp_device_id';
  const stored = await chrome.storage.local.get(KEY);
  if (stored[KEY]) return stored[KEY];
  const id = 'ext_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
  await chrome.storage.local.set({ [KEY]: id });
  return id;
}

async function ampTrack(eventType, properties = {}) {
  try {
    const deviceId = await _ampGetDeviceId();
    fetch(_AMP_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        api_key: _AMP_API_KEY,
        events: [{
          event_type:       eventType,
          device_id:        deviceId,
          platform:         'Chrome Extension',
          app_version:      chrome.runtime.getManifest().version,
          os_name:          'Chrome',
          language:         (typeof navigator !== 'undefined' ? navigator.language : null) || 'en',
          time:             Date.now(),
          event_properties: properties,
        }],
      }),
    }).catch(() => {});
  } catch (e) {
    console.debug('[amplitude]', e);
  }
}

// Update user-level properties (всего_аннотаций, любимый_формат, etc.)
async function ampIdentify(userProperties) {
  try {
    const deviceId = await _ampGetDeviceId();
    const identification = JSON.stringify([{
      device_id:       deviceId,
      user_properties: { $set: userProperties },
    }]);
    fetch(_AMP_ID_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      keepalive: true,
      body: 'api_key=' + _AMP_API_KEY + '&identification=' + encodeURIComponent(identification),
    }).catch(() => {});
  } catch (e) {
    console.debug('[amplitude identify]', e);
  }
}
