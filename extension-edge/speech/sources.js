/* Where the voice and dictation models are downloaded from, in the order they are tried. All of them hold the same files in the
   same layout (<base>/manifest.json and <base>/<package>/<version>/<chunk>.bin); every 16 MB piece is checked against the sha256
   of the manifest, so a mirror only has to be reachable, not trusted. The source that worked last is tried first the next time.

   Mirrors let the download survive a blocked or slow route: a region where one host is blocked (China, Russia) usually reaches
   another. The mirror folder is prepared by scripts/prepare-model-mirror.mjs. */
export const SOURCES = [
  { id: 'cloudflare', label: 'Cloudflare', base: 'https://speech.hsk-tutor.com/models' },
  { id: 'github', label: 'GitHub', base: 'https://raw.githubusercontent.com/uranbekanarbaev/hsk-speech-models/main/models' },
  { id: 'jsdelivr', label: 'jsDelivr', base: 'https://cdn.jsdelivr.net/gh/uranbekanarbaev/hsk-speech-models@main/models' },
];
