/* Tiny first script: paints a useful startup state before the pinyin engine is parsed. */
(() => {
  const startedAt = performance.now();
  // Chrome-family toolbar popups cannot exceed 600 CSS pixels. On shorter displays use 80% of
  // the available screen instead, then let the popup's own main/result areas scroll. Keeping this
  // calculation in the tiny bootstrap prevents a large 600px flash before the application loads.
  const availableHeight = Number(self.screen?.availHeight) || 750;
  const popupHeight = Math.max(420, Math.min(600, Math.floor(availableHeight * 0.8)));
  document.documentElement.style.setProperty('--ctp-popup-height', `${popupHeight}px`);
  const message = () => document.getElementById('startup-message');
  let finished = false;
  const slowTimer = setTimeout(() => {
    if (!finished && message()) message().textContent = self.CTPI18n ? CTPI18n.t('Still opening… If this continues, refresh the page and reopen the extension.') : 'Still opening… If this continues, refresh the page and reopen the extension.';
  }, 3500);

  self.__ctpPopupBootAt = startedAt;
  self.__ctpPopupReady = () => {
    if (finished) return;
    finished = true;
    clearTimeout(slowTimer);
    document.body.classList.remove('loading', 'failed');
    document.getElementById('startup-state')?.setAttribute('hidden', '');
  };
  self.__ctpPopupFail = () => {
    if (finished) return;
    clearTimeout(slowTimer);
    document.body.classList.add('failed');
    const el = message();
    if (el) el.textContent = self.CTPI18n ? CTPI18n.t('The popup could not finish loading. Refresh the page and reopen the extension.') : 'The popup could not finish loading. Refresh the page and reopen the extension.';
  };

  addEventListener('error', () => self.__ctpPopupFail(), { once: true });
  addEventListener('unhandledrejection', () => self.__ctpPopupFail(), { once: true });
})();
