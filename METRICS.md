# Amplitude event plan — Chinese to Pinyin 2.0.0

## Acquisition and activation

| Event | Important properties |
|---|---|
| `Расш_расширение_установлено` | version, UI language |
| `website_opened` | source, initial tab |
| `website_opened_from_extension` | button, source surface, text length |
| `popup_opened` | version, surface. Sent as soon as the lightweight popup shell starts. |
| `popup_ready` | domain, startup_ms, page_connected, signed_in |
| `popup_startup_failed` | reason, startup_ms |
| `popup_page_unavailable` | reason: restricted_page / store_page / policy_blocked / error_page / unknown; page_kind: newtab / browser_internal / pdf / file / extension / store / web / other (never the URL); domain only for web pages. Up to 2.2.0: restricted_page / content_script_unavailable |
| `content_script_recovery_failed` | reason (browser message, 80 chars), kind (same classes as above, plus navigating), retried |
| `popup_reload_clicked`, `popup_recovered_after_reload` | the big "Reload the page" button, and the page that annotated itself after it (domain, after_ms) |
| `popup_demo_opened`, `popup_file_settings_opened` | from: restricted / store; the button that opens the extension settings for file access |
| `annotation_received` | domain, count, format, source: manual/auto. Sent only when count > 0. |
| `annotation_empty` | domain, count=0, format, source: manual/auto |
| `annotation_failed` | domain, reason, source |
| `annotation_came_back` | domain (the pinyin was put back right after "Remove annotation" / auto-annotate off — another copy of the extension is annotating the page) |

## Which features are used (2026-11-12)

Every deliberate use of a feature sends one `feature_used {feature}`, and the first time on an install one `feature_first_use {feature, features_tried, days_since_install}`. Both also carry `surface` (popup / reader) and, in the popup, `ui` (side_panel / popup). Only names and counts: nothing typed, read or opened. The mapping lives in `extension/lib/features.js`.

| `feature` | Comes from |
|---|---|
| `type_chinese` | typing or pasting Chinese (`text_input_changed`) |
| `pinyin_to_hanzi`, `pinyin_candidates` | the Pinyin → 汉字 mode opened / a candidate picked |
| `english_to_hanzi`, `english_lookup` | the English → 汉字 mode opened / a word picked |
| `copy`, `listen`, `dictation`, `export` | the buttons (popup and reader) |
| `annotate_page`, `annotate_video`, `ocr`, `selection_icon` | what is done on a web page |
| `open_file`, `pdf_pages` | a file opened / pages chosen in a PDF |
| `pinyin_style`, `tone_colors`, `voice_choice` | settings changed |

Translation is not a feature here: the English line appears by itself under the text. Funnels to build in Amplitude: install → `popup_ready` → `feature_first_use` (any) → second day `feature_used`; and per feature: `feature_first_use` by `days_since_install`, repeat use per user.
Welcome page: `welcome_button_clicked {opened}` → `welcome_demo_shown {ms}` (extension side; the page has its own events).
The events of vocabulary, exercises, the daily voice allowance and server export in the table below belong to older versions: 2.0.0 does not send them.

## Core behavior

| Event | Important properties |
|---|---|
| `text_input_changed` | length, surface. Debounced by 900 ms, not emitted per keystroke. |
| `pinyin_format_changed` | format, surface |
| `translation_requested` | length, sentence_count |
| `translation_result` | length, sentence_count, success_count, methods, duration_ms |
| `translation_download_progress` | progress in 10% steps |
| `translation_failed` | reason, length, sentence_count |
| `copy_clicked` | type: pinyin/zh_pinyin/zh_pinyin_en |
| `field_toggled` | field: hanzi/pinyin/translation, on |
| `input_mode_changed` | mode: chinese_to_pinyin/pinyin_to_chinese |
| `pinyin_input_changed` | length, debounced by 900 ms |
| `pinyin_input_candidate_picked` | — |
| `pinyin_input_word_split` | — |
| `tts_requested` / `tts_played` | provider, source, length; played also: portions read, stopped |
| `tts_limit_reached` | — (the daily voice allowance of 3,000 characters is used up) |
| `backend_tts_limit_reached` | used, limit (server side) |

## Retention loops

| Event | Important properties |
|---|---|
| `vocabulary_saved` | source, used, text length, has_translation |
| `vocabulary_save_failed` | source, reason |
| `exercise_presented` | mode, starter |
| `exercise_answered` | mode, correct |
| `exercise_microphone_started` | — |
| `export_requested` | format: anki/pdf |
| `backend_export_completed` | format, item_count |

## Reliability

| Event | Important properties |
|---|---|
| `content_script_recovered` | domain |
| `content_script_recovery_failed` | domain, reason |
| `selection_icon_shown` | selected length |
| `selection_icon_changed` | on |
| `auto_annotation_toggled` | domain, on, page_connected |
| `video_subtitles_toggled` | domain, on, page_connected, applied |
| `text_size_changed` | target, value, domain where applicable |

Every popup event also receives `version` and `surface=popup`. Do not send page text, saved vocabulary, URLs with query strings, translation contents, microphone transcripts, or raw user identifiers as event properties. Domains are host names only.


## Human-signal analytics gate (2026-10-21)

Analytics only; rendering, metadata, canonical, JSON-LD, robots, sitemap and navigation are unchanged.

- `human_signal`: boolean, false until the first trusted interaction or 15 seconds accumulated visible time. A short visit without interaction remains counted by page view and exit; it is not classified as a bot.
- `human_signal_type`: `pointer`, `key`, `touch`, `scroll`, `move`, `visible_15s`, or `none`. First signal wins. Explicit semantic action events also trigger the gate, using `pointer` when no native type was observed.
- `human_signal_detected`: once per page, before the buffered events; includes `human_signal_type` and `ms_since_load`.
- `HUMAN_GATE_MODE`: `soft` by default; `off` restores immediate delivery; `strict` defers page view until a signal. Configure `window.HUMAN_GATE_MODE` before analytics bootstrap, or change the exported default constant in `humanSignal.ts`. No environment or server change is needed.
- Passive events stay in page memory until a signal; then they flush in original order with original timestamps. On exit without a signal they are discarded. Buffer has no eviction limit, by the accepted requirement to retain later-interacting humans' events.
- Trusted inputs: pointerdown, keydown, touchstart, wheel, scroll after load, or 3 distinct mouse moves at least 80 ms apart. Hidden time never contributes to the 15 seconds. Synthetic DOM events do not count.
- Explicit action events (including submit, playback, login, exercises and feedback) trigger immediate flush; passive content-script extension events are not human signals.
- `build_type`: extension event property `development`, `store`, or `unknown`. Cached `management.getSelf()` needs no new permission. When unavailable, use `update_url` presence; after a 300 ms timeout send `unknown`. A missing update_url is only a fallback and is not definitive proof of store origin. `app_version`, keys and identities are unchanged.
- Hosted welcome/uninstall pages bypass the human gate. Their build marker is `unknown` unless existing trusted integration provides it; a regular website cannot call extension management APIs, and after uninstall the extension cannot answer. No inference from unsigned IDs or URLs.
- Localhost, 127.0.0.1 and *.local are internal traffic. Existing internal/automation classification is preserved.

Dashboard recipe: **real people = human_signal = true OR any explicit action event; exclude build_type = development**.

Chrome reference: https://developer.chrome.com/docs/extensions/reference/api/management#method-getSelf
Firefox reference: https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/management/getSelf

Implementations are self-contained copies; the canonical source, unit tests and release evidence for this change are in `chinese-to-pinyin/analytics/human-signal/` and `chinese-to-pinyin/reports/human-signal-2026-10-21/`. No runtime import crosses repository boundaries.

### Pinyin backend time preservation (authorized locally)

The Pinyin backend forwards valid browser `occurred_at` as Amplitude `time`, with a seven-day past / one-minute future validation window; invalid or absent values use current server time. Existing backend-originated events are unchanged. Timestamp parsing uses absolute UTC instants, independent of server timezone. This change is prepared locally only, with no deployment.

## 2.3.0 (2026-11-30)
- Every popup event carries the real `version` (it said 2.1.0 in every release before; use `app_version` for older data).
- `selection_icon_shown` is sent once per tab and site in a browser session; automatic `annotation_empty` once per site a day (the button's ones always). Before 2.3.0 these two were most of the event quota.
