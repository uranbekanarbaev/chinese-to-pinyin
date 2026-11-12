/** CTPFeatures (extension/lib/features.js): one `feature_used` per action, one `feature_first_use` per feature per install. */
let store;
beforeAll(() => { require('../extension/lib/features.js'); });
beforeEach(() => {
  store = {};
  global.chrome.storage.local = { get: jest.fn(async () => ({ ...store })), set: jest.fn(async o => { Object.assign(store, o); }) };
});
const flush = () => new Promise(r => setTimeout(r, 0));

describe('which feature an event stands for', () => {
  test.each([
    ['ocr_tool_started', {}, 'ocr'], ['tts_requested', {}, 'listen'], ['reader_listen', {}, 'listen'], ['copy_clicked', { type: 'pinyin' }, 'copy'],
    ['annotation_received', { count: 3 }, 'annotate_page'], ['annotation_empty', {}, 'annotate_page'], ['export_requested', {}, 'export'], ['reader_export', {}, 'export'],
    ['document_started', {}, 'open_file'], ['reader_pages_read', {}, 'pdf_pages'], ['dictation_started', {}, 'dictation'],
    ['input_mode_changed', { mode: 'pinyin_to_chinese' }, 'pinyin_to_hanzi'], ['input_mode_changed', { mode: 'english_to_chinese' }, 'english_to_hanzi'],
    ['video_subtitles_toggled', { on: true }, 'annotate_video'],
  ])('%s %j → %s', (name, props, feature) => expect(CTPFeatures.of(name, props)).toBe(feature));
  test.each([
    ['video_subtitles_toggled', { on: false }], ['input_mode_changed', { mode: 'chinese_to_pinyin' }], ['translation_result', {}], ['translation_result', { input_mode: 'pinyin_to_chinese' }],
    ['popup_opened', {}], ['annotation_failed', {}], ['something_new', {}],
  ])('%s %j is not a feature', (name, props) => expect(CTPFeatures.of(name, props)).toBeNull());
});

describe('record', () => {
  test('sends feature_used every time and feature_first_use only the first time, with days since install', async () => {
    store.installedAt = Date.now() - 3 * 86400000 - 1000;
    const sent = [], send = (n, p) => sent.push([n, p]);
    CTPFeatures.record('ocr_tool_started', { domain: 'example.com' }, send); await flush(); await flush();
    CTPFeatures.record('ocr_tool_started', {}, send); await flush(); await flush();
    expect(sent.filter(([n]) => n === 'feature_used')).toEqual([['feature_used', { feature: 'ocr' }], ['feature_used', { feature: 'ocr' }]]);
    expect(sent.filter(([n]) => n === 'feature_first_use')).toEqual([['feature_first_use', { feature: 'ocr', features_tried: 1, days_since_install: 3 }]]);
  });
  test('two actions at once on a new feature still give one first use', async () => {
    const sent = [], send = (n, p) => sent.push([n, p]);
    CTPFeatures.record('copy_clicked', {}, send); CTPFeatures.record('copy_clicked', {}, send);
    await flush(); await flush(); await flush();
    expect(sent.filter(([n]) => n === 'feature_first_use')).toHaveLength(1);
  });
  test('an install of unknown age still reports the first use, without the days', async () => {
    const sent = [];
    CTPFeatures.record('export_requested', {}, (n, p) => sent.push([n, p])); await flush(); await flush();
    expect(sent.find(([n]) => n === 'feature_first_use')[1]).toEqual({ feature: 'export', features_tried: 1 });
  });
  test('events that are no feature send nothing', async () => {
    const sent = [];
    expect(CTPFeatures.record('popup_opened', {}, (n, p) => sent.push([n, p]))).toBeNull();
    expect(sent).toEqual([]);
  });
  test('the features tried so far are counted', async () => {
    const sent = [], send = (n, p) => sent.push([n, p]);
    for (const e of ['ocr_tool_started', 'copy_clicked', 'tts_requested']) { CTPFeatures.record(e, {}, send); await flush(); await flush(); await flush(); }
    expect(sent.filter(([n]) => n === 'feature_first_use').map(([, p]) => p.features_tried)).toEqual([1, 2, 3]);
  });
});
