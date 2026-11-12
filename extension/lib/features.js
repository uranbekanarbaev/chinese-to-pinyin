/* CTPFeatures — which feature an analytics event stands for, so that one event, `feature_used`, says what people use, and
   `feature_first_use` (once per feature per install) says what they try, in which order and how many days after installing.
   Only names and counts are sent: nothing typed, read or opened. */
(() => {
  const FEATURES = {
    text_input_changed: 'type_chinese',
    // translation_result is not here: the English line appears by itself under what is typed, which is not a choice
    copy_clicked: 'copy',
    tts_requested: 'listen',
    dictation_started: 'dictation',
    annotation_received: 'annotate_page',
    annotation_empty: 'annotate_page',
    video_subtitles_toggled: p => (p.on ? 'annotate_video' : null),
    ocr_tool_started: 'ocr',
    input_mode_changed: p => (p.mode === 'pinyin_to_chinese' ? 'pinyin_to_hanzi' : p.mode === 'english_to_chinese' ? 'english_to_hanzi' : null),
    pinyin_input_candidate_picked: 'pinyin_candidates',
    english_word_picked: 'english_lookup',
    export_requested: 'export',
    reader_export: 'export',
    document_started: 'open_file',
    reader_pages_read: 'pdf_pages',
    reader_listen: 'listen',
    reader_copy: 'copy',
    selection_popup_requested: 'selection_icon',
    pinyin_format_changed: 'pinyin_style',
    tone_colors_changed: 'tone_colors',
    listen_voice_changed: 'voice_choice',
    mode_suggestion_accepted: 'mode_suggestion',
  };
  const of = (name, props) => { const f = FEATURES[name]; const v = typeof f === 'function' ? f(props || {}) : f; return v || null; };
  const inflight = new Set();
  async function firstUse(feature, send) {
    if (inflight.has(feature)) return false;
    inflight.add(feature);
    try {
      const got = await chrome.storage.local.get(['featuresSeen', 'installedAt']);
      const seen = got.featuresSeen || {};
      if (seen[feature]) return false;
      seen[feature] = Date.now();
      await chrome.storage.local.set({ featuresSeen: seen });
      const props = { feature, features_tried: Object.keys(seen).length };
      if (got.installedAt) props.days_since_install = Math.floor((Date.now() - got.installedAt) / 86400000);
      send('feature_first_use', props);
      return true;
    } catch (_) { return false; } finally { inflight.delete(feature); }
  }
  function record(name, props, send) {
    const feature = of(name, props);
    if (!feature) return null;
    send('feature_used', { feature });
    firstUse(feature, send);
    return feature;
  }
  self.CTPFeatures = { of, firstUse, record, FEATURES };
})();
