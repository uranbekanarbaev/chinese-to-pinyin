import requests, time, uuid, json, sys

KEY = "916679c660861c2c9888b2f93f0675f2"
DID = "test_" + uuid.uuid4().hex[:10]

print(f"Device ID: {DID}\n--- Events ---")

events = [
    # 1. Установка / первый визит
    ("Расш_расширение_установлено",          {"версия": "1.0.0", "язык": "ru"}),
    ("Расш_расширение_обновлено",            {"предыдущая_версия": "0.9.0", "новая_версия": "1.0.0"}),

    # 2. Ключевое действие — иконка + аннотация
    ("Расш_иконка_нажата",                   {"первый_раз": True, "формат_пиньиня": "symbol", "авто_аннотация": False}),
    ("Расш_контекстное_меню_нажато",         {"длина_текста": 12, "есть_контент": True}),
    ("Расш_аннотация_запрошена",             {"формат": "symbol"}),
    ("Расш_аннотация_получена",              {"время_мс": 43, "кол_во_иероглифов": 230, "домен": "example.com", "формат": "symbol", "источник": "ручная"}),
    ("Расш_аннотация_запрошена",             {"формат": "symbol"}),
    ("Расш_аннотация_получена",              {"время_мс": 38, "кол_во_иероглифов": 185, "домен": "youtube.com", "формат": "symbol", "источник": "авто"}),
    ("Расш_аннотация_ошибка",               {"тип": "нет_ответа_от_страницы"}),
    ("Расш_аннотации_удалены",              {}),
    ("Расш_аннотация_видео_запрошена",      {"формат": "symbol"}),
    ("Расш_аннотация_видео_получена",       {"время_мс": 55, "формат": "symbol"}),
    ("Расш_аннотация_видео_удалена",        {}),

    # 3. Конвертация текста в попапе
    ("Расш_конвертация_текста",             {"кол_во_иероглифов": 15, "формат": "symbol"}),

    # 4. Вовлечение
    ("Расш_результат_скопирован",           {"вид": "пиньинь", "кол_во_иероглифов": 15}),
    ("Расш_результат_скопирован",           {"вид": "иероглифы", "кол_во_иероглифов": 15}),
    ("Расш_результат_скопирован",           {"вид": "оба", "кол_во_иероглифов": 15}),
    ("Расш_текст_очищен",                   {}),

    # 5. Настройки
    ("Расш_настройка_формат_изменена",      {"значение": "num"}),
    ("Расш_настройка_цвет_изменена",        {"значение": "#FCD34D"}),
    ("Расш_настройка_авто_аннотация_изменена", {"значение": True}),

    # 6. AHA moment
    ("Расш_пользователь_активирован",       {"запросов": 5, "дней_с_первого": 0}),

    # 7. UI прочее
    ("Расш_рейтинг_оставлен",              {"оценка": 5}),
    ("Расш_баннер_показан",                {"тип": "warn", "заголовок": "Not available on this page"}),
    ("Расш_обновить_страницу",             {}),
]

ok_count = 0
for name, props in events:
    r = requests.post("https://api2.amplitude.com/2/httpapi", json={
        "api_key": KEY,
        "events": [{"event_type": name, "device_id": DID,
                    "platform": "Chrome Extension", "app_version": "1.0.0",
                    "time": int(time.time() * 1000),
                    "event_properties": props}]
    }, timeout=10)
    code = r.json().get("code")
    status = "✅" if code == 200 else f"❌ ({code})"
    print(f"{status}  {name}")
    if code == 200: ok_count += 1
    time.sleep(0.15)

# Test ampIdentify (user properties)
print("\n--- Identify ---")
identification = json.dumps([{
    "device_id": DID,
    "user_properties": {
        "$set": {
            "всего_аннотаций":       5,
            "первая_аннотация_дата": "2025-06-29T12:00:00Z",
            "любимый_формат":        "symbol",
            "авто_аннотация_включена": False,
        }
    }
}])
r = requests.post("https://api2.amplitude.com/identify",
    headers={"Content-Type": "application/x-www-form-urlencoded"},
    data="api_key=" + KEY + "&identification=" + requests.utils.quote(identification),
    timeout=10)
# identify endpoint returns plain-text "success", not JSON
ok = r.status_code == 200 and r.text.strip() == "success"
status = "✅" if ok else f"❌ ({r.status_code}: {r.text[:80]})"
print(f"{status}  ampIdentify (user properties: всего_аннотаций, любимый_формат, авто_аннотация_включена)")
if ok: ok_count += 1

print(f"\n{ok_count}/{len(events)+1} проверок прошло успешно (Amplitude)")

# ─────────────────────────────────────────────────────────────────────────────
# GA4 Measurement Protocol test
# ─────────────────────────────────────────────────────────────────────────────
print("\n══════════════════════════════")
print("GA4 Measurement Protocol test")
print("══════════════════════════════")

GA4_MEASUREMENT_ID = "G-9RS3KPD63T"
# Fill in after generating at: GA4 Admin → Data Streams → your stream
#   → Measurement Protocol API secrets → Create
GA4_API_SECRET = ""  # ← вставь сюда

GA4_EVENTS = {
    "Расш_расширение_установлено":            "ext_installed",
    "Расш_расширение_обновлено":              "ext_updated",
    "Расш_иконка_нажата":                     "ext_icon_clicked",
    "Расш_контекстное_меню_нажато":           "ext_context_menu_clicked",
    "Расш_аннотация_запрошена":               "ext_annotation_requested",
    "Расш_аннотация_получена":                "ext_annotation_received",
    "Расш_аннотация_ошибка":                  "ext_annotation_error",
    "Расш_аннотации_удалены":                 "ext_annotations_removed",
    "Расш_аннотация_видео_запрошена":         "ext_video_ann_requested",
    "Расш_аннотация_видео_получена":          "ext_video_ann_received",
    "Расш_аннотация_видео_удалена":           "ext_video_ann_removed",
    "Расш_конвертация_текста":                "ext_text_converted",
    "Расш_результат_скопирован":              "ext_result_copied",
    "Расш_текст_очищен":                      "ext_text_cleared",
    "Расш_настройка_формат_изменена":         "ext_setting_format",
    "Расш_настройка_цвет_изменена":           "ext_setting_color",
    "Расш_настройка_авто_аннотация_изменена": "ext_setting_auto",
    "Расш_пользователь_активирован":          "ext_user_activated",
    "Расш_рейтинг_оставлен":                  "ext_rating_submitted",
    "Расш_баннер_показан":                    "ext_banner_shown",
    "Расш_обновить_страницу":                 "ext_page_refresh_prompt",
}

if not GA4_API_SECRET:
    print("⚠️  GA4_API_SECRET не задан — пропускаем тест.")
    print("   Сгенерируй секрет: GA4 Admin → Data Streams → your stream")
    print("   → Measurement Protocol API secrets → Create")
    print("   Затем вставь в GA4_API_SECRET выше и в extension/lib/ga4.js")
else:
    GA4_CID = "test_" + uuid.uuid4().hex[:10]
    GA4_DEBUG = "https://www.google-analytics.com/debug/mp/collect"
    GA4_PROD  = "https://www.google-analytics.com/mp/collect"
    qs = f"?measurement_id={GA4_MEASUREMENT_ID}&api_secret={GA4_API_SECRET}"

    ga4_ok = 0
    print(f"Client ID: {GA4_CID}\n--- GA4 Events (debug endpoint) ---")
    for ru_name, en_name in GA4_EVENTS.items():
        payload = {
            "client_id": GA4_CID,
            "events": [{"name": en_name, "params": {"event_ru": ru_name, "engagement_time_msec": 1}}]
        }
        r = requests.post(GA4_DEBUG + qs, json=payload, timeout=10)
        try:
            body = r.json()
            errs = body.get("validationMessages", [])
            ok   = r.status_code == 200 and len(errs) == 0
        except Exception:
            ok = False
            errs = [{"description": r.text[:80]}]
        status = "✅" if ok else f"❌ {[e.get('description','') for e in errs]}"
        print(f"{status}  {ru_name} → {en_name}")
        if ok: ga4_ok += 1
        time.sleep(0.1)

    # Send one real event to production to confirm pipeline works end-to-end
    print("\n--- GA4 Production (1 event) ---")
    payload = {
        "client_id": GA4_CID,
        "events": [{"name": "ext_installed", "params": {
            "event_ru": "Расш_расширение_установлено",
            "version": "1.0.0", "lang": "ru", "engagement_time_msec": 1
        }}]
    }
    r = requests.post(GA4_PROD + qs, json=payload, timeout=10)
    prod_ok = r.status_code == 204
    print(f"{'✅' if prod_ok else f'❌ ({r.status_code}): {r.text[:80]}'}  ext_installed (production)")

    print(f"\n{ga4_ok}/{len(GA4_EVENTS)} GA4 событий прошло валидацию")
    print(f"{'✅' if prod_ok else '❌'} Production endpoint ответил {'204 No Content (успех)' if prod_ok else 'ошибкой'}")

print(f"\n{'='*40}")
print(f"Итого Amplitude: {ok_count}/{len(events)+1}")
if GA4_API_SECRET:
    print(f"Итого GA4:       {ga4_ok}/{len(GA4_EVENTS)} debug + {'✅' if prod_ok else '❌'} prod")
