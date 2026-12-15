// Seeks a <video>, waits for the seek to finish and copies the decoded frame.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function seek(video, t, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    if (!video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - t) < 1e-6) { resolve(); return; }
    const cleanup = () => { clearTimeout(timer); video.removeEventListener('seeked', done); video.removeEventListener('error', fail); };
    const done = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error(`Could not decode the frame at ${t.toFixed(3)} s.`)); };
    const timer = setTimeout(fail, timeoutMs);
    video.addEventListener('seeked', done);
    video.addEventListener('error', fail);
    video.currentTime = t;
  });
}

/** Returns the actual decoded frame nearest to t, drawn at the video's intrinsic size. */
export async function decodeFrame(video, t) {
  const target = Math.min(Math.max(0, t), Math.max(0, video.duration - 0.001));
  await seek(video, target);
  let mediaTime = video.currentTime;
  if ('requestVideoFrameCallback' in video) {
    const meta = await Promise.race([
      new Promise((r) => video.requestVideoFrameCallback((_, m) => r(m))),
      sleep(150).then(() => null),
    ]);
    if (meta && Number.isFinite(meta.mediaTime)) mediaTime = meta.mediaTime;
  }
  if (video.readyState < 2) throw new Error(`No frame data at ${target.toFixed(3)} s.`);
  const width = video.videoWidth; const height = video.videoHeight;
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(video, 0, 0, width, height);
  return { canvas, width, height, requested: t, time: target, mediaTime };
}

/** Small greyscale-ready copy for pixel comparisons. */
export function smallPixels(canvas, maxW = 160) {
  const s = Math.min(1, maxW / canvas.width);
  const w = Math.max(1, Math.round(canvas.width * s)); const h = Math.max(1, Math.round(canvas.height * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h, scale: s };
}

/**
 * Plays a throw-away copy of the clip muted and records frame intervals via
 * requestVideoFrameCallback. Resolves with intervals in seconds.
 */
export function sampleFrameIntervals(url, { maxSeconds = 4, signal } = {}) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    if (!('requestVideoFrameCallback' in v)) { resolve([]); return; }
    v.muted = true; v.playsInline = true; v.src = url;
    v.style.cssText = 'position:fixed;left:-10000px;width:160px;height:120px;opacity:0';
    document.body.appendChild(v);
    const out = []; let last = null;
    let finished = false;
    const finish = () => { if (finished) return; finished = true; v.pause(); v.removeAttribute('src'); v.load(); v.remove(); resolve(out); };
    const onFrame = (_, m) => {
      if (signal?.aborted) { finish(); return; }
      if (last && m.presentedFrames - last.presentedFrames === 1) out.push(m.mediaTime - last.mediaTime);
      last = m;
      if (m.mediaTime >= maxSeconds || v.ended) { finish(); return; }
      v.requestVideoFrameCallback(onFrame);
    };
    v.addEventListener('ended', finish, { once: true });
    v.addEventListener('error', finish, { once: true });
    v.requestVideoFrameCallback(onFrame);
    v.play().catch(finish);
    setTimeout(finish, (maxSeconds + 3) * 1000);
  });
}
