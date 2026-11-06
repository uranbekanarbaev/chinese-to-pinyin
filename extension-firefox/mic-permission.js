// Asks for the microphone in a tab of the extension: a toolbar popup closes when Chrome's permission bubble takes the focus.
const result = document.getElementById('result');
document.getElementById('allow').onclick = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
    result.className = 'ok';
    result.textContent = 'Done. Close this tab, open the extension and press Dictate.';
  } catch (error) {
    result.className = 'err';
    result.textContent = error && error.name === 'NotFoundError' ? 'No microphone was found.' : 'The microphone is blocked. Click the camera icon in the address bar and allow it, then try again.';
  }
};
