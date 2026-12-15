// Turns measured numbers into one suggestion. Pure; no DOM.
// Interpretation bands below are Swing Lab heuristics for choosing what to
// show, NOT published standards. They are labelled as such in the UI.

export const SOURCES = {
  grober: { label: 'Grober & Cholewicki, "Towards a Biomechanical Understanding of Tempo in the Golf Swing" (arXiv)', url: 'https://arxiv.org/abs/physics/0611291' },
  groberDigest: { label: 'Golf Digest: Yale professor Robert Grober on swing tempo', url: 'https://www.golfdigest.com/story/yale-professor-robert-grober-golf-swing-tempo-lecture' },
  tpiEarlyExt: { label: 'TPI (mytpi.com): Early Extension swing characteristic', url: 'https://www.mytpi.com/articles/swing/early-extension-swing-characteristic' },
  titleistEarlyExt: { label: 'Titleist instruction: Your Cure for Early Extension (TPI\'s Dave Phillips)', url: 'https://www.titleist.com/instruction/stop-early-extension' },
  tpiSway: { label: 'TPI (mytpi.com): Sway swing characteristic', url: 'https://cdn.site.mytpi.com/improve-my-game/swing-characteristics/sway' },
  psu2d: { label: 'Penn State Golf: Possibilities and Limitations of 2D', url: 'https://golf.psu.edu/biomechanics-of-golf/visual-assessment-3d-data/possibilities-and-limitations-of-2d' },
  titleistFilm: { label: 'Titleist: Online Golf Instruction – How to Film Your Swing', url: 'https://www.titleist.com/teamtitleist/team-titleist/f/golf-tips/54984/online-golf-instruction-how-to-film-your-swing/296770' },
  golfcomFilm: { label: 'GOLF.com: How to film your golf swing perfectly every time', url: 'https://golf.com/news/cheat-sheet-heres-how-to-film-your-golf-swing-perfectly-every-time/' },
  golfwrxCamera: { label: 'GolfWRX: Use proper camera alignment when filming your swing', url: 'https://golfwrx.com/160889/use-the-proper-proper-camera-alignment-when-filming-your-swing/' },
  mediapipe: { label: 'Google AI Edge: Pose Landmarker guide for Web', url: 'https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js' },
};

export const BANDS = Object.freeze({
  tiltChangeDeg: 5,     // |impact - takeaway| above this is called a change
  hipShiftPct: 10,      // |shift| above this % of stance width is called noticeable
  tempoRefDiff: 0.4,    // tempo differs from your reference by more than this
  tempoLow: 2.5, tempoHigh: 3.5, // around the ~3:1 average reported for tour pros
});

const CAVEATS = [
  'Normal motion: posture and hip position change somewhat in every good swing.',
  'Camera perspective: a camera that is not level, not at hand height or not on the hand line changes 2D angles.',
  'Tracking error: the pose model estimates joints; check the drawn points sit on your shoulders and hips.',
];

const fmt = (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : '—');

/**
 * Picks one useful thing. Input:
 * { view, qualityOk, qualityIssues[], tempo, reference, tilt, shift, targetSide, timingFlags[] }
 */
export function buildFeedback(input) {
  const { view, qualityOk, qualityIssues = [], tempo, reference, tilt, shift, targetSide, timingFlags = [] } = input;

  if (!qualityOk) {
    return {
      kind: 'refilm',
      title: 'Refilm or re-mark before drawing conclusions',
      measurement: 'Body measurements are withheld because the quality checks did not pass.',
      evidence: null,
      explanations: qualityIssues,
      cue: null,
      nextCheck: 'Film one full swing with a fixed camera at hand height, good light, normal speed, and head, hands and feet in view. Then mark the three moments again.',
      sources: [SOURCES.titleistFilm, SOURCES.golfcomFilm],
    };
  }

  if (view === 'down-the-line' && tilt) {
    if (tilt.withhold) {
      return {
        kind: 'refilm', title: 'Torso tilt is too uncertain to interpret',
        measurement: `Takeaway ${fmt(tilt.takeaway)}°, near impact ${fmt(tilt.impact)}°.`,
        evidence: ['takeaway', 'impact'], explanations: tilt.reasons,
        cue: null,
        nextCheck: 'Refilm from the same tripod spot in brighter light with your whole body in frame, then re-mark takeaway and impact.',
        sources: [SOURCES.psu2d],
      };
    }
    if (tilt.change <= -BANDS.tiltChangeDeg) {
      return {
        kind: 'tilt', title: 'You appear more upright near impact than at takeaway',
        measurement: `Torso tilt from vertical: ${fmt(tilt.takeaway)}° at takeaway → ${fmt(tilt.impact)}° near impact (change ${fmt(tilt.change)}°).`,
        evidence: ['takeaway', 'impact'],
        explanations: [
          'First check the overlay: are the shoulder and hip points on your body in both frames?',
          'Then check the camera: was it level, at hand height, and on the line through your hands?',
          'If both look right, this can match what TPI calls early extension or loss of posture: the pelvis moving toward the ball and the torso rising.',
          ...CAVEATS,
        ],
        cue: {
          text: 'TPI-style rod cue: at address, stand a rod or alignment stick upright just behind your trail glute. In slow half swings, let the trail glute move back toward that line in the backswing rather than toward the ball.',
          source: SOURCES.titleistEarlyExt,
        },
        nextCheck: 'Film three slow half swings from the same angle. If tilt near impact still drops by more than 5° in most of them, the pattern is more likely real.',
        sources: [SOURCES.tpiEarlyExt, SOURCES.titleistEarlyExt, SOURCES.psu2d],
        heuristic: `Swing Lab calls a change bigger than ${BANDS.tiltChangeDeg}° notable. This is the app's cut-off, not a TPI standard.`,
      };
    }
    if (tilt.change >= BANDS.tiltChangeDeg) {
      return {
        kind: 'tilt', title: 'You appear more bent over near impact than at takeaway',
        measurement: `Torso tilt from vertical: ${fmt(tilt.takeaway)}° at takeaway → ${fmt(tilt.impact)}° near impact (change +${fmt(tilt.change)}°).`,
        evidence: ['takeaway', 'impact'],
        explanations: ['Check the overlay and the camera position first.', ...CAVEATS],
        cue: null,
        nextCheck: 'Film three slow half swings from the same angle and compare. If you have a well-struck swing on video, compare the same two frames.',
        sources: [SOURCES.psu2d],
        heuristic: `Swing Lab calls a change bigger than ${BANDS.tiltChangeDeg}° notable. This is the app's cut-off.`,
      };
    }
  }

  if (view === 'face-on' && shift?.ok && Math.abs(shift.percent) > BANDS.hipShiftPct) {
    if (targetSide !== 'left' && targetSide !== 'right') {
      return {
        kind: 'ask-target', title: 'Which way is the target?',
        measurement: `Hip midpoint moved ${fmt(Math.abs(shift.percent))}% of stance width to the screen ${shift.screenDirection} from takeaway to top.`,
        evidence: ['takeaway', 'top'], explanations: ['Choose whether the target is to the left or right of the screen so the direction can be interpreted.'],
        cue: null, nextCheck: 'Select the target side above.', sources: [],
      };
    }
    const rel = shift.screenDirection === targetSide ? 'toward' : 'away from';
    const base = {
      kind: 'shift',
      measurement: `Hip midpoint moved ${fmt(Math.abs(shift.percent))}% of stance width ${rel} the target (screen ${shift.screenDirection}) from takeaway to top.`,
      evidence: ['takeaway', 'top'],
      explanations: [
        'This is visible movement of the hip points in the picture. It is not a measure of foot pressure or weight.',
        'Some lateral hip movement in the backswing is normal.',
        ...CAVEATS,
      ],
      heuristic: `Swing Lab calls more than ${BANDS.hipShiftPct}% of stance width noticeable. This is the app's cut-off, not a TPI standard.`,
    };
    if (rel === 'away from') {
      return {
        ...base, title: 'Your hips appear to slide away from the target in the backswing',
        cue: {
          text: 'TPI defines a sway as excessive lower-body lateral movement away from the target in the backswing, and links it to limited trail-hip rotation. In slow half swings, feel the trail hip turn back rather than slide sideways.',
          source: SOURCES.tpiSway,
        },
        nextCheck: 'Film three slow half swings face-on from the same spot. Check that the hip shift is smaller and that the feet stay separated in the image.',
        sources: [SOURCES.tpiSway, SOURCES.psu2d],
      };
    }
    return {
      ...base, title: 'Your hips appear to move toward the target in the backswing',
      cue: null,
      nextCheck: 'Compare with a well-struck swing filmed from the same spot before changing anything.',
      sources: [SOURCES.psu2d],
    };
  }

  if (tempo?.ok) {
    const flagNote = timingFlags.length ? ' The timing flags above apply.' : '';
    if (reference && Number.isFinite(reference.ratio) && Math.abs(tempo.ratio - reference.ratio) > BANDS.tempoRefDiff) {
      return {
        kind: 'tempo', title: 'Your tempo differs from your well-struck reference',
        measurement: `Tempo ${fmt(tempo.ratio, 2)}:1 now vs ${fmt(reference.ratio, 2)}:1 on your reference shot.${flagNote}`,
        evidence: ['takeaway', 'top', 'impact'],
        explanations: ['Small mark changes of one frame move tempo; check the sensitivity line.', 'Clips must play at the same real speed to compare.'],
        cue: { text: 'Rehearse slow half swings with a steady count, keeping the ratio between backswing and downswing the same as on your good shot. Grober\'s research found playing pros\' ratios cluster near 3:1, with much more variation among amateurs.', source: SOURCES.grober },
        nextCheck: 'Film three swings and compare each tempo with your reference.',
        sources: [SOURCES.grober, SOURCES.groberDigest],
        heuristic: `Swing Lab calls a difference above ${BANDS.tempoRefDiff} notable. This is the app's cut-off.`,
      };
    }
    if (tempo.ratio < BANDS.tempoLow || tempo.ratio > BANDS.tempoHigh) {
      return {
        kind: 'tempo', title: `Your tempo is ${fmt(tempo.ratio, 2)}:1`,
        measurement: `Backswing ${fmt(tempo.backswing, 3)} s ÷ downswing ${fmt(tempo.downswing, 3)} s = ${fmt(tempo.ratio, 2)}:1 (video time).${flagNote}`,
        evidence: ['takeaway', 'top', 'impact'],
        explanations: ['Research on tour professionals reports ratios clustered near 3:1. That is an average among elite players, not a rule for you.', 'Mark placement by one frame can move this number; check the sensitivity line.'],
        cue: { text: 'Save a well-struck shot as your reference and compare against your own rhythm rather than chasing 3:1.', source: SOURCES.grober },
        nextCheck: 'Film a shot you strike well, save it as reference, then compare.',
        sources: [SOURCES.grober, SOURCES.groberDigest],
      };
    }
  }

  return {
    kind: 'none', title: 'Nothing stands out in this clip',
    measurement: tempo?.ok ? `Tempo ${fmt(tempo.ratio, 2)}:1 (video time).` : 'Tempo unavailable.',
    evidence: ['takeaway', 'top', 'impact'],
    explanations: ['The measured values sit inside Swing Lab\'s bands. That does not grade the swing.'],
    cue: null,
    nextCheck: 'If this was a well-struck shot, save its tempo as your reference.',
    sources: [SOURCES.psu2d],
  };
}
