/** brands/pinyin-converter: the name kept aside, ready to switch back to (node scripts/build-release.mjs --brand=pinyin-converter). */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const brand = JSON.parse(read('brands/pinyin-converter/brand.json'));
const apply = text => brand.replace.reduce((t, [from, into]) => t.split(from).join(into), text);

describe('the Pinyin Converter brand', () => {
  test('has the 52 store listings of the new name, each complete and within the limits', () => {
    const dir = path.join(root, 'brands/pinyin-converter/_locales');
    const codes = fs.readdirSync(dir);
    expect(codes).toHaveLength(52);
    expect(codes.sort()).toEqual(fs.readdirSync(path.join(root, 'extension/_locales')).sort());
    for (const code of codes) {
      const m = JSON.parse(fs.readFileSync(path.join(dir, code, 'messages.json'), 'utf8'));
      for (const key of ['name', 'description', 'actionTitle', 'storeDesc']) expect(m[key] && m[key].message).toBeTruthy();
      expect([...m.name.message].length).toBeLessThanOrEqual(75);
      expect([...m.description.message].length).toBeLessThanOrEqual(132);
    }
    expect(JSON.parse(read('brands/pinyin-converter/_locales/en/messages.json')).name.message).toBe('Pinyin Converter');
  });
  test('the shop keeps the old name for now: extension/_locales still says Chinese to Pinyin', () => {
    expect(JSON.parse(read('extension/_locales/en/messages.json')).name.message).toBe('Chinese to Pinyin');
  });
  test('every file the brand changes exists and holds the old name', () => {
    for (const file of brand.files) expect(read('extension/' + file)).toContain('Chinese to Pinyin');
  });
  test('after the replacement no file of the extension still says Chinese to Pinyin, except the shop listings and the code that is not shown', () => {
    const left = [];
    const walk = dir => fs.readdirSync(path.join(root, 'extension', dir), { withFileTypes: true }).forEach(e => {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) { if (!/^(_locales|speech|translate|ocr|docs)$/.test(rel.split(path.sep)[0])) walk(rel); return; }
      if (!/\.(js|html|json|css)$/.test(e.name) || brand.files.includes(rel)) return;
      if (read('extension/' + rel).includes('Chinese to Pinyin')) left.push(rel);
    });
    walk('');
    expect(left).toEqual([]);
  });
  test('a text of the interface that names the product is still found in the language catalog after the replacement (key and words alike)', () => {
    const code = apply(read('extension/selection-icon.js')), catalog = apply(read('extension/i18n/catalog.js'));
    expect(code).toContain("'Open Pinyin Converter'");
    expect(catalog).toContain('"Open Pinyin Converter"');
    expect(catalog).not.toContain('Chinese to Pinyin');
    expect(apply(read('extension/mic-permission.html'))).toContain('Dictation in Pinyin Converter turns your voice');
    expect(catalog).toContain('Dictation in Pinyin Converter turns your voice');
  });
});
