const _GA4_MEASUREMENT_ID = 'G-9RS3KPD63T';
// Generate at: GA4 Admin → Data Streams → your stream → Measurement Protocol API secrets
// Safe to commit — only permits sending to YOUR property (not sensitive like a password)
const _GA4_API_SECRET = '';

const _GA4_MP_ENDPOINT = 'https://www.google-analytics.com/mp/collect';

// Russian Amplitude event names → valid GA4 names (ASCII, max 40 chars)
const _GA4_EVENT_MAP = {
  'Расш_расширение_установлено':              'ext_installed',
  'Расш_расширение_обновлено':                'ext_updated',
  'Расш_иконка_нажата':                       'ext_icon_clicked',
  'Расш_контекстное_меню_нажато':             'ext_context_menu_clicked',
  'Расш_аннотация_запрошена':                 'ext_annotation_requested',
  'Расш_аннотация_получена':                  'ext_annotation_received',
  'Расш_аннотация_ошибка':                    'ext_annotation_error',
  'Расш_аннотации_удалены':                   'ext_annotations_removed',
  'Расш_аннотация_видео_запрошена':           'ext_video_ann_requested',
  'Расш_аннотация_видео_получена':            'ext_video_ann_received',
  'Расш_аннотация_видео_удалена':             'ext_video_ann_removed',
  'Расш_конвертация_текста':                  'ext_text_converted',
  'Расш_результат_скопирован':                'ext_result_copied',
  'Расш_текст_очищен':                        'ext_text_cleared',
  'Расш_настройка_формат_изменена':           'ext_setting_format',
  'Расш_настройка_цвет_изменена':             'ext_setting_color',
  'Расш_настройка_авто_аннотация_изменена':   'ext_setting_auto',
  'Расш_пользователь_активирован':            'ext_user_activated',
  'Расш_рейтинг_оставлен':                    'ext_rating_submitted',
  'Расш_баннер_показан':                      'ext_banner_shown',
  'Расш_обновить_страницу':                   'ext_page_refresh_prompt',
};

// Russian property keys → valid GA4 parameter names (ASCII only, max 40 chars)
const _GA4_PARAM_MAP = {
  'версия':                 'version',
  'язык':                   'lang',
  'первый_раз':             'first_time',
  'формат_пиньиня':         'pinyin_format',
  'авто_аннотация':         'auto_annotate',
  'длина_текста':           'text_length',
  'есть_контент':           'has_content',
  'формат':                 'format',
  'время_мс':               'duration_ms',
  'кол_во_иероглифов':      'char_count',
  'домен':                  'domain',
  'источник':               'source',
  'тип':                    'error_type',
  'вид':                    'copy_type',
  'значение':               'value',
  'запросов':               'annotation_count',
  'дней_с_первого':         'days_since_first',
  'оценка':                 'rating',
  'заголовок':              'banner_title',
  'предыдущая_версия':      'prev_version',
  'новая_версия':           'new_version',
};

async function _ga4GetClientId() {
  const KEY = 'ga4_client_id';
  const stored = await chrome.storage.local.get(KEY);
  if (stored[KEY]) return stored[KEY];
  const id = Date.now() + '.' + Math.random().toString(36).slice(2, 8);
  await chrome.storage.local.set({ [KEY]: id });
  return id;
}

function _ga4MapProps(properties) {
  const out = {};
  for (const [k, v] of Object.entries(properties)) {
    const mapped = _GA4_PARAM_MAP[k]
      || k.replace(/[^a-z0-9_]/gi, '_').replace(/_+/g, '_').toLowerCase().slice(0, 40);
    out[mapped] = v;
  }
  return out;
}

async function ga4Track(eventNameRu, properties = {}) {
  if (!_GA4_API_SECRET) return;
  try {
    const clientId = await _ga4GetClientId();
    const eventName = _GA4_EVENT_MAP[eventNameRu]
      || eventNameRu.replace(/[^a-z0-9_]/gi, '_').replace(/_+/g, '_').toLowerCase().slice(0, 40);
    const params = {
      ..._ga4MapProps(properties),
      event_ru: eventNameRu,
      engagement_time_msec: 1,
    };
    fetch(
      _GA4_MP_ENDPOINT + '?measurement_id=' + _GA4_MEASUREMENT_ID + '&api_secret=' + _GA4_API_SECRET,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({ client_id: clientId, events: [{ name: eventName, params }] }),
      }
    ).catch(() => {});
  } catch (e) {
    console.debug('[ga4]', e);
  }
}

// Unified tracker — calls both Amplitude and GA4 simultaneously.
// Use track() everywhere instead of ampTrack() directly.
function track(eventNameRu, props = {}) {
  ampTrack(eventNameRu, props);
  ga4Track(eventNameRu, props);
}
