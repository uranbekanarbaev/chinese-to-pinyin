# Pinyin Converter (the brand kept aside)

On 2026-11-12 the store name went back to **Chinese to Pinyin** (the old listing is only 5 months old and still being indexed; decide
on the new name after about one more month). Everything for **Pinyin Converter** is kept here, ready to switch back.

- `_locales/` — the 52 store listings with the new name (name, short description, store description, action title)
- `brand.json` — what else changes in the extension: the product name inside a few pages and in the language catalog

## Build it

```
node scripts/build-release.mjs --brand=pinyin-converter
```

writes `zips/pinyin-converter/`:

- `PinyinConverter_TEST_<version>/` and `.zip` — to load unpacked and try (shows “<version> TEST”)
- `PinyinConverter_FINAL_chrome_<version>.zip` — Chrome Web Store
- `PinyinConverter_FINAL_edge_<version>.zip` — Microsoft Edge Add-ons

The plain `node scripts/build-release.mjs` builds the current name (`zips/ChineseToPinyin_*`).

The welcome page of the site (`deploy/static/welcome/`, address `/welcome/`) is not part of the extension package and says **Chinese to Pinyin**
in its title bar and in the texts (`scripts/i18n/welcome/*.json`, the logo bar of `index.html`): change the name there too when the brand changes.

## Switch for good

Copy `_locales/` over `extension/_locales/`, apply the replacement of `brand.json` to the files it lists, run
`node scripts/build-i18n.mjs` and `node scripts/sync-browser-copies.mjs`. (The texts also live in `READ_PINYIN/cws_i18n/<locale>/listing.txt`.)
