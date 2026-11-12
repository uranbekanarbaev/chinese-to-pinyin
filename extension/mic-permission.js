// Asks for the microphone in a tab of the extension: a toolbar popup closes when Chrome's permission bubble takes the focus.
const result = document.getElementById('result');
const T = key => (self.CTPI18n ? self.CTPI18n.t(key) : key);
if (self.CTPI18n) { self.CTPI18n.apply(); self.CTPI18n.load(); }
document.getElementById('allow').onclick = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
    result.className = 'ok';
    result.textContent = T('Done. Close this tab, open the extension and press Dictate.');
  } catch (error) {
    result.className = 'err';
    result.textContent = T(error && error.name === 'NotFoundError' ? 'No microphone was found.' : 'The microphone is blocked. Click the camera icon in the address bar and allow it, then try again.');
  }
};
