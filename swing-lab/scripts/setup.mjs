// Swing Lab setup: copies the pinned @mediapipe/tasks-vision bundle + WASM
// (installed by `npm install` from registry.npmjs.org, integrity-checked by
// package-lock.json) into public/vendor, and downloads Google's Pose
// Landmarker Lite model from Google's official model bucket. Everything is
// then served locally by server.mjs; the app makes no other network requests.
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PINNED = {
  tasksVision: '0.10.35',
  modelUrl: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  modelSha256: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
};

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const exists = (p) => access(p).then(() => true, () => false);

async function main() {
  const pkgDir = join(root, 'node_modules', '@mediapipe', 'tasks-vision');
  if (!(await exists(join(pkgDir, 'package.json')))) {
    throw new Error('node_modules/@mediapipe/tasks-vision is missing. Run `npm install` first.');
  }
  const pkg = JSON.parse(await readFile(join(pkgDir, 'package.json'), 'utf8'));
  if (pkg.version !== PINNED.tasksVision) {
    throw new Error(`Expected @mediapipe/tasks-vision ${PINNED.tasksVision}, found ${pkg.version}. Run \`npm ci\`.`);
  }
  const vendor = join(root, 'public', 'vendor');
  await mkdir(join(vendor, 'wasm'), { recursive: true });
  await cp(join(pkgDir, 'vision_bundle.mjs'), join(vendor, 'vision_bundle.mjs'));
  await cp(join(pkgDir, 'wasm'), join(vendor, 'wasm'), { recursive: true });
  await cp(join(pkgDir, 'LICENSE'), join(vendor, 'LICENSE-mediapipe')).catch(() => {});
  console.log(`✓ Copied @mediapipe/tasks-vision ${pkg.version} bundle and WASM to public/vendor`);

  const modelPath = join(vendor, 'pose_landmarker_lite.task');
  if (await exists(modelPath) && sha256(await readFile(modelPath)) === PINNED.modelSha256) {
    console.log('✓ Pose Landmarker Lite model already present and verified');
  } else {
    console.log(`… Downloading ${PINNED.modelUrl}`);
    const res = await fetch(PINNED.modelUrl);
    if (!res.ok) throw new Error(`Model download failed: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = sha256(buf);
    if (got !== PINNED.modelSha256) {
      throw new Error(`Model checksum mismatch (got ${got}). Not saving it.`);
    }
    await writeFile(modelPath, buf);
    console.log('✓ Saved and verified pose_landmarker_lite.task (SHA-256 ok)');
  }
  await writeFile(join(vendor, 'manifest.json'), JSON.stringify({
    tasksVision: pkg.version, model: 'pose_landmarker_lite float16 v1', modelSha256: PINNED.modelSha256,
  }, null, 2));
  console.log('Setup complete. Run `npm start`.');
}

main().catch((e) => { console.error('✗ Setup failed:', e.message); process.exit(1); });
