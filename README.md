# Chinese to Pinyin 2.0.0

Локальная рабочая версия из трёх частей:

- `extension/` — Chrome/Edge/Brave MV3 extension 2.0.0.
- `website/` — адаптивный desktop/mobile frontend.
- `backend/` — локальный Node.js API, SQLite, упражнения, PDF/Anki export и прокси к существующему TTS backend.

Старая версия 1.1.0 сохранена без изменений в `chinese-to-pinyin-old-version-1.1.0.zip`.

## Локальный запуск

Требуется Node.js 24+ (используется встроенный `node:sqlite`).

```bash
cd backend
npm install
npm start
```

Сайт и API откроются на `http://127.0.0.1:8787`. Затем загрузите папку `extension/` как unpacked extension. OAuth пока намеренно не подключён: кнопка Log in показывает понятный статус и не имитирует авторизацию.

## TTS

Секретные API-ключи из соседнего Chinese Text-to-Speech проекта не копируются. Новый backend делегирует синтез уже настроенному локальному TTS-сервису, сохраняя его цепочку Google → AWS → Baidu → Tencent → iFlytek:

```bash
CTP_TTS_BACKEND_URL=http://127.0.0.1:8000 npm start
```

Если сервис не запущен, интерфейс использует браузерный `speechSynthesis` fallback.

## Перевод

Связный zh→en перевод выполняется локальным Chrome Translator API после явного пользовательского действия/скачивания модели. Точное слово может использовать встроенный CC-CEDICT fallback. Набор отдельных словарных значений никогда не показывается как перевод предложения. На неподдерживаемых браузерах отображается честный статус; на мобильном Chrome встроенный Translator API сейчас недоступен.

## Vocabulary и упражнения

- До 500 китайских символов на локального пользователя.
- База: 2 988 иероглифов и HSK-словарь на 5 316 слов, скопированные в `backend/data/` для автономного запуска.
- Режимы: Pinyin, Characters, Meaning, Listen, Speak.
- Для нового пользователя — 10 базовых иероглифов.
- Далее алгоритм повышает вероятность ошибочных слов, снижает уже усвоенные и не повторяет только что показанное.
- Export to Anki — UTF-8 TSV для импорта в Anki; Export PDF — готовый PDF-файл.

## Метрики

Extension отправляет существующие Amplitude events. Website/backend всегда пишут события в локальную SQLite-таблицу `events`. Для отправки web/backend событий в Amplitude задайте `CTP_AMPLITUDE_API_KEY`; при локальном тестировании удалённая отправка выключена, если ключ не задан. Полная схема: `METRICS.md`.

## Тесты

```bash
npm test
npm --prefix backend test
```

Также выполнен smoke test в официальном Chrome for Testing: popup 2.0.0, content-script injection, ruby-аннотация динамической страницы, панель выделения и сохранение через localhost API.
