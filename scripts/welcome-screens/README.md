# The pictures of the welcome page (how to use, steps 1–6)

`capture.js` opens the **real extension** in Chrome for Testing (in every language of the extension, one after another) and takes its screens: the side panel empty / with text /
after "Annotate page" / in Pinyin → 汉字 / with the settings, a demo page with and without pinyin on it, and the reader page reading a picture
with Chinese text. `compose.js` puts them in the window of a browser (tabs, address bar, the pinned icon, the side panel) with a red ring
and a cursor where to click, and writes `deploy/static/welcome/img/step-1.jpg … step-6.jpg` (English) and `deploy/static/welcome/img/<code>/step-1.jpg … step-6.jpg`
(the other 27 languages: only the interface of the extension is translated; Chinese, the demo page and the window of the browser stay as they are).
The page picks the pictures of its current language and falls back to the English ones.

```
npm i --no-save playwright-core@1.54
node scripts/welcome-screens/capture.js [code …]    # all languages (~8 min) or only the ones named
node scripts/welcome-screens/compose.js [code …]
```

Run it again after the interface of the extension changes. The demo page and the menu board are drawn in
`capture.js` (`DEMO`, `MENU`), the window of the browser in `compose.js`.
