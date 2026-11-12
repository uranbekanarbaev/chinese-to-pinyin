/* CTPLanguagePicker.mount(slot) — the language button (flag and code) that goes at the top right of a page, and the window it opens:
   a search box and every language with its flag, in its own name. The choice is saved (storage.sync uiLang) and applied at once. */
(() => {
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  let modal = null, search = null, grid = null, buttons = [];
  const T = key => self.CTPI18n.t(key);

  function build() {
    modal = el('div', 'lang-modal hidden');
    modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true');
    const card = el('div', 'lang-card'), head = el('div', 'lang-head'), title = el('strong', '', T('Choose language')), close = el('button', 'lang-x', '×');
    title.setAttribute('data-t', 'Choose language'); close.setAttribute('data-t-aria', 'Close'); close.setAttribute('aria-label', T('Close')); close.type = 'button';
    head.append(title, close);
    search = el('input', 'lang-search'); search.type = 'text'; search.autocomplete = 'off'; search.spellcheck = false;
    search.setAttribute('data-t-placeholder', 'Type to filter languages…'); search.placeholder = T('Type to filter languages…');
    grid = el('div', 'lang-grid');
    for (const lang of self.CTPI18n.langs) {
      const item = el('button', 'lang-item'); item.type = 'button'; item.dataset.code = lang.code;
      item.dataset.find = [lang.name, lang.sub || '', lang.english || '', lang.code].join(' ').toLowerCase();
      const text = el('span', 'lang-name'); text.append(el('b', '', lang.name)); if (lang.sub) text.append(el('small', '', lang.sub));
      item.append(el('span', 'lang-flag', lang.flag || ''), text);
      grid.appendChild(item);
    }
    card.append(head, search, grid); modal.appendChild(card); document.body.appendChild(modal);
    close.onclick = hide;
    modal.addEventListener('mousedown', e => { if (e.target === modal) hide(); });
    modal.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); hide(); } });
    search.addEventListener('input', filter);
    search.addEventListener('keydown', e => { if (e.key === 'Enter') { const first = [...grid.children].find(i => !i.hidden); if (first) pick(first.dataset.code); } });
    grid.addEventListener('click', e => { const item = e.target.closest('.lang-item'); if (item) pick(item.dataset.code); });
  }
  function filter() {
    const q = search.value.trim().toLowerCase();
    for (const item of grid.children) item.hidden = !!q && !item.dataset.find.includes(q);
  }
  function mark() { for (const item of grid.children) item.classList.toggle('on', item.dataset.code === self.CTPI18n.lang()); }
  function show() { if (!modal || !modal.isConnected) build(); search.value = ''; filter(); mark(); modal.classList.remove('hidden'); search.focus(); }
  function hide() { if (modal) modal.classList.add('hidden'); }
  async function pick(code) { hide(); await self.CTPI18n.save(code); }

  function mount(slot) {
    const button = el('button', 'lang-btn'); button.type = 'button'; button.id = 'lang-open';
    button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('data-t-aria', 'Language'); button.setAttribute('data-t-title', 'Language');
    const flag = el('span', 'flag'), code = el('span', 'code');
    button.append(flag, code);
    const draw = () => {
      const lang = self.CTPI18n.info(self.CTPI18n.lang());
      flag.textContent = lang.flag || '🌐'; code.textContent = lang.code.split('-')[0].toUpperCase();
      button.setAttribute('aria-label', T('Language') + ': ' + lang.name); button.title = T('Language') + ': ' + lang.name;
    };
    button.onclick = show;
    self.CTPI18n.onChange(() => { draw(); if (modal) { mark(); self.CTPI18n.apply(modal); } });
    draw(); slot.appendChild(button);
    return button;
  }
  self.CTPLanguagePicker = { mount, show, hide };
})();
