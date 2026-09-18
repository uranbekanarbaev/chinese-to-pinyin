# Amplitude event plan — Chinese to Pinyin 2.0.0

## Acquisition and activation

| Event | Important properties |
|---|---|
| `Расш_расширение_установлено` | version, UI language |
| `website_opened` | source, initial tab |
| `website_opened_from_extension` | button, source surface, text length |
| `popup_opened` | domain, version |
| `annotation_received` | domain, annotated character count, format |
| `annotation_failed` | domain, reason |

## Core behavior

| Event | Important properties |
|---|---|
| `text_input_changed` | length, surface |
| `pinyin_format_changed` | format, surface |
| `translation_requested` | text length |
| `translation_result` | method: browser_model/dictionary/unavailable |
| `translation_model_requested` | availability |
| `translation_download_progress` | progress |
| `translation_model_ready` | — |
| `translation_failed` | error_type |
| `copy_clicked` | type: pinyin/both |
| `tts_requested` / `tts_played` | provider, source, length |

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
| `auto_annotation_site_toggled` | domain, on |
| `video_subtitles_toggled` | domain, on |

Do not send page text, saved vocabulary, URLs with query strings, translation contents, microphone transcripts, or raw user identifiers as event properties.
