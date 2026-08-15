# Chinese to Pinyin

Chrome extension (Manifest V3), live on the
[Chrome Web Store](https://chromewebstore.google.com/detail/ljjmbedihaoacgeedgbkmakoibkekimn)
with real installs. Annotates Chinese text on any web page with pinyin,
live, including video subtitles on YouTube, Netflix, Bilibili, Prime, and
Udemy, plus a bidirectional Chinese-pinyin converter in the toolbar popup.

## What it does

Page annotation walks the DOM, wraps every Han character in
`<ruby>汉<rt>hàn</rt></ruby>`, keeps annotating as content changes via
`MutationObserver` (SPA-safe), and un-annotates cleanly back to the
original text nodes.

Video subtitle annotation points the same pipeline at platform-specific
subtitle containers: YouTube's two caption DOM variants, Netflix,
Bilibili, generic VideoJS players, Amazon Prime, Udemy. YouTube needed a
`characterData` mutation handler on top, since its player mutates caption
text in place instead of replacing nodes.

The popup converter runs both directions: paste Chinese, get pinyin;
paste pinyin, get the most likely Chinese characters back, with
alternates. Input mode is auto-detected. The pinyin-to-Chinese direction
runs on a reverse index built once over the full CJK Unified Ideographs
block, around 20,000 characters, a from-scratch "spell it, then find the
character" search rather than a fixed dictionary lookup.

Beyond that: 3 tone formats (mark, number, none), per-page and video
toggle state, color customization, and Amplitude plus GA4 event tracking.

## Why this is worth reading past the manifest

The annotation and conversion logic, the part that actually has bugs to
have, is pulled out of the DOM-wiring code into two plain, dependency-light
modules, so it's unit-testable without spinning up a browser.

[`extension/lib/text-segments.js`](extension/lib/text-segments.js) splits
text into Chinese and non-Chinese runs. This is what `content.js`'s DOM
annotation walks over.

[`extension/lib/pinyin-convert.js`](extension/lib/pinyin-convert.js)
handles mode detection, syllable normalization (`xiě`, `XIE3`, and `xie`
all resolve to the same index key), and the reverse-index builder behind
the popup's pinyin-to-Chinese direction.

Both load as plain `<script>` globals in the extension, the same pattern
the codebase already uses for the `pinyin-pro` and `PinyinPro` globals,
and as CommonJS modules under Jest. The same code runs in both places;
there's no separate reimplementation for testing.

## Testing

```bash
npm install
npm test              # 29 tests
npm run test:coverage
```

Tests run against the real [`pinyin-pro`](https://www.npmjs.com/package/pinyin-pro)
package (already a project dependency) rather than mocking it, including
building the full ~20k-character reverse index and checking real lookups
resolve (`normalizeSyllable('hǎo3')` → index hit → `好`). CI runs the suite
on every push, see [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

## Loading it locally

```
chrome://extensions → Developer mode → Load unpacked → select extension/
```

## Stack

Manifest V3 · vanilla JS (no framework, since a content script has to
inject fast) · [pinyin-pro](https://www.npmjs.com/package/pinyin-pro) ·
Jest · Amplitude + GA4 · GitHub Actions
