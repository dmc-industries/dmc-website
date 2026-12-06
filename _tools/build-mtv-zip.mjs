#!/usr/bin/env node
// Rebuilds mtv/dmc-tv.zip, the landing page's Download button, from mtv/app/index.html.
// Run it after every "Update DMC-TV" commit, so the zip matches the hosted app.
//
//   node _tools/build-mtv-zip.mjs
//
// The zip is the same file a visitor gets from the app's own "Download desktop version" button: this script serves
// the site on 127.0.0.1, opens /mtv/app/ in headless Chrome/Edge with no flags (as a visitor would), opens
// Settings › Storage and clicks the button with a real mouse event. It uses the CDP helper from the dmc-mtv checkout
// next to this repository (../dmc-mtv/jank/test/cdp.mjs, or $DMC_MTV). Jekyll skips folders starting with "_", so
// GitHub Pages does not publish this file.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MTV = process.env.DMC_MTV || path.join(SITE, '..', 'dmc-mtv');
const { launch, sleep } = await import(pathToFileURL(path.join(MTV, 'jank', 'test', 'cdp.mjs')).href);
const OUT = path.join(SITE, 'mtv', 'dmc-tv.zip');
const TYPES = { '.html': 'text/html; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.zip': 'application/zip' };

// Serve text the way GitHub Pages will: from git, i.e. with LF line endings. With core.autocrlf on (Windows), the
// checked-out files have CRLF, and the zip would hold a page that differs from the published one byte for byte.
const served = (file) => {
  const b = fs.readFileSync(file);
  return ['.html', '.txt'].includes(path.extname(file)) ? Buffer.from(b.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') : b;
};
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(SITE, p);
  if (!file.startsWith(SITE) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(served(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/mtv/app/`;

const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mtv-zip-'));
const b = await launch({ flags: [] });
try {
  await b.conn.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir, eventsEnabled: true });
  const page = await b.newPage();
  await page.navigate(url);
  await page.waitFor('window.mtv && mtv.ready', 30000);
  await page.eval("mtv.ui.settings(true, 'storage')");
  await page.waitFor("!!document.querySelector('#st-cards [data-act=desktop-dl]')", 10000);
  const r = await page.eval("(() => { const b = document.querySelector('#st-cards [data-act=desktop-dl]').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()");
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
  const zip = path.join(dlDir, 'dmc-tv.zip');
  for (let i = 0; i < 100 && !fs.existsSync(zip); i++) await sleep(200);
  if (!fs.existsSync(zip)) throw new Error('the page did not produce dmc-tv.zip');
  await sleep(500);
  const data = fs.readFileSync(zip);
  const page0 = served(path.join(SITE, 'mtv', 'app', 'index.html'));
  if (!data.includes(page0)) throw new Error('the zip does not hold mtv/app/index.html byte for byte');
  const lic = served(path.join(SITE, 'mtv', 'LICENSE.txt')).toString('utf8').replace(/\n/g, '\r\n');
  if (!data.includes(Buffer.from(lic, 'utf8'))) throw new Error('the zip does not hold mtv/LICENSE.txt (as CRLF)');
  fs.writeFileSync(OUT, data);
  console.log(`wrote ${path.relative(SITE, OUT)} (${data.length} bytes)`);
  const exc = page.errors.filter((e) => e.startsWith('exception'));
  if (exc.length) console.log('page exceptions:', exc);
} finally {
  await b.close(); server.close(); fs.rmSync(dlDir, { recursive: true, force: true });
}
