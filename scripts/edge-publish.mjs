#!/usr/bin/env node
/* Uploads a package to Microsoft Edge Add-ons and (optionally) submits it, with the Publish API v1.1.
 *
 *   EDGE_CLIENT_ID=... EDGE_API_KEY=... EDGE_PRODUCT_ID=... node scripts/edge-publish.mjs <package.zip> [--publish]
 *
 * Without --publish it only replaces the draft package (nothing goes to review). The keys are read from the environment and are never printed or written.
 * The API changes the package only: the store description texts of the listing are edited in Partner Center.
 */
import { readFileSync } from 'node:fs';
const [,, zipPath, ...flags] = process.argv;
const { EDGE_CLIENT_ID: cid, EDGE_API_KEY: key, EDGE_PRODUCT_ID: pid } = process.env;
if (!zipPath || !cid || !key || !pid) { console.error('Need <package.zip> and EDGE_CLIENT_ID, EDGE_API_KEY, EDGE_PRODUCT_ID'); process.exit(2); }
const base = `https://api.addons.microsoftedge.microsoft.com/v1/products/${pid}`;
const headers = { Authorization: `ApiKey ${key}`, 'X-ClientID': cid };
const op = async (url, label) => {
  for (let i = 0; i < 40; i++) {
    const r = await fetch(url, { headers }); const j = await r.json().catch(() => ({}));
    if (j.status && j.status !== 'InProgress') { console.log(`${label}: ${j.status}`, j.message || '', JSON.stringify(j.errors || '')); return j; }
    await new Promise(res => setTimeout(res, 3000));
  }
  console.log(`${label}: still in progress`); return null;
};
const up = await fetch(`${base}/submissions/draft/package`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/zip' }, body: readFileSync(zipPath) });
console.log('upload HTTP', up.status);
if (up.status !== 202) { console.log(await up.text()); process.exit(1); }
const upRes = await op(`${base}/submissions/draft/package/operations/${up.headers.get('location')}`, 'package');
if (!upRes || upRes.status !== 'Succeeded') process.exit(1);
if (!flags.includes('--publish')) { console.log('Draft package replaced. Not submitted (no --publish).'); process.exit(0); }
const pub = await fetch(`${base}/submissions`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ notes: 'Pinyin Converter 2.1.0: new name, side panel, 52 languages.' }) });
console.log('publish HTTP', pub.status);
if (pub.status !== 202) { console.log(await pub.text()); process.exit(1); }
await op(`${base}/submissions/operations/${pub.headers.get('location')}`, 'submission');
