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
