const fs = require('fs');
const path = require('path');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  document.body.innerHTML = '<main><div id="source"></div></main>';
  global.chrome = { runtime: { getURL: file => 'chrome-extension://test/' + file } };
});

test('production Pinyin links appear after conversion and hand off clean Chinese', async () => {
  jest.isolateModules(() => require('../extension/product-links.js'));
  const source = document.getElementById('source');
  expect(document.querySelector('.product-links').hidden).toBe(true);
  source.innerHTML = '<ruby>你<rt>nǐ</rt></ruby><ruby>好<rt>hǎo</rt></ruby>';
  await tick();
  const nav = document.querySelector('.product-links');
  expect(nav.hidden).toBe(false);
  const params = new URLSearchParams(new URL(nav.querySelector('.tts').href).hash.slice(1));
  expect(params.get('text')).toBe('你好');
  expect(params.get('intent')).toBe('slow-listening');
  expect(new URL(nav.querySelector('.stroke').href).pathname).toBe('/%E4%BD%A0');
  source.textContent = '';
  await tick();
  expect(nav.hidden).toBe(true);
});

test('all browser variants package the production links and required icons', () => {
  for (const browser of ['extension','extension-edge','extension-firefox']) {
    const html=fs.readFileSync(path.join(__dirname,'..',browser,'popup-v2.html'),'utf8');
    expect(html.indexOf('src="product-links.js"')).toBeLessThan(html.indexOf('src="popup-v2.js"'));
    for(const kind of ['tts','stroke'])expect(fs.existsSync(path.join(__dirname,'..',browser,'icons/products',kind+'.png'))).toBe(true);
  }
});
