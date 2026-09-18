# Chinese to Pinyin — HTML mockups

Open these files directly in a browser:

- `popup.html` — the single primary interface for pasted or selected Chinese text.
- `page-artifact.html` — a draggable on-page panel with selection action and context-menu preview.
- `web-library.html` — Chinese to Pinyin, My dictionary, Exercises, and site-only settings for desktop.
- `web-mobile.html` — the responsive mobile website direction.
- `reading-panel.html` redirects to `popup.html`; the persistent reading-panel direction has been retired.

The on-page panel opens at the upper right, can be dragged and closed, and accepts selected Chinese via the small 拼 selection icon or the demo context menu. The selection icon can be turned off under popup Settings → Icon on text selection. My dictionary carries the current text to the website converter. Pinyin and English can be shown or hidden independently; both start visible. The vocabulary limit shown in the mockup is 500 Chinese characters per user.

These mockups show the intended flow. Authentication, server-side storage limits, actual browser context-menu integration, and voice-answer grading still need implementation.
