// End-to-end browser tests through the real UI with real MediaPipe detection.
// Run: npm run setup && node tests/browser/make-fixtures.mjs && npm run test:browser
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { startServer } from '../../server.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = await import('playwright')); }

const here = dirname(fileURLToPath(import.meta.url));
const FIX = join(here, '..', 'fixtures');
const OUT = join(here, 'output');
await mkdir(OUT, { recursive: true });

const server = await startServer(0);
const base = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();
const results = [];

async function newPage({ blockModel = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  const external = [];
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(base) && !u.startsWith('blob:') && !u.startsWith('data:')) external.push(u); });
  page.on('pageerror', (e) => console.log('  [pageerror]', e.message));
  page.csp = [];
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) page.csp.push(m.text()); });
  if (blockModel) await page.route('**/pose_landmarker_lite.task', (r) => r.fulfill({ status: 404, body: 'gone' }));
  await page.goto(base);
  page.external = external;
  return page;
}
async function waitModel(page) {
  await page.waitForFunction(() => /ready|unavailable/.test(document.getElementById('model-status').textContent), null, { timeout: 60000 });
  return page.textContent('#model-status');
}
async function load(page, name) {
  await page.setInputFiles('#file', join(FIX, name));
}
async function seekAndMark(page, key, t) {
  await page.evaluate(async (t) => {
    const v = document.getElementById('player'); v.pause();
    await new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = t; });
  }, t);
  await page.click(`button.mark[data-mark="${key}"]`);
}
async function markAll(page, [a, b, c]) {
  await page.waitForSelector('#player-card:not([hidden])');
  await seekAndMark(page, 'takeaway', a); await seekAndMark(page, 'top', b); await seekAndMark(page, 'impact', c);
}
async function measure(page) {
  await page.check('#confirm-steady'); await page.check('#confirm-speed');
  await page.click('#analyse');
  await page.waitForFunction(() => {
    const s = document.getElementById('analyse-status').textContent; const e = document.getElementById('errors').textContent;
    return s === 'Done.' || e.length > 0;
  }, null, { timeout: 90000 });
}
async function test(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true }); console.log(`✓ ${name} (${Date.now() - t0} ms)`); }
  catch (e) { results.push({ name, ok: false, e }); console.log(`✗ ${name}\n   ${e.message.split('\n').join('\n   ')}`); }
}

await test('model loads from local files only (no external requests)', async () => {
  const page = await newPage();
  assert.match(await waitModel(page), /Pose model ready/);
  assert.deepEqual(page.external, []);
  await page.screenshot({ path: join(OUT, 'empty.png'), fullPage: true });
  await page.context().close();
});

await test('missing model file → helpful error', async () => {
  const page = await newPage({ blockModel: true });
  await waitModel(page);
  assert.match(await page.textContent('#errors'), /Pose model files are missing.*npm run setup/);
  await page.context().close();
});

const page = await newPage();
await waitModel(page);

await test('non-video file type is refused', async () => {
  await load(page, 'notes.txt');
  assert.match(await page.textContent('#errors'), /not an MP4 or WebM/);
});

await test('undecodable "MP4" → helpful error', async () => {
  await load(page, 'not-a-video.mp4');
  await page.waitForFunction(() => /could not decode/.test(document.getElementById('errors').textContent), null, { timeout: 15000 });
  assert.equal(await page.isHidden('#player-card'), true);
});

await test('invalid mark order is caught and blocks measuring', async () => {
  await load(page, 'blank.webm');
  await markAll(page, [1.5, 0.5, 2.0]);
  assert.match(await page.textContent('#mark-errors'), /Top must come after takeaway/);
  const lefts = await page.$$eval('.marker.user', (ms) => ms.map((m) => parseFloat(m.style.left)));
  [50, 100 * 0.5 / 3, 100 * 2 / 3].forEach((x, i) => assert.ok(Math.abs(lefts[i] - x) < 0.01, `marker ${i} at ${lefts[i]}%`));
  await page.check('#confirm-steady'); await page.check('#confirm-speed');
  assert.equal(await page.isDisabled('#analyse'), true);
});

await test('blank clip → no person, body measurements withheld, tempo still shown', async () => {
  await load(page, 'blank.webm');
  await markAll(page, [0.5, 1.5, 2.0]);
  await measure(page);
  const q = await page.textContent('#quality');
  assert.match(q, /No person was detected/);
  assert.match(await page.textContent('#tempo'), /Tempo = 1\.000 ÷ 0\.500 = 2\.00 : 1/);
  assert.match(await page.textContent('#feedback-body'), /Refilm or re-mark/);
  assert.equal(await page.locator('.cue').count(), 0);
});

let oldUrl;
await test('still clip with a real person → detected, then rejected as still', async () => {
  await load(page, 'still-person.webm');
  await markAll(page, [0.5, 1.5, 2.0]);
  await measure(page);
  const q = await page.textContent('#quality');
  assert.match(q, /✓ Takeaway: one clearly visible golfer/);
  assert.match(q, /hands are not up near the shoulders|practically identical/);
  assert.match(q, /practically identical/);
  assert.match(await page.textContent('#feedback-body'), /Refilm or re-mark/);
  assert.equal(await page.locator('#frames canvas').count(), 9); // 3 marks × (frame + 2 nearby)
  await page.screenshot({ path: join(OUT, 'still-person.png'), fullPage: true });
  oldUrl = await page.evaluate(() => document.getElementById('player').src);
});

await test('changing a mark updates the tempo calculation and marks results stale', async () => {
  await seekAndMark(page, 'impact', 2.5);
  assert.match(await page.textContent('#analyse-status'), /Marks changed/);
  assert.match(await page.textContent('#tempo'), /Tempo = 1\.000 ÷ 1\.000 = 1\.00 : 1/);
  assert.match(await page.textContent('#tempo'), /Marks changed since the frames were measured/);
});

await test('AI estimate refuses a still clip', async () => {
  await page.click('#estimate');
  await page.waitForFunction(() => /No estimate|AI estimate:|failed/.test(document.getElementById('estimate-status').textContent), null, { timeout: 120000 });
  assert.match(await page.textContent('#estimate-status'), /No estimate: Hands never rose/);
});

await test('replacing a clip clears marks, overlays, results and revokes the old object URL', async () => {
  await load(page, 'blank.webm');
  await page.waitForSelector('#player-card:not([hidden])');
  assert.equal(await page.isHidden('#results'), true);
  assert.equal(await page.isHidden('#feedback'), true);
  assert.equal(await page.locator('#frames canvas').count(), 0);
  assert.equal((await page.textContent('#marks-body')).match(/not set/g).length, 3);
  assert.equal(await page.isChecked('#confirm-steady'), false);
  const newUrl = await page.evaluate(() => document.getElementById('player').src);
  assert.notEqual(newUrl, oldUrl);
  // media-src allows blob:, so only revocation can make the old URL fail to load.
  const probe = async (u) => page.evaluate((u) => new Promise((res) => {
    const v = document.createElement('video'); v.muted = true;
    v.onloadedmetadata = () => res(true); v.onerror = () => res(false); v.src = u;
    setTimeout(() => res('timeout'), 5000);
  }), u);
  assert.equal(await probe(newUrl), true, 'control: current blob URL loads');
  const oldAlive = await probe(oldUrl);
  assert.equal(oldAlive, false, 'old blob URL should be revoked');
});

await test('two people in frame → rejected', async () => {
  await load(page, 'two-people.webm');
  await markAll(page, [0.5, 1.5, 2.0]);
  await measure(page);
  assert.match(await page.textContent('#quality'), /More than one person/);
  await page.screenshot({ path: join(OUT, 'two-people.png'), fullPage: true });
});

await test('tiny subject → rejected', async () => {
  await load(page, 'tiny-person.webm');
  await markAll(page, [0.5, 1.5, 2.0]);
  await measure(page);
  assert.match(await page.textContent('#quality'), /fills only|No person was detected/);
});

await test('feet out of frame / low confidence → rejected', async () => {
  await load(page, 'no-feet.webm');
  await markAll(page, [0.5, 1.5, 2.0]);
  await measure(page);
  assert.match(await page.textContent('#quality'), /Not clearly visible or out of frame: .*ankle/);
});

await test('wrong view selected is reported (face-on figure, down-the-line selected)', async () => {
  // still-person shows the body face-on; default view is down-the-line.
  await load(page, 'still-person.webm');
  await markAll(page, [0.5, 1.5, 2.0]);
  await measure(page);
  assert.match(await page.textContent('#quality'), /looks like a face-on view|camera angle is unclear/);
});

await test('no external network requests or CSP violations during all of the above', async () => {
  assert.deepEqual(page.external, []);
  assert.deepEqual(page.csp, []);
});

await test('responsive layout at phone width', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  assert.equal(overflow, false);
  await page.screenshot({ path: join(OUT, 'phone.png'), fullPage: false });
});

await browser.close();
server.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} browser tests passed`);
console.log('PENDING: two real golf swing videos from the user (down-the-line and face-on).');
process.exit(failed.length ? 1 : 0);
