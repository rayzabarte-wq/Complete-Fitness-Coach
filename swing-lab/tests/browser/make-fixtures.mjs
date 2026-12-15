// Generates TEST-ONLY clips into tests/fixtures (git-ignored, never served by
// the app). Uses Google's public MediaPipe sample image of a person so pose
// detection runs for real; none of these are golf swings.
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile, access } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const IMG_URL = 'https://storage.googleapis.com/mediapipe-assets/pose.jpg';
const ff = (...args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);
const vp9 = ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '40', '-pix_fmt', 'yuv420p', '-r', '30'];

await mkdir(dir, { recursive: true });
const img = join(dir, 'person.jpg');
try { await access(img); } catch {
  const r = await fetch(IMG_URL); if (!r.ok) throw new Error(`fetch ${IMG_URL}: ${r.status}`);
  await writeFile(img, Buffer.from(await r.arrayBuffer()));
}
ff('-f', 'lavfi', '-i', 'color=c=black:s=640x480:d=3', ...vp9, join(dir, 'blank.webm'));
ff('-loop', '1', '-t', '3', '-i', img, '-vf', 'scale=1000:666', ...vp9, join(dir, 'still-person.webm'));
ff('-loop', '1', '-t', '3', '-i', img, '-filter_complex', '[0]scale=500:334,split[a][b];[a][b]hstack,scale=1000:334', ...vp9, join(dir, 'two-people.webm'));
ff('-loop', '1', '-t', '3', '-i', img, '-vf', 'scale=250:166,pad=1000:666:375:250:color=0x87b5e0', ...vp9, join(dir, 'tiny-person.webm'));
ff('-loop', '1', '-t', '3', '-i', img, '-vf', 'crop=1000:540:0:0,scale=1000:540', ...vp9, join(dir, 'no-feet.webm'));
await writeFile(join(dir, 'not-a-video.mp4'), 'this is not a video\n');
await writeFile(join(dir, 'notes.txt'), 'hello\n');
console.log('Fixtures written to', dir);
