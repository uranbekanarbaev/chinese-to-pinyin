# Prompt для другого чата: выложить новую welcome page и убрать старую

Скопируй всё ниже линии в новый чат. Отвечай по-русски.

---

Задача: на сайте **https://pinyinconvert.com** выложить новую страницу **https://pinyinconvert.com/welcome/** (она заменяет старые страницы `/welcome-page/chinese-to-pinyin…`), а старые страницы убрать (с редиректом на новую). Страница готова, дизайн и тексты НЕ переделывай. Сайт `hsk-tutor.com` и всё остальное на основном домене не трогай. Ключи и секреты не читай и не печатай.

## Что именно выкладывать (коротко)

- **Выложить только папку** `deploy/dist/welcome/` (она же `deploy/static/welcome/`, 19 МБ картинок + файлы страницы) как `https://pinyinconvert.com/welcome/`. Остальной сайт не перезаписывай: архив `deploy/pinyin-site.zip` — это сборка всего сайта, брать из него нужно только папку `welcome/`, если не уверен, что остальные страницы на сервере совпадают с ней.
- Старые страницы `/welcome-page/…` убрать только после выхода расширения 2.1.0 в магазине (шаг 2).
- Расширение, модели (`models.pinyinconvert.com`) и `hsk-tutor.com` не трогать.

## Где что лежит (абсолютные пути)

Корень проекта: `/Users/uranbekanarbaev/Documents/Programmatica.com/site_parser/creatives_workfolder/gpt-moderation/taobao_search/chinese-to-pinyin`

- **Новая страница (источник):** `deploy/static/welcome/` — `index.html`, `welcome.js`, `welcome.css`, `welcome-i18n.js` (все 28 языков), `i18n.js`, `language-picker.js`, `language-picker.css`, `img/` (картинки закрепления, шесть картинок шагов на английском и в подпапках `img/<код языка>/step-1…6.jpg` — интерфейс расширения на 27 других языках, 19 МБ). Эти файлы закоммичены в проекте.
- **Готовая сборка сайта:** `deploy/dist/` (в ней уже есть `welcome/`, проверено: идентична источнику) и архив `deploy/pinyin-site.zip` (29,8 МБ, с картинками на 28 языках). Прежние архивы сохранены для отката: `deploy/pinyin-site.before-welcome-pictures.zip` (16,3 МБ, страница с английскими картинками) и `deploy/pinyin-site.before-welcome-v3.zip` (до новой страницы).
- Сборка заново: `node deploy/build.js` (`--zip` — ещё и архив). Всё из `deploy/static/` копируется в сборку само.
- Копия для репозитория сайта (GitLab): `website-production/deploy/static/welcome/` — идентична источнику, но в том репозитории **не закоммичена**.
- **Старые страницы:** `deploy/static/welcome-page/chinese-to-pinyin.html`, `chinese-to-pinyin-edge.html`, `chinese-to-pinyin-firefox.html` (адреса `/welcome-page/chinese-to-pinyin`, `…-edge`, `…-firefox`).
- Тесты страниц сайта: `tests/site-pages.test.js`, `tests/pages-site.test.js`, `scripts/test-welcome-v2.cjs`, `tests/welcome-page.test.js` (новая страница).

## Что это за страница

Одна страница, два вида: «закрепи значок» и «как пользоваться» (`/welcome/#usage`). Какой показать, решает расширение: оно открывает страницу адресом
`https://pinyinconvert.com/welcome/?amp_device_id=…&pinned=0|1&lang=xx` (закреплён ли значок на панели, язык расширения). Страница сама опрашивает расширение каждые 1,5 с и переключается, когда значок закрепили. Язык страницы и расширения синхронизированы. В `<head>` есть `noindex,nofollow`: **не добавляй её в sitemap**. Все ссылки внутри страницы абсолютные (`/welcome/img/...`), поэтому она должна открываться ровно по `/welcome/`.

Расширение (версия 2.1.0, в магазин загружается сейчас) при установке открывает именно этот адрес. Опубликованные версии 1.1.0 и 2.0.1 всё ещё открывают старый `/welcome-page/chinese-to-pinyin…`.

## Что нужно сделать

### Шаг 1. Выложить `/welcome/` (сразу, ничего не ломает)
1. Выясни, **как сайт реально хостится** (в проекте сказано «Cloudflare Pages», но пользователь называет VPS с nginx). Не гадай: посмотри конфигурацию и скажи, что нашёл. Сохрани копию того, что лежит на сервере сейчас (бэкап), прежде чем что-то заменять.
2. Положи папку `welcome/` рядом с остальной статикой так, чтобы работали адреса `/welcome/` (и `/welcome` без слэша → на `/welcome/`), `/welcome/#usage`, `/welcome/welcome.js`, `/welcome/img/step-1.jpg` и т. д. Кэш для картинок и JS можно как у `/assets/*` (час), для `index.html` не кэшировать надолго.
3. Не удаляй и не меняй DNS-запись `models` (поддомен `models.pinyinconvert.com` — это Cloudflare R2 с файлами моделей расширения, к сайту отношения не имеет).
4. Проверь `curl -sI` и в настоящем браузере: `https://pinyinconvert.com/welcome/`, `…/welcome/?pinned=1&lang=de`, `…/welcome/#usage`, `…/welcome/img/step-1.jpg`. Должно быть 200, на `?lang=de` страница по-немецки, `lang=ar` — справа налево, переключатель языка справа сверху работает.

### Шаг 2. Убрать старую страницу — **после того, как в магазине появится 2.1.0**
Старые версии расширения (1.1.0, 2.0.1) новым пользователям открывают старый адрес и **не умеют** отвечать новой странице (кнопка «Show pinyin» у них не сработает). Поэтому:
- **Спроси пользователя, вышла ли версия 2.1.0 в Chrome Web Store.** Если нет — шаг 2 пока не делай и так и скажи.
- Если да (или пользователь скажет сделать сразу): замени три старых адреса на редирект **302** на `/welcome/` **с сохранением строки запроса** (там `amp_device_id`, он нужен метрике): `/welcome-page/chinese-to-pinyin`, `/welcome-page/chinese-to-pinyin-edge`, `/welcome-page/chinese-to-pinyin-firefox` (и с `.html`, и со слэшем в конце). Для Cloudflare Pages это файл `_redirects`, для nginx — `return 302 /welcome/$is_args$args;`. Проверь, что `?amp_device_id=x` доезжает до новой страницы.
- Удали файлы `deploy/static/welcome-page/*.html` из проекта (и из `website-production/deploy/static/`), поправь тесты, которые ждут эти страницы, и `scripts/test-welcome-v2.cjs`. Страницы `uninstall-page/*` и `onboarding-v2/*` не трогай.
- Позже, когда редирект побудет пару недель, его можно заменить на 301.

### Шаг 3 (уже сделан, только если нужно обновить)
Картинки шагов «Как пользоваться» уже сняты на всех 28 языках (переведён только интерфейс расширения; китайский текст, демо-страница и окно браузера одинаковые). Страница сама берёт картинки текущего языка, а если их нет — английские. Если интерфейс расширения изменится и картинки надо переснять: `scripts/welcome-screens/README.md` (`npm i --no-save playwright-core@1.54`, Chrome for Testing 1254, `node scripts/welcome-screens/capture.js` ~10 минут, затем `compose.js`), проверка `npx jest --testEnvironment jsdom tests/welcome-page.test.js`, `node deploy/build.js --zip`, копия `deploy/static/welcome/` в `website-production/deploy/static/welcome/` и выкладка как в шаге 1.

## Как отчитаться
Скажи по-русски: как сайт хостится, что именно выложено и куда, какие адреса проверены (и что они вернули), что сделано с редиректом (или почему шаг 2 отложен), где лежит бэкап прежнего состояния.
