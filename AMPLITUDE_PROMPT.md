# Промпт: Amplitude Analytics для Chinese to Pinyin

Открой в директории:
`/Users/uranbekanarbaev/Documents/Programmatica.com/site_parser/creatives_workfolder/gpt-moderation/taobao_search/chinese-to-pinyin`

---

## ЗАДАНИЕ

Исправь и дополни Amplitude analytics в двух местах:
1. **Расширение** — `extension/`
2. **Welcome + Uninstall страницы** на общем домене hsk-tutor — строго только 2 файла, ничего больше не трогать

**Не меняй** логику аннотации пиньиня, URL-ы, настройки форматов, CSS, изображения, чужие страницы.

---

## Ключ

```
Amplitude API Key: 916679c660861c2c9888b2f93f0675f2
```

---

## ЧАСТЬ 1 — Расширение

### Структура
```
extension/
  lib/
    amplitude.js   ← ИСПРАВИТЬ ключ: заменить 6768d92e... на 916679c660861c2c9888b2f93f0675f2
    pinyin-pro.js  ← НЕ ТРОГАТЬ
  background.js    ← проверить ampTrack вызовы, дополнить если чего не хватает
  popup.html       ← убедиться что загружает lib/amplitude.js
  popup.js         ← добавить события попапа
  content.js       ← добавить события аннотации страниц
  manifest.json
```

### Шаг 1 — Исправь ключ в extension/lib/amplitude.js
Замени `"6768d92e071e71910de104a7fa68b53b"` на `"916679c660861c2c9888b2f93f0675f2"`.

### Шаг 2 — Прочитай background.js, popup.js, content.js
Посмотри какие `ampTrack` вызовы уже есть. Добавь те, которых не хватает из списка:

**background.js:**
```javascript
// onInstalled → install:
ampTrack('Расш_установлено', { версия: manifest.version, язык_браузера: chrome.i18n.getUILanguage() })

// onInstalled → update:
ampTrack('Расш_обновлено', { новая_версия: manifest.version })
```

**popup.js** — добавь в конце файла:
```javascript
chrome.storage.local.get('ctp_popup_opened', (data) => {
  chrome.storage.sync.get(['pinyinFormat', 'autoAnnotate'], (settings) => {
    const первый_раз = !data.ctp_popup_opened;
    ampTrack('Расш_попап_открыт', {
      первый_раз,
      формат_пиньиня: settings.pinyinFormat || 'symbol',
      авто_аннотация: !!settings.autoAnnotate,
    });
    if (первый_раз) chrome.storage.local.set({ ctp_popup_opened: true });
  });
});
```

В обработчик конвертации текста (найди где результат отображается):
```javascript
ampTrack('Расш_конвертация_текста', { кол_во_иероглифов: N, формат: currentFormat })
```

При смене формата пиньиня:
```javascript
ampTrack('Расш_формат_изменён', { новый_формат: format })
```

При включении/выключении авто-аннотации:
```javascript
ampTrack('Расш_авто_аннотация_переключена', { включена: boolean })
```

**content.js** (если есть аннотация страниц):
```javascript
ampTrack('Расш_страница_аннотирована', { кол_во_иероглифов: N, домен: location.hostname, формат: currentFormat })
```

---

## ЧАСТЬ 2 — HSK Tutor Frontend (СТРОГО ТОЛЬКО ЭТИ 2 ФАЙЛА)

Домен hsk-tutor.com содержит welcome/uninstall страницы для разных расширений.
Нужно добавить метрики **только** в страницы chinese-to-pinyin.
**Ничего больше не открывать, не читать, не менять.**

### Файл 1:
```
/Users/uranbekanarbaev/Documents/Programmatica.com/site_parser/creatives_workfolder/gpt-moderation/taobao_search/hsk-tutor/frontend/app/welcome-page/chinese-to-pinyin/page.tsx
```

Прочитай файл. Там уже есть вызов `trackEvent('приветственная_страница_открыта')` — **замени его** на прямой fetch с правильным ключом и правильным именем события. Не трогай ничего кроме этого вызова. Не меняй импорты, JSX, конфетти-анимацию.

Замени старый trackEvent вызов на:
```typescript
useEffect(() => {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  const ampDid = params.get('amp_did') || params.get('amp_device_id')
    || localStorage.getItem('amp_device_id')
    || ('web_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
  localStorage.setItem('amp_device_id', ampDid);
  fetch('https://api2.amplitude.com/2/httpapi', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({
      api_key: '916679c660861c2c9888b2f93f0675f2',
      events: [{
        event_type: 'Сайт_welcome_просмотрена',
        device_id: ampDid,
        platform: 'Web',
        time: Date.now(),
        event_properties: {
          расширение: 'chinese-to-pinyin',
          реферер: document.referrer || 'прямой',
          связан_с_расширением: !!(params.get('amp_did') || params.get('amp_device_id')),
        },
      }],
    }),
  }).catch(() => {});
}, []);
```

Если там используется импорт `trackEvent` из `@/lib/amplitude` — удали этот импорт если он больше нигде в файле не нужен.

### Файл 2:
```
/Users/uranbekanarbaev/Documents/Programmatica.com/site_parser/creatives_workfolder/gpt-moderation/taobao_search/hsk-tutor/frontend/app/uninstall-page/chinese-to-pinyin/page.tsx
```

Прочитай файл. Добавь два события:

1. При монтировании (`useEffect`):
```typescript
useEffect(() => {
  if (typeof window === 'undefined') return;
  const did = localStorage.getItem('amp_device_id')
    || ('web_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
  localStorage.setItem('amp_device_id', did);
  fetch('https://api2.amplitude.com/2/httpapi', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
    body: JSON.stringify({
      api_key: '916679c660861c2c9888b2f93f0675f2',
      events: [{ event_type: 'Сайт_uninstall_просмотрена', device_id: did,
        platform: 'Web', time: Date.now(),
        event_properties: { расширение: 'chinese-to-pinyin', реферер: document.referrer || 'прямой' } }],
    }),
  }).catch(() => {});
}, []);
```

2. При отправке формы (найди submit handler, добавь рядом):
```typescript
const did = localStorage.getItem('amp_device_id') || 'web_unknown';
fetch('https://api2.amplitude.com/2/httpapi', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
  body: JSON.stringify({
    api_key: '916679c660861c2c9888b2f93f0675f2',
    events: [{ event_type: 'Сайт_отзыв_об_удалении', device_id: did,
      platform: 'Web', time: Date.now(),
      event_properties: {
        расширение: 'chinese-to-pinyin',
        длина_ответа: answer.trim().length,
        текст_ответа: answer.trim().slice(0, 500),
      } }],
  }),
}).catch(() => {});
```

---

## ЧАСТЬ 3 — Тест

```python
import requests, time, uuid

KEY = "916679c660861c2c9888b2f93f0675f2"
DID = "test_" + uuid.uuid4().hex[:10]

events = [
    ("Расш_установлено",               {"версия": "1.0.0", "язык_браузера": "en"}),
    ("Расш_попап_открыт",              {"первый_раз": True, "формат_пиньиня": "symbol", "авто_аннотация": False}),
    ("Расш_конвертация_текста",        {"кол_во_иероглифов": 15, "формат": "symbol"}),
    ("Расш_формат_изменён",            {"новый_формат": "number"}),
    ("Расш_авто_аннотация_переключена",{"включена": True}),
    ("Расш_страница_аннотирована",     {"кол_во_иероглифов": 230, "домен": "example.com", "формат": "symbol"}),
    ("Сайт_welcome_просмотрена",       {"расширение": "chinese-to-pinyin", "связан_с_расширением": True}),
    ("Сайт_uninstall_просмотрена",     {"расширение": "chinese-to-pinyin"}),
    ("Сайт_отзыв_об_удалении",         {"расширение": "chinese-to-pinyin", "длина_ответа": 25}),
]

for name, props in events:
    r = requests.post("https://api2.amplitude.com/2/httpapi", json={
        "api_key": KEY, "events": [{"event_type": name, "device_id": DID,
        "platform": "Test", "time": int(time.time()*1000), "event_properties": props}]
    }, timeout=10)
    print("✅" if r.json().get("code") == 200 else "❌", name)
    time.sleep(0.3)
```

---

## ЧАСТЬ 4 — Коммит и пуш

```bash
# Расширение
cd /Users/uranbekanarbaev/.../chinese-to-pinyin/extension
git add lib/amplitude.js background.js popup.js popup.html content.js
git commit -m "fix: Amplitude key → chinese-to-pinyin project; add conversion/annotation events"
git push

# HSK frontend (если отдельный git)
cd /Users/uranbekanarbaev/.../hsk-tutor/frontend
git add app/welcome-page/chinese-to-pinyin/page.tsx \
        app/uninstall-page/chinese-to-pinyin/page.tsx
git commit -m "feat: add Amplitude tracking to chinese-to-pinyin welcome/uninstall pages"
git push
```
