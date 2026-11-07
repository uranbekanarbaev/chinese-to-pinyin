// Print / save as PDF: the popup leaves the study sheet in storage and opens this page, which prints it (the browser's own PDF writer).
chrome.storage.local.get('printJob', ({ printJob }) => {
  chrome.storage.local.remove('printJob');
  document.getElementById('doc').innerHTML = printJob || '';
  setTimeout(() => window.print(), 400);
});
