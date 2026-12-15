// Runs YOUR clip through the real UI and saves a full-page screenshot, so you
// can check the numbers against the frames, and how a mark change moves them.
// Usage: node tests/browser/check-clip.mjs <video> <down-the-line|face-on> <takeaway> <top> <impact> [left|right]
import { createRequire } from 'node:module';
import { resolve, join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import { startServer } from '../../server.mjs';

const [video, view, a, b, c, target] = process.argv.slice(2);
if (!video || !view || c === undefined) { console.error('Usage: node tests/browser/check-clip.mjs <video> <view> <takeaway> <top> <impact> [left|right]'); process.exit(2); }
const { chromium } = createRequire(import.meta.url)('playwright');
const out = join(dirname(fileURLToPath(import.meta.url)), 'output'); await mkdir(out, { recursive: true });
const server = await startServer(0); const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => /ready|unavailable/.test(document.getElementById('model-status').textContent), null, { timeout: 60000 });
await page.check(`input[name="view"][value="${view}"]`);
await page.setInputFiles('#file', resolve(video));
await page.waitForSelector('#player-card:not([hidden])');
for (const [k, t] of [['takeaway', a], ['top', b], ['impact', c]]) {
  await page.evaluate(async (t) => { const v = document.getElementById('player'); await new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = t; }); }, Number(t));
  await page.click(`button.mark[data-mark="${k}"]`);
}
await page.check('#confirm-steady'); await page.check('#confirm-speed');
await page.click('#analyse');
await page.waitForFunction(() => document.getElementById('analyse-status').textContent === 'Done.' || document.getElementById('errors').textContent, null, { timeout: 120000 });
if (target) await page.check(`input[name="target"][value="${target}"]`).catch(() => {});
for (const id of ['errors', 'quality', 'tempo', 'view-metric', 'feedback-body']) {
  const t = (await page.textContent(`#${id}`)).trim(); if (t) console.log(`\n[${id}]\n${t.replace(/\s+\n/g, '\n')}`);
}
const shot = join(out, `${basename(video)}.png`);
await page.screenshot({ path: shot, fullPage: true });
console.log(`\nScreenshot: ${shot}`);
await browser.close(); server.close();
