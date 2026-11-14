// The text recognition for pictures of web pages (images, video frames, the screen). It lives in an offscreen page of the extension so
// that the pages themselves are never slowed down: a content script cannot start the recognition worker, this page can.
// Requests come from background.js: {target:'ocr-host', dataUrl} → {ok, lines, width, height}; {target:'ocr-host', action:'prepare'} → {ok} once the model is here. One at a time.
let chain = Promise.resolve();
chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (!message || message.target !== 'ocr-host') return;
  chain = chain.then(async () => {
    try {
      if (message.action === 'prepare') {
        // the recognition model comes first (downloaded once; the page shows the progress from storage.local.modelProgress)
        if (typeof self.TextDetector !== 'function') await self.CTPModels.ensure('ocr');
        respond({ ok: true });
        return;
      }
      const blob = await (await fetch(message.dataUrl)).blob();
      const bitmap = await createImageBitmap(blob);
      const { width, height } = bitmap;
      const result = await self.CTPOcr.recognize(bitmap);
      respond({ ok: true, lines: result.lines, width, height });
    } catch (error) { respond({ ok: false, error: String((error && error.message) || error) }); }
  });
  return true;
});
