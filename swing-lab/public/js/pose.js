// MediaPipe Pose Landmarker wrapper. All files are served from this site
// (public/vendor), fetched once by `npm run setup`.
import { FilesetResolver, PoseLandmarker } from '../vendor/vision_bundle.mjs';

const VENDOR = new URL('../vendor/', import.meta.url);
export const MODEL_URL = new URL('pose_landmarker_lite.task', VENDOR).href;
const REQUIRED = ['vision_bundle.mjs', 'wasm/vision_wasm_internal.js', 'wasm/vision_wasm_internal.wasm', 'pose_landmarker_lite.task'];

export async function checkAssets() {
  const missing = [];
  for (const f of REQUIRED) {
    try {
      const r = await fetch(new URL(f, VENDOR), { method: 'HEAD', cache: 'no-store' });
      if (!r.ok) missing.push(f);
    } catch { missing.push(f); }
  }
  if (missing.length) {
    throw new Error(`Pose model files are missing (${missing.join(', ')}). Run "npm run setup" in the swing-lab folder, then reload.`);
  }
}

/** Creates a landmarker in IMAGE mode that reports up to two people. */
export async function createPoseLandmarker() {
  await checkAssets();
  const fileset = await FilesetResolver.forVisionTasks(new URL('wasm', VENDOR).href.replace(/\/$/, ''));
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: 'IMAGE',
    numPoses: 2,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
  });
  try {
    return { landmarker: await PoseLandmarker.createFromOptions(fileset, options('GPU')), delegate: 'GPU' };
  } catch (gpuError) {
    console.warn('GPU delegate unavailable, using CPU', gpuError);
    return { landmarker: await PoseLandmarker.createFromOptions(fileset, options('CPU')), delegate: 'CPU' };
  }
}
