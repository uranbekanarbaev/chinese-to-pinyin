/* On-device text recognition for the popup: PaddleOCR PP-OCRv4 (text detection + CRNN recognition, Apache-2.0) run with
   ONNX Runtime Web (WebAssembly) in this worker. The same models and the same steps as the Android app
   (android-app/.../PaddleOcr.kt), ~21 MB downloaded once (lib/model-store.js), nothing is uploaded.

   Messages:  {type:'run', id, bitmap}  →  {type:'result', id, lines:[{text, x, y, w, h, conf}], ms}  |  {type:'error', id, message}
   `bitmap` is an ImageBitmap (transferred). The engine starts on the first run. */
importScripts('vendor/ort.wasm.min.js', '../lib/model-store.js');
// the models are data that ocr-client.js has downloaded and kept before the first run (lib/model-store.js)
const store = self.CTPModelsCreate({ catalogUrl: new URL('../models/catalog.json', self.location.href).href, noPublish: true });

const DET_LIMIT = 960, BIN_THRESH = 0.3, BOX_THRESH = 0.6, UNCLIP = 1.5, REC_H = 48;
const base = new URL('.', self.location.href).href;
ort.env.wasm.wasmPaths = base + 'vendor/';
ort.env.wasm.numThreads = 1;                 // threads need cross-origin isolation, which an extension page does not have
ort.env.wasm.proxy = false;

let session = null, keys = null;
async function load() {
  if (session) return session;
  const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  const [detBytes, recBytes, keyBytes] = await Promise.all([store.bytes('ocr', 'det.onnx').then(b => new Uint8Array(b)), store.bytes('ocr', 'rec.onnx').then(b => new Uint8Array(b)), store.bytes('ocr', 'keys.txt')]);
  const keyText = new TextDecoder().decode(keyBytes);
  const det = await ort.InferenceSession.create(detBytes, options);
  const rec = await ort.InferenceSession.create(recBytes, options);
  const lines = keyText.split('\n').map(line => line.replace(/\r$/, ''));
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  keys = [''].concat(lines, [' ']);          // CTC classes: 0 = blank, 1..N = the dictionary, N+1 = space
  session = { det, rec };
  return session;
}

function pixels(bitmap, width, height) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff'; context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
}
function cropPixels(bitmap, x0, y0, w, h, width, height) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff'; context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, x0, y0, w, h, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
}

async function detect(bitmap) {
  const w = bitmap.width, h = bitmap.height;
  const ratio = Math.max(w, h) > DET_LIMIT ? DET_LIMIT / Math.max(w, h) : 1;
  const nh = Math.max(32, Math.round(h * ratio / 32) * 32), nw = Math.max(32, Math.round(w * ratio / 32) * 32);
  const data = pixels(bitmap, nw, nh), plane = nw * nh, input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    // BGR order with ImageNet statistics, as PaddleOCR's detection preprocessing
    input[i] = (data[i * 4 + 2] / 255 - 0.485) / 0.229;
    input[plane + i] = (data[i * 4 + 1] / 255 - 0.456) / 0.224;
    input[2 * plane + i] = (data[i * 4] / 255 - 0.406) / 0.225;
  }
  const result = await session.det.run({ x: new ort.Tensor('float32', input, [1, 3, nh, nw]) });
  const prob = result[Object.keys(result)[0]].data;
  return components(prob, nw, nh, w, h);
}

// Connected regions of the probability map → padded boxes in the coordinates of the original image.
function components(p, nw, nh, w, h) {
  const seen = new Uint8Array(nw * nh), stack = new Int32Array(nw * nh), boxes = [];
  for (let sy = 0; sy < nh; sy++) for (let sx = 0; sx < nw; sx++) {
    const start = sy * nw + sx;
    if (seen[start] || p[start] <= BIN_THRESH) continue;
    let sp = 0, minX = sx, maxX = sx, minY = sy, maxY = sy, sum = 0, n = 0;
    stack[sp++] = start; seen[start] = 1;
    while (sp > 0) {
      const cur = stack[--sp], cy = (cur / nw) | 0, cx = cur - cy * nw;
      sum += p[cur]; n++;
      if (cx < minX) minX = cx; if (cx > maxX) maxX = cx; if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
      if (cx > 0 && !seen[cur - 1] && p[cur - 1] > BIN_THRESH) { seen[cur - 1] = 1; stack[sp++] = cur - 1; }
      if (cx < nw - 1 && !seen[cur + 1] && p[cur + 1] > BIN_THRESH) { seen[cur + 1] = 1; stack[sp++] = cur + 1; }
      if (cy > 0 && !seen[cur - nw] && p[cur - nw] > BIN_THRESH) { seen[cur - nw] = 1; stack[sp++] = cur - nw; }
      if (cy < nh - 1 && !seen[cur + nw] && p[cur + nw] > BIN_THRESH) { seen[cur + nw] = 1; stack[sp++] = cur + nw; }
    }
    if (sum / n < BOX_THRESH) continue;
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (Math.min(bw, bh) < 3) continue;
    const d = bw * bh * UNCLIP / (2 * (bw + bh));          // DB "unclip": grow the shrunken text kernel back to full size
    const x0 = Math.max(0, minX - d), y0 = Math.max(0, minY - d), x1 = Math.min(nw, maxX + 1 + d), y1 = Math.min(nh, maxY + 1 + d);
    const sx2 = w / nw, sy2 = h / nh;
    const box = { x0: Math.floor(x0 * sx2), y0: Math.floor(y0 * sy2), x1: Math.min(w, Math.floor(x1 * sx2)), y1: Math.min(h, Math.floor(y1 * sy2)) };
    if (box.x1 - box.x0 >= 4 && box.y1 - box.y0 >= 8) boxes.push(box);
  }
  return boxes;
}

async function recognize(bitmap, box) {
  const cw = box.x1 - box.x0, ch = box.y1 - box.y0;
  const nw = Math.min(3200, Math.max(16, Math.ceil(REC_H * cw / ch)));
  const data = cropPixels(bitmap, box.x0, box.y0, cw, ch, nw, REC_H), plane = nw * REC_H, input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = (data[i * 4 + 2] / 255 - 0.5) / 0.5;
    input[plane + i] = (data[i * 4 + 1] / 255 - 0.5) / 0.5;
    input[2 * plane + i] = (data[i * 4] / 255 - 0.5) / 0.5;
  }
  const result = await session.rec.run({ x: new ort.Tensor('float32', input, [1, 3, REC_H, nw]) });
  const out = result[Object.keys(result)[0]], steps = out.dims[1], classes = out.dims[2], flat = out.data;
  let text = '', last = 0, confidence = 0, n = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0, value = flat[t * classes];
    for (let k = 1; k < classes; k++) if (flat[t * classes + k] > value) { value = flat[t * classes + k]; best = k; }
    if (best !== 0 && best !== last) { if (best < keys.length) text += keys[best]; confidence += value; n++; }
    last = best;
  }
  return { text, conf: n ? confidence / n : 0 };
}

// Lines in reading order: top to bottom, left to right inside a row.
function readingOrder(lines) {
  const sorted = lines.slice().sort((a, b) => a.y - b.y);
  const rows = [];
  for (const line of sorted) {
    const row = rows.find(r => Math.abs((r.y + r.h / 2) - (line.y + line.h / 2)) < Math.min(r.h, line.h) * 0.5);
    if (row) { row.items.push(line); row.y = Math.min(row.y, line.y); row.h = Math.max(row.h, line.h); } else rows.push({ y: line.y, h: line.h, items: [line] });
  }
  return rows.sort((a, b) => a.y - b.y).flatMap(r => r.items.sort((a, b) => a.x - b.x));
}

const HANZI = /[㐀-鿿豈-﫿]/g;
async function readOnce(bitmap) {
  const boxes = await detect(bitmap), lines = [];
  for (const box of boxes) {
    const { text, conf } = await recognize(bitmap, box);
    if (text.trim()) lines.push({ text: text.trim(), x: box.x0, y: box.y0, w: box.x1 - box.x0, h: box.y1 - box.y0, conf });
  }
  return lines;
}
// How much sure reading a result holds: confidence of every line weighted by its Chinese characters.
const quality = lines => { let sure = 0, total = 0; for (const line of lines) { const n = (line.text.match(HANZI) || []).length || 0.5; sure += line.conf * n; total += n; } return { sure, mean: total ? sure / total : 0 }; };
function rotated(bitmap, degrees) {
  const r = degrees * Math.PI / 180, w = bitmap.width, h = bitmap.height;
  const nw = Math.ceil(Math.abs(w * Math.cos(r)) + Math.abs(h * Math.sin(r))), nh = Math.ceil(Math.abs(w * Math.sin(r)) + Math.abs(h * Math.cos(r)));
  const canvas = new OffscreenCanvas(nw, nh), context = canvas.getContext('2d');
  context.fillStyle = '#fff'; context.fillRect(0, 0, nw, nh);
  context.translate(nw / 2, nh / 2); context.rotate(r); context.drawImage(bitmap, -w / 2, -h / 2);
  return createImageBitmap(canvas);
}

self.onmessage = async event => {
  const m = event.data;
  if (m.type !== 'run') return;
  try {
    const started = performance.now();
    await load();
    let lines = await readOnce(m.bitmap), best = quality(lines);
    // A photographed or tilted page reads badly straight: try a few small turns and keep the best reading.
    if (best.mean < 0.93) {
      for (const degrees of [-6, 6, -12, 12]) {
        const turned = await rotated(m.bitmap, degrees), candidate = await readOnce(turned);
        turned.close && turned.close();
        const q = quality(candidate);
        if (q.sure > best.sure * 1.05) { lines = candidate; best = q; }
        if (best.mean >= 0.93) break;
      }
    }
    m.bitmap.close && m.bitmap.close();
    self.postMessage({ type: 'result', id: m.id, lines: readingOrder(lines), ms: Math.round(performance.now() - started) });
  } catch (error) {
    self.postMessage({ type: 'error', id: m.id, message: String((error && error.message) || error) });
  }
};
