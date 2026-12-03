/* Code errors of the extension's own pages go to Amplitude as `js_error` (at most 5 different ones per page), so broken
   features show up in the charts. Only the message, the file name and the line are sent: never text the person typed. */
(function () {
  const seen = new Set();
  const surface = (typeof location !== 'undefined' && location.pathname.split('/').pop().replace('.html', '')) || 'background';
  function report(kind, message, file, line) {
    try {
      const text = String(message || 'unknown').slice(0, 140), key = kind + text;
      if (seen.has(key) || seen.size >= 5) return;
      seen.add(key);
      const track = self.track || self.ampTrack;
      if (typeof track === 'function') track('js_error', { kind, message: text, file: String(file || '').split('/').pop().slice(0, 60), line: line || 0, surface });
    } catch (e) { /* reporting never breaks anything */ }
  }
  self.addEventListener('error', e => report('error', e.message, e.filename, e.lineno));
  self.addEventListener('unhandledrejection', e => report('rejection', e.reason && (e.reason.message || e.reason)));
  self.CTPErrors = { report };
})();
