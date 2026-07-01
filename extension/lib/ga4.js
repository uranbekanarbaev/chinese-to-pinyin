const _GA4_MEASUREMENT_ID = 'G-9RS3KPD63T';
// GA4 Admin → Data Streams → your stream → Measurement Protocol API secrets
const _GA4_API_SECRET = '';

const _GA4_MP_ENDPOINT = 'https://www.google-analytics.com/mp/collect';

async function _ga4GetClientId() {
  const KEY = 'ga4_client_id';
  const stored = await chrome.storage.local.get(KEY);
  if (stored[KEY]) return stored[KEY];
  const id = Date.now() + '.' + Math.random().toString(36).slice(2, 8);
  await chrome.storage.local.set({ [KEY]: id });
  return id;
}

async function ga4Track(eventNameRu, properties = {}) {
  if (!_GA4_API_SECRET) return;
  try {
    const clientId = await _ga4GetClientId();
    fetch(
      _GA4_MP_ENDPOINT + '?measurement_id=' + _GA4_MEASUREMENT_ID + '&api_secret=' + _GA4_API_SECRET,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          client_id: clientId,
          events: [{ name: eventNameRu, params: { ...properties, engagement_time_msec: 1 } }],
        }),
      }
    ).catch(() => {});
  } catch (e) {
    console.debug('[ga4]', e);
  }
}

// Unified tracker — calls Amplitude + GA4 simultaneously.
// Same event name and properties in both systems.
function track(eventNameRu, props = {}) {
  ampTrack(eventNameRu, props);
  ga4Track(eventNameRu, props);
}
