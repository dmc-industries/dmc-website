#!/usr/bin/env node
// Rebuilds lookout/lookout-2000.zip, the landing page's Download button, from lookout/app/index.html.
// Run it after every "Update Lookout 2000" commit, so the zip matches the hosted app.
//
//   node _tools/build-lookout-zip.mjs
//
// The zip is the same file a visitor gets from the app's own Download Desktop Version button: this script serves the
// site on 127.0.0.1, opens /lookout/app/ in headless Chrome/Edge and lets the page build it (Desktop.download()).
// It uses the CDP helper from the dmc-mail checkout next to this repository (../dmc-mail/test/cdp.mjs, or
// $DMC_MAIL). Jekyll skips folders starting with "_", so GitHub Pages does not publish this file.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAIL = process.env.DMC_MAIL || path.join(SITE, '..', 'dmc-mail');
const { launch, sleep } = await import(pathToFileURL(path.join(MAIL, 'test', 'cdp.mjs')).href);
const OUT = path.join(SITE, 'lookout', 'lookout-2000.zip');
const TYPES = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.zip': 'application/zip' };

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
const url = `http://127.0.0.1:${server.address().port}/lookout/app/?view=demo`;

const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lookout-zip-'));
const b = await launch({ flags: [] });
try {
  await b.conn.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir, eventsEnabled: true });
  const page = await b.newPage();
  await page.navigate(url);
  await page.waitFor('window.LK && LK.ready === true && LK.Desktop && LK.Desktop.hosted', 60000);
  await page.eval('LK.Desktop.download(); true');
  const zip = path.join(dlDir, 'lookout-2000.zip');
  for (let i = 0; i < 100 && !fs.existsSync(zip); i++) await sleep(200);
  if (!fs.existsSync(zip)) throw new Error('the page did not produce lookout-2000.zip');
  await sleep(500);
  const page0 = served(path.join(SITE, 'lookout', 'app', 'index.html'));
  const data = fs.readFileSync(zip);
  if (!data.includes(page0)) throw new Error('the zip does not hold lookout/app/index.html byte for byte');
  fs.writeFileSync(OUT, data);
  console.log(`wrote ${path.relative(SITE, OUT)} (${data.length} bytes)`);
  if (page.errors.length) console.log('page errors:', page.errors);
} finally {
  await b.close(); server.close(); fs.rmSync(dlDir, { recursive: true, force: true });
}
