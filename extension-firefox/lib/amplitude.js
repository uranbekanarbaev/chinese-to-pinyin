/* humanSignal extension build marker. Bundled into amplitude.js; no new permissions. */
var _ampBuildType = 'unknown';
var _ampBuildReady = new Promise(function(resolve) {
  var api = typeof browser !== 'undefined' ? browser : typeof chrome !== 'undefined' ? chrome : null;
  var timer = typeof setTimeout === 'function' ? setTimeout(resolve, 300) : null;
  function finish(info) {
    if (info && info.installType) _ampBuildType = info.installType === 'development' ? 'development' : 'store';
    if (typeof clearTimeout === 'function') clearTimeout(timer); resolve();
  }
  function fallback() {
    try { _ampBuildType = 'update_url' in api.runtime.getManifest() ? 'store' : 'development'; } catch (_) {}
    finish();
  }
  try {
    if (!api || !api.management || !api.management.getSelf) return fallback();
    if (typeof browser !== 'undefined' && api === browser) {
      Promise.resolve(api.management.getSelf()).then(finish, fallback);
    } else {
      var pending = api.management.getSelf(function(info) {
        if (api.runtime.lastError || !info) fallback(); else finish(info);
      });
      if (pending && typeof pending.then === 'function') pending.then(finish, fallback);
    }
  } catch (_) { fallback(); }
});
function _ampBuildFetch(input, init) {
  return _ampBuildReady.then(function() {
    try {
      if (init && typeof init.body === 'string' && init.body.charAt(0) === '{') {
        var payload = JSON.parse(init.body);
        if (Array.isArray(payload.events)) {
          payload.events.forEach(function(event) {
            event.event_properties = Object.assign({}, event.event_properties || {}, {build_type:_ampBuildType});
          });
          init = Object.assign({}, init, {body:JSON.stringify(payload)});
        }
      } else if (init && typeof init.body === 'string' && init.body.indexOf('identification=') !== -1) {
        var body = new URLSearchParams(init.body), ids = JSON.parse(body.get('identification'));
        ids.forEach(function(id) {
          id.user_properties = Object.assign({}, id.user_properties || {});
          id.user_properties.$set = Object.assign({}, id.user_properties.$set || {}, {build_type:_ampBuildType});
        });
        body.set('identification', JSON.stringify(ids));
        init = Object.assign({}, init, {body:body.toString()});
      }
    } catch (_) { /* analytics must not affect extension actions */ }
    return fetch(input, init);
  });
}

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

function _ampEnv() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const tablet = /iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua));
  const mobile = /Android|iPhone|iPod|Mobile/i.test(ua);
  return {
    device_class: tablet ? 'tablet' : mobile ? 'mobile' : 'desktop',
    os_family: /Windows/i.test(ua) ? 'Windows' : /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iPod/i.test(ua) ? 'iOS' : /Mac OS X/i.test(ua) ? 'macOS' : /CrOS/i.test(ua) ? 'ChromeOS' : /Linux/i.test(ua) ? 'Linux' : 'Other',
    browser: /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /YaBrowser/.test(ua) ? 'Yandex' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : 'Other',
  };
}

async function ampTrack(eventType, properties = {}) {
  try {
    const deviceId = await _ampGetDeviceId();
    _ampBuildFetch(_AMP_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        api_key: _AMP_API_KEY,
        events: [{
          event_type:       eventType,
          device_id:        deviceId,
          platform:         'Firefox Extension',
          app_version:      chrome.runtime.getManifest().version,
          os_name:          'Firefox',
          language:         (typeof navigator !== 'undefined' ? navigator.language : null) || 'en',
          time:             Date.now(),
          user_properties: { $set: { browser: 'Firefox' } },
          event_properties: { ..._ampEnv(), ...properties },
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
    _ampBuildFetch(_AMP_ID_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      keepalive: true,
      body: 'api_key=' + _AMP_API_KEY + '&identification=' + encodeURIComponent(identification),
    }).catch(() => {});
  } catch (e) {
    console.debug('[amplitude identify]', e);
  }
}
