// Print / save as PDF: the popup leaves the markup in storage and opens this page, which prints it (the browser's own PDF writer, so the characters need no font of ours).
chrome.storage.local.get('printJob', ({ printJob }) => {
  chrome.storage.local.remove('printJob');
  document.getElementById('doc').innerHTML = printJob || '';
  setTimeout(() => window.print(), 300);
});
