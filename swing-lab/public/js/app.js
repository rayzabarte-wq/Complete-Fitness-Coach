import {
  MARK_KEYS, LM, validateMarks, computeTempo, tempoSensitivity, timingFlags, analyseFrameIntervals,
  torsoTiltDeg, compareTilt, hipShiftPercent, directionRelativeToTarget, median, poseGeometry, estimateEvents,
} from './swingMath.js';
import {
  THRESHOLDS, assessFrame, assessMark, assessHands, assessView, assessFeetSteady, assessPixels, golferBox,
} from './quality.js';
import { buildFeedback, SOURCES } from './coach.js';
import { decodeFrame, smallPixels, sampleFrameIntervals } from './frames.js';
import { createPoseLandmarker } from './pose.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v;
    else if (k === 'left') n.style.left = v; else if (k === 'top') n.style.top = v; // CSSOM (CSP-safe)
    else n.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) n.append(k);
  return n;
};
const fmt = (n, d = 3) => (Number.isFinite(n) ? n.toFixed(d) : '—');
const NEARBY_S = 0.033;
const MAX_DURATION_S = 30;
const REF_KEY = 'swinglab.reference.v1';
const LABEL = { takeaway: 'Takeaway', top: 'Top', impact: 'Impact' };

const player = $('player');
const decoder = $('decoder');

const state = {
  token: 0, url: null, duration: 0, frameDur: 1 / 30, frameTiming: null,
  marks: { takeaway: null, top: null, impact: null },
  source: { takeaway: null, top: null, impact: null },
  estimates: null, analysis: null, busy: false, timingAbort: null,
};
let pose = null;

// ---------- model ----------
(async () => {
  try {
    const { landmarker, delegate } = await createPoseLandmarker();
    pose = landmarker;
    $('model-status').textContent = `Pose model ready (MediaPipe Pose Landmarker Lite, ${delegate}, on this device).`;
  } catch (e) {
    $('model-status').textContent = 'Pose model unavailable.';
    showError(e.message || String(e));
  }
  updateButtons();
})();

// ---------- errors ----------
function showError(msg) { $('errors').textContent = msg; }
function clearError() { $('errors').textContent = ''; }

// ---------- reset on new clip ----------
function resetAll() {
  state.token++;
  state.timingAbort?.abort();
  if (state.url) URL.revokeObjectURL(state.url);
  state.url = null; state.duration = 0; state.frameDur = 1 / 30; state.frameTiming = null;
  state.marks = { takeaway: null, top: null, impact: null };
  state.source = { takeaway: null, top: null, impact: null };
  state.estimates = null; state.analysis = null; state.busy = false;
  for (const v of [player, decoder]) { v.pause(); v.removeAttribute('src'); v.load(); }
  for (const id of ['frames', 'tempo', 'view-metric', 'quality', 'feedback-body', 'markers', 'marks-body', 'mark-errors', 'analyse-status', 'estimate-status', 'timing-note']) $(id).replaceChildren();
  $('use-estimate').hidden = true;
  $('results').hidden = true; $('feedback').hidden = true; $('player-card').hidden = true;
  $('confirm-steady').checked = false; $('confirm-speed').checked = false;
  document.querySelectorAll('input[name="target"]').forEach((r) => { r.checked = false; });
  $('frame-step').textContent = '1/30 s (assumed)';
  clearError();
}

function waitFor(video, okEvent) {
  return new Promise((resolve, reject) => {
    const ok = () => { off(); resolve(); };
    const bad = () => { off(); reject(new Error('unsupported')); };
    const off = () => { video.removeEventListener(okEvent, ok); video.removeEventListener('error', bad); };
    video.addEventListener(okEvent, ok); video.addEventListener('error', bad);
  });
}

$('file').addEventListener('change', async (ev) => {
  const file = ev.target.files?.[0];
  resetAll();
  if (!file) return;
  const token = state.token;
  const okType = /^video\/(mp4|webm)$/.test(file.type) || /\.(mp4|m4v|webm)$/i.test(file.name);
  if (!okType) { showError(`"${file.name}" is not an MP4 or WebM video. Export the clip as MP4 (H.264) or WebM and try again.`); return; }
  if (file.size === 0) { showError('This file is empty.'); return; }
  state.url = URL.createObjectURL(file);
  try {
    player.src = state.url; decoder.src = state.url;
    await Promise.all([waitFor(player, 'loadeddata'), waitFor(decoder, 'loadeddata')]);
  } catch {
    if (token !== state.token) return;
    const url = state.url; resetAll(); URL.revokeObjectURL(url);
    showError('This browser could not decode that video. Try an MP4 with H.264 video or a WebM with VP8/VP9, or re-export it from your phone.');
    return;
  }
  if (token !== state.token) return;
  if (!player.videoWidth || !player.videoHeight) { resetAll(); showError('This file has no video picture.'); return; }
  if (!Number.isFinite(player.duration) || player.duration <= 0) { resetAll(); showError('The clip length could not be read. Re-export it and try again.'); return; }
  if (player.duration > MAX_DURATION_S) { resetAll(); showError(`This clip is ${player.duration.toFixed(1)} s long. Trim it to one swing (under ${MAX_DURATION_S} s).`); return; }
  state.duration = player.duration;
  $('timeline').max = String(state.duration);
  $('timeline').value = '0';
  $('player-card').hidden = false;
  if (state.duration > 15) $('timing-note').textContent = 'This clip is longer than 15 s; a shorter clip of one swing is easier to mark.';
  renderMarks(); updateTime(); updateButtons();
  // Frame timing check in the background (constant speed / frame step).
  const ctrl = new AbortController(); state.timingAbort = ctrl;
  const intervals = await sampleFrameIntervals(state.url, { maxSeconds: Math.min(4, state.duration), signal: ctrl.signal });
  if (token !== state.token) return;
  const timing = analyseFrameIntervals(intervals);
  state.frameTiming = timing.ok ? timing : null;
  if (timing.ok) {
    state.frameDur = timing.frameDuration;
    $('frame-step').textContent = `${(timing.frameDuration * 1000).toFixed(1)} ms (≈${timing.fps.toFixed(0)} fps, measured)`;
    $('timing-note').textContent = timing.variable
      ? 'Warning: frame timing is uneven (variable frame rate or edited speed). Times may be distorted.'
      : 'Frame timing looks even.';
  } else {
    $('timing-note').textContent = 'Frame timing could not be checked in this browser.';
  }
});

// ---------- player controls ----------
function updateTime() {
  const t = player.currentTime || 0;
  $('time').textContent = `${t.toFixed(3)} s`;
  $('timeline').value = String(t);
}
player.addEventListener('timeupdate', updateTime);
player.addEventListener('seeked', updateTime);
player.addEventListener('play', () => { $('play').textContent = 'Pause'; tick(); });
player.addEventListener('pause', () => { $('play').textContent = 'Play'; updateTime(); });
function tick() { if (!player.paused) { updateTime(); requestAnimationFrame(tick); } }

$('play').addEventListener('click', () => { if (player.paused) player.play(); else player.pause(); });
$('speed').addEventListener('change', (e) => { player.playbackRate = Number(e.target.value); });
$('timeline').addEventListener('input', (e) => { player.pause(); player.currentTime = Number(e.target.value); });
document.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => step(Number(b.dataset.step))));
function step(n) {
  if (!state.duration) return;
  player.pause();
  player.currentTime = Math.min(state.duration, Math.max(0, player.currentTime + n * state.frameDur));
}
document.addEventListener('keydown', (e) => {
  if ($('player-card').hidden || ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) && e.target.type !== 'range') return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
  if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); $('play').click(); }
});

// ---------- marks ----------
document.querySelectorAll('button.mark').forEach((b) => b.addEventListener('click', async () => {
  player.pause();
  if (player.seeking) await new Promise((r) => player.addEventListener('seeked', r, { once: true }));
  setMark(b.dataset.mark, player.currentTime, 'you');
}));

function setMark(key, t, source) {
  state.marks[key] = t; state.source[key] = source;
  renderMarks(); updateButtons();
  if (state.analysis) {
    state.analysis.stale = true;
    $('analyse-status').textContent = `Marks changed. Measure again to update the frames and body measurements. ${$('analyse-status').textContent}`;
    $('feedback').hidden = true;
    renderTempo();
  }
}

function renderMarks() {
  const body = $('marks-body'); body.replaceChildren();
  for (const k of MARK_KEYS) {
    const t = state.marks[k];
    const src = state.source[k];
    const tag = src === 'you' ? el('span', { class: 'tag user', text: 'Your mark' })
      : src === 'estimate' ? el('span', { class: 'tag estimate', text: 'AI estimate – check it' }) : '';
    const go = el('button', { type: 'button', class: 'secondary', text: 'Go to' });
    go.disabled = t == null;
    go.addEventListener('click', () => { player.pause(); player.currentTime = t; });
    const clr = el('button', { type: 'button', class: 'secondary', text: 'Clear' });
    clr.disabled = t == null;
    clr.addEventListener('click', () => setMark(k, null, null));
    body.append(el('tr', {}, el('td', { text: LABEL[k] }), el('td', { text: t == null ? 'not set' : `${t.toFixed(3)} s` }), el('td', {}, tag), el('td', {}, go, ' ', clr)));
  }
  const markers = $('markers'); markers.replaceChildren();
  const pos = (t) => `${(100 * t) / (state.duration || 1)}%`;
  for (const k of MARK_KEYS) {
    if (state.marks[k] != null) markers.append(el('span', { class: 'marker user', left: pos(state.marks[k]), title: `${LABEL[k]} (your mark)`, text: LABEL[k][0] + LABEL[k].slice(1, 3) }));
    if (state.estimates?.ok) markers.append(el('span', { class: 'marker estimate', left: pos(state.estimates[k]), top: '22px', title: `${LABEL[k]} (AI estimate)`, text: `${LABEL[k].slice(0, 3)}?` }));
  }
  markers.style.height = state.estimates?.ok ? '44px' : '22px';
  const all = MARK_KEYS.every((k) => state.marks[k] != null);
  const errBox = $('mark-errors');
  errBox.replaceChildren();
  if (all) {
    const v = validateMarks(state.marks, state.duration);
    if (!v.ok) errBox.textContent = v.errors.join(' ');
    else {
      const tp = computeTempo(state.marks);
      errBox.replaceChildren();
      $('analyse-status').textContent = state.busy ? $('analyse-status').textContent : `Live tempo from marks: (${fmt(state.marks.top)} − ${fmt(state.marks.takeaway)}) ÷ (${fmt(state.marks.impact)} − ${fmt(state.marks.top)}) = ${fmt(tp.ratio, 2)}:1`;
    }
  }
}

function marksReady() {
  return MARK_KEYS.every((k) => state.marks[k] != null) && validateMarks(state.marks, state.duration).ok;
}
function updateButtons() {
  const ready = !!pose && marksReady() && $('confirm-steady').checked && $('confirm-speed').checked && !state.busy;
  $('analyse').disabled = !ready;
  $('estimate').disabled = !pose || !state.duration || state.busy;
}
$('confirm-steady').addEventListener('change', updateButtons);
$('confirm-speed').addEventListener('change', updateButtons);

// ---------- detection helpers ----------
function detect(canvas) {
  const r = pose.detect(canvas);
  return (r?.landmarks ?? []).map((lms) => lms.map((l) => ({ x: l.x, y: l.y, z: l.z, visibility: l.visibility ?? 0 })));
}

// ---------- AI estimates ----------
$('estimate').addEventListener('click', async () => {
  if (!pose || state.busy) return;
  const token = state.token; state.busy = true; updateButtons();
  const stepS = Math.max(1 / 15, state.duration / 200);
  const samples = [];
  try {
    for (let t = 0, i = 0; t < state.duration; t += stepS, i++) {
      $('estimate-status').textContent = `Scanning frames… ${Math.round((100 * t) / state.duration)}%`;
      const f = await decodeFrame(decoder, t);
      if (token !== state.token) return;
      const a = assessFrame(detect(f.canvas), f.width, f.height);
      const g = a.golfer && poseGeometry(a.golfer);
      const handsVis = a.golfer && Math.max(a.golfer[LM.L_WRIST].visibility, a.golfer[LM.R_WRIST].visibility) >= THRESHOLDS.minVisibility;
      if (a.ok && handsVis) samples.push({ t: f.mediaTime, hands: g.hands, torso: g.torso });
      if (i % 4 === 0) await new Promise((r) => setTimeout(r));
    }
    const e = estimateEvents(samples);
    state.estimates = e;
    if (e.ok) {
      $('estimate-status').textContent = `AI estimate: takeaway ${fmt(e.takeaway)} s, top ${fmt(e.top)} s, impact ${fmt(e.impact)} s. These are estimates from hand height; check each one.`;
      $('use-estimate').hidden = false;
    } else {
      $('estimate-status').textContent = `No estimate: ${e.reason} Mark the moments yourself.`;
    }
    renderMarks();
  } catch (err) {
    if (token === state.token) $('estimate-status').textContent = `Estimate failed: ${err.message}`;
  } finally {
    if (token === state.token) { state.busy = false; updateButtons(); }
  }
});
$('use-estimate').addEventListener('click', () => {
  if (!state.estimates?.ok) return;
  for (const k of MARK_KEYS) setMark(k, state.estimates[k], 'estimate');
});

// ---------- analysis ----------
$('analyse').addEventListener('click', analyse);

async function analyse() {
  if (!pose || !marksReady()) return;
  const token = state.token; state.busy = true; updateButtons();
  clearError();
  const marks = { ...state.marks };
  const sources = { ...state.source };
  const view = document.querySelector('input[name="view"]:checked').value;
  const out = { view, marks, sources, perMark: {}, stale: false };
  try {
    for (const k of MARK_KEYS) {
      $('analyse-status').textContent = `Decoding and tracking ${LABEL[k].toLowerCase()} frames…`;
      const frames = [];
      for (const dt of [-NEARBY_S, 0, NEARBY_S]) {
        const f = await decodeFrame(decoder, marks[k] + dt);
        if (token !== state.token) return;
        const poses = detect(f.canvas);
        frames.push({ ...f, poses, assessment: assessFrame(poses, f.width, f.height) });
      }
      out.perMark[k] = { frames, assessment: assessMark(frames.map((f) => f.assessment)) };
    }
    out.checks = runChecks(out);
    out.metrics = computeMetrics(out);
    state.analysis = out;
    $('analyse-status').textContent = 'Done.';
    renderResults();
  } catch (err) {
    if (token === state.token) showError(`Analysis failed: ${err.message}`);
  } finally {
    if (token === state.token) { state.busy = false; updateButtons(); }
  }
}

function runChecks(a) {
  const checks = [];
  const add = (name, r) => checks.push({ name, ok: r.ok, issues: r.issues ?? [] });
  for (const k of MARK_KEYS) add(`${LABEL[k]}: one clearly visible golfer (visibility ≥ ${THRESHOLDS.minVisibility.toFixed(2)})`, a.perMark[k].assessment);
  const center = (k) => a.perMark[k].frames[1];
  const g = Object.fromEntries(MARK_KEYS.map((k) => [k, center(k).assessment.golfer ? poseGeometry(center(k).assessment.golfer) : null]));
  if (MARK_KEYS.every((k) => g[k])) {
    add('Hands rise at the top and come back down near impact', assessHands(g.takeaway, g.top, g.impact));
    add(`Camera angle fits the ${a.view} view`, assessView(g.takeaway, a.view, center('takeaway').width));
    add('Feet stay put (camera steady)', assessFeetSteady(g.takeaway, g.impact));
    const px = MARK_KEYS.map((k) => smallPixels(center(k).canvas));
    const s = px[0].scale;
    const box = golferBox(MARK_KEYS.map((k) => center(k).assessment.golfer), center('takeaway').width, center('takeaway').height);
    const r = assessPixels({ takeaway: px[0].data, top: px[1].data, impact: px[2].data, width: px[0].width, height: px[0].height, box: { x0: box.x0 * s, x1: box.x1 * s, y0: box.y0 * s, y1: box.y1 * s } });
    add(r.backgroundChecked ? 'Background unchanged and frames not identical' : 'Frames not identical (background not checkable: golfer fills frame)', r);
  } else {
    checks.push({ name: 'Swing checks', ok: false, issues: ['Skipped because the golfer was not tracked at every mark.'] });
  }
  if (!state.frameTiming) checks.push({ name: 'Frame timing', ok: true, issues: [], note: 'Not checked automatically in this browser; relying on your confirmation.' });
  else if (state.frameTiming.variable) checks.push({ name: 'Constant frame timing', ok: false, issues: ['Frame timing is uneven. Re-export at a constant frame rate or refilm.'] });
  return { list: checks, ok: checks.every((c) => c.ok) };
}

function goodForTilt(p) {
  return p && [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP].every((i) => p[i].visibility >= THRESHOLDS.minVisibility);
}

function computeMetrics(a) {
  const m = { tempo: computeTempo(a.marks) };
  const golfers = (k) => a.perMark[k].frames.map((f) => f.assessment.golfer).filter(goodForTilt);
  if (a.view === 'down-the-line') {
    m.tiltTakeaway = golfers('takeaway').map(torsoTiltDeg);
    m.tiltImpact = golfers('impact').map(torsoTiltDeg);
    m.tilt = compareTilt(m.tiltTakeaway, m.tiltImpact);
  } else {
    const hipX = (k) => median(golfers(k).map((p) => poseGeometry(p).hMid.x));
    const sep = median(golfers('takeaway').map((p) => poseGeometry(p).ankleSeparationX));
    m.hipXTakeaway = hipX('takeaway'); m.hipXTop = hipX('top'); m.ankleSep = sep;
    m.shift = hipShiftPercent(m.hipXTakeaway, m.hipXTop, sep);
  }
  return m;
}

// ---------- rendering ----------
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
const JOINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

function drawFrame(frame, maxW = 640, highlight = []) {
  const s = Math.min(1, maxW / frame.width);
  const c = el('canvas'); c.width = Math.round(frame.width * s); c.height = Math.round(frame.height * s);
  const ctx = c.getContext('2d');
  ctx.drawImage(frame.canvas, 0, 0, c.width, c.height);
  const lw = Math.max(2, c.width / 220);
  frame.poses.forEach((lms, idx) => {
    // normalized → pixels with this canvas's width and height
    const P = lms.map((l) => ({ x: l.x * c.width, y: l.y * c.height, v: l.visibility }));
    const golfer = idx === frame.assessment.golferIndex;
    ctx.strokeStyle = golfer ? 'rgba(255,255,255,.85)' : 'rgba(255,120,120,.8)'; ctx.lineWidth = lw;
    for (const [i, j] of BONES) { ctx.beginPath(); ctx.moveTo(P[i].x, P[i].y); ctx.lineTo(P[j].x, P[j].y); ctx.stroke(); }
    for (const i of JOINTS) {
      ctx.beginPath(); ctx.arc(P[i].x, P[i].y, lw * 1.8, 0, Math.PI * 2);
      if (P[i].v >= THRESHOLDS.minVisibility) { ctx.fillStyle = '#2e9e5b'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke(); } else { ctx.strokeStyle = '#ff9f1c'; ctx.lineWidth = lw; ctx.stroke(); }
    }
    if (golfer) for (const h of highlight) h(ctx, P);
  });
  return c;
}

const tiltGuide = (ctx, P) => {
  const s = { x: (P[11].x + P[12].x) / 2, y: (P[11].y + P[12].y) / 2 };
  const h = { x: (P[23].x + P[24].x) / 2, y: (P[23].y + P[24].y) / 2 };
  ctx.lineWidth = 3; ctx.strokeStyle = '#ffd166'; ctx.beginPath(); ctx.moveTo(h.x, h.y); ctx.lineTo(s.x, s.y); ctx.stroke();
  ctx.setLineDash([6, 6]); ctx.strokeStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(h.x, h.y); ctx.lineTo(h.x, s.y); ctx.stroke(); ctx.setLineDash([]);
};
const hipGuide = (ctx, P) => {
  const h = { x: (P[23].x + P[24].x) / 2, y: (P[23].y + P[24].y) / 2 };
  ctx.lineWidth = 3; ctx.strokeStyle = '#ffd166'; ctx.setLineDash([8, 6]);
  ctx.beginPath(); ctx.moveTo(h.x, 0); ctx.lineTo(h.x, ctx.canvas.height); ctx.stroke(); ctx.setLineDash([]);
  ctx.strokeStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(P[27].x, P[27].y + 6); ctx.lineTo(P[28].x, P[28].y + 6); ctx.stroke();
};

function renderResults() {
  const a = state.analysis;
  $('results').hidden = false;
  // quality
  const q = $('quality'); q.replaceChildren();
  q.append(el('p', { class: a.checks.ok ? 'pass' : 'fail', text: a.checks.ok ? '✓ All quality checks passed.' : '✗ Some quality checks failed. Body measurements are withheld until they pass.' }));
  const ul = el('ul');
  for (const c of a.checks.list) {
    ul.append(el('li', { class: c.ok ? 'pass' : 'fail', text: `${c.ok ? '✓' : '✗'} ${c.name}${c.issues.length ? ' — ' + c.issues.join(' ') : ''}${c.note ? ' — ' + c.note : ''}` }));
  }
  q.append(ul);
  // frames
  const fr = $('frames'); fr.replaceChildren();
  const guide = a.view === 'down-the-line' ? [tiltGuide] : [hipGuide];
  for (const k of MARK_KEYS) {
    const pm = a.perMark[k];
    const c = pm.frames[1];
    const src = a.sources[k] === 'you' ? el('span', { class: 'tag user', text: 'Your mark' }) : el('span', { class: 'tag estimate', text: 'AI estimate' });
    const go = el('button', { type: 'button', class: 'secondary', text: 'Re-mark here' });
    go.addEventListener('click', () => { player.pause(); player.currentTime = c.time; $('player-card').scrollIntoView({ behavior: 'smooth' }); });
    const nearby = el('div', { class: 'nearby' },
      ...[0, 2].map((i) => el('figure', {}, drawFrame(pm.frames[i], 300), el('figcaption', { text: `${i === 0 ? '−' : '+'}33 ms · ${fmt(pm.frames[i].mediaTime)} s · ${pm.frames[i].assessment.ok ? 'tracked' : 'not reliable'}` }))));
    const issues = pm.assessment.issues.length ? el('ul', {}, ...pm.assessment.issues.map((t) => el('li', { text: t }))) : null;
    fr.append(el('div', { class: `frame ${pm.assessment.ok ? 'ok' : ''}`, 'data-mark': k },
      el('h4', {}, el('span', { text: `${LABEL[k]} · ${fmt(c.mediaTime)} s` }), src),
      drawFrame(c, 640, guide), nearby, issues, go));
  }
  renderTempo();
  renderViewMetric();
  renderFeedback();
}

function getReference() { try { return JSON.parse(localStorage.getItem(REF_KEY)); } catch { return null; } }

function renderTempo() {
  const a = state.analysis; if (!a) return;
  const marks = state.marks;
  const box = $('tempo'); box.replaceChildren();
  const tp = computeTempo(marks);
  if (!tp.ok) { box.append(el('p', { class: 'flag', text: tp.errors.join(' ') })); return; }
  const ref = getReference();
  box.append(
    el('p', { text: `Backswing = top − takeaway = ${fmt(marks.top)} − ${fmt(marks.takeaway)} = ${fmt(tp.backswing)} s` }),
    el('p', { text: `Downswing = impact − top = ${fmt(marks.impact)} − ${fmt(marks.top)} = ${fmt(tp.downswing)} s` }),
    el('p', {}, el('strong', { text: `Tempo = ${fmt(tp.backswing)} ÷ ${fmt(tp.downswing)} = ${fmt(tp.ratio, 2)} : 1` }), ' (video time)'),
  );
  const sens = tempoSensitivity(marks, state.frameDur);
  box.append(el('p', { text: `Sensitivity: moving one mark by one frame (${(state.frameDur * 1000).toFixed(1)} ms) gives tempo ${MARK_KEYS.map((k) => sens[k] ? `${LABEL[k].toLowerCase()} ${fmt(sens[k].min, 2)}–${fmt(sens[k].max, 2)}` : '').filter(Boolean).join(', ')}.` }));
  for (const f of timingFlags(tp, state.frameTiming)) box.append(el('p', { class: 'flag', text: `⚠ ${f}` }));
  if (ref) box.append(el('p', { text: `Your well-struck reference: ${fmt(ref.ratio, 2)}:1 (backswing ${fmt(ref.backswing)} s, downswing ${fmt(ref.downswing)} s). Difference: ${fmt(tp.ratio - ref.ratio, 2)}.` }));
  if (a.stale) box.append(el('p', { class: 'flag', text: 'Marks changed since the frames were measured. Press "Measure this swing" again to update the frames and body measurements.' }));
}

$('save-ref').addEventListener('click', () => {
  const tp = computeTempo(state.marks);
  if (!tp.ok) return;
  localStorage.setItem(REF_KEY, JSON.stringify({ ratio: tp.ratio, backswing: tp.backswing, downswing: tp.downswing, savedAt: new Date().toISOString() }));
  $('ref-status').textContent = 'Saved on this device (numbers only, no video).';
  renderTempo(); renderFeedback();
});
$('clear-ref').addEventListener('click', () => { localStorage.removeItem(REF_KEY); $('ref-status').textContent = 'Reference cleared.'; renderTempo(); renderFeedback(); });

function targetSide() { return document.querySelector('input[name="target"]:checked')?.value; }
document.querySelectorAll('input[name="target"]').forEach((r) => r.addEventListener('change', () => { renderViewMetric(); renderFeedback(); }));

function renderViewMetric() {
  const a = state.analysis; if (!a) return;
  const box = $('view-metric'); box.replaceChildren();
  const m = a.metrics;
  if (a.view === 'down-the-line') {
    $('view-metric-title').textContent = 'Torso tilt from vertical (down the line)';
    $('target-side').hidden = true;
    box.append(el('p', { text: 'tilt = atan2(|shoulderMidX − hipMidX|, hipMidY − shoulderMidY), in image pixels with y pointing down.' }));
    box.append(el('p', { text: `Takeaway frames: ${m.tiltTakeaway.map((v) => fmt(v, 1) + '°').join(', ') || 'none usable'} → median ${fmt(m.tilt.takeaway, 1)}° (span ${fmt(m.tilt.spanTakeaway, 1)}°)` }));
    box.append(el('p', { text: `Impact frames: ${m.tiltImpact.map((v) => fmt(v, 1) + '°').join(', ') || 'none usable'} → median ${fmt(m.tilt.impact, 1)}° (span ${fmt(m.tilt.spanImpact, 1)}°)` }));
    box.append(el('p', {}, el('strong', { text: `Change: ${m.tilt.change > 0 ? '+' : ''}${fmt(m.tilt.change, 1)}°` }), m.tilt.change < 0 ? ' (more upright near impact)' : m.tilt.change > 0 ? ' (more bent over near impact)' : ''));
    if (m.tilt.withhold) box.append(el('p', { class: 'flag', text: `Tip withheld: ${m.tilt.reasons.join(' ')}` }));
  } else {
    $('view-metric-title').textContent = 'Hip shift, takeaway to top (face-on)';
    $('target-side').hidden = false;
    box.append(el('p', { text: 'shift % = (hipMidX at top − hipMidX at takeaway) ÷ ankle separation at takeaway × 100' }));
    if (!m.shift.ok) { box.append(el('p', { class: 'flag', text: m.shift.error })); return; }
    box.append(el('p', { text: `(${fmt(m.hipXTop, 1)} − ${fmt(m.hipXTakeaway, 1)}) px ÷ ${fmt(m.ankleSep, 1)} px × 100 = ${fmt(m.shift.percent, 1)}%` }));
    const rel = directionRelativeToTarget(m.shift.screenDirection, targetSide());
    box.append(el('p', {}, el('strong', { text: `${fmt(Math.abs(m.shift.percent), 1)}% of stance width toward the screen ${m.shift.screenDirection}` }),
      rel === 'unknown' ? ' (choose the target side above to interpret direction)' : ` (${rel})`));
    box.append(el('p', { text: 'This is visible hip movement in the picture, not foot pressure or weight shift.' }));
  }
  if (!a.checks.ok) box.prepend(el('p', { class: 'flag', text: 'Quality checks failed, so treat these numbers as unreliable.' }));
}

function renderFeedback() {
  const a = state.analysis; if (!a || a.stale) return;
  const issues = a.checks.list.filter((c) => !c.ok).flatMap((c) => c.issues);
  const fb = buildFeedback({
    view: a.view, qualityOk: a.checks.ok, qualityIssues: issues, tempo: computeTempo(a.marks), reference: getReference(),
    tilt: a.metrics.tilt, shift: a.metrics.shift, targetSide: targetSide(), timingFlags: timingFlags(computeTempo(a.marks), state.frameTiming),
  });
  const body = $('feedback-body'); body.replaceChildren();
  $('feedback').hidden = false;
  body.append(el('h3', { text: fb.title }), el('p', {}, el('strong', { text: 'Measurement: ' }), fb.measurement));
  if (MARK_KEYS.some((k) => a.sources[k] === 'estimate')) body.append(el('p', { class: 'warn', text: 'Some marks are AI estimates. Check them against the frames before trusting this.' }));
  if (fb.evidence) {
    const guide = a.view === 'down-the-line' ? [tiltGuide] : [hipGuide];
    body.append(el('div', { class: 'evidence' }, ...fb.evidence.map((k) => el('figure', {}, drawFrame(a.perMark[k].frames[1], 480, guide), el('figcaption', { text: `${LABEL[k]} · ${fmt(a.perMark[k].frames[1].mediaTime)} s` })))));
  }
  if (fb.explanations?.length) body.append(el('h4', { text: 'What might explain it' }), el('ul', {}, ...fb.explanations.map((t) => el('li', { text: t }))));
  if (fb.cue) {
    const link = el('a', { href: fb.cue.source.url, target: '_blank', rel: 'noopener noreferrer', text: fb.cue.source.label });
    body.append(el('h4', { text: 'One thing to try' }), el('div', { class: 'cue' }, el('p', { text: fb.cue.text }), el('p', {}, 'Source: ', link)));
  }
  body.append(el('h4', { text: 'Check on your next swing' }), el('p', { text: fb.nextCheck }));
  if (fb.heuristic) body.append(el('p', { class: 'hint', text: fb.heuristic }));
  body.append(el('p', { class: 'hint', text: 'Swing Lab reports what one 2D camera shows. It does not measure clubface, club path, ball flight, speed, 3D rotation or force, and it cannot promise a fix.' }));
}

// ---------- sources ----------
for (const s of Object.values(SOURCES)) {
  $('source-list').append(el('li', {}, el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', text: s.label })));
}
window.addEventListener('pagehide', () => { if (state.url) URL.revokeObjectURL(state.url); });
