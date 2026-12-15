# Swing Lab

Swing Lab measures one golf swing from your own video, entirely in your browser. You mark three moments (takeaway, top and impact). It decodes those exact frames plus frames about 33 ms either side, runs Google's MediaPipe Pose Landmarker (Lite) on them, and shows:

- **Tempo**: backswing ÷ downswing, in video time, for both views.
- **Torso tilt from vertical** at takeaway vs near impact, for down-the-line clips.
- **Hip shift**, takeaway to top, as a percentage of stance width, for face-on clips.
- **One thing to try**, built from those measurements. It is withheld when the evidence is weak.

Clips and body data never leave the device: the video is opened through a local object URL, and the model and WASM files are served by this folder's own server. Only the tempo numbers you save as a "well-struck reference" are kept, in the browser's localStorage.

## Run it

Requires Node 20+.

```bash
cd swing-lab
npm ci                 # installs @mediapipe/tasks-vision 0.10.35 (pinned, integrity-checked by the lockfile)
npm run setup          # copies its bundle + WASM to public/vendor, downloads pose_landmarker_lite.task
                       # from storage.googleapis.com and verifies its SHA-256
npm start              # → http://localhost:5173/
```

Use Chrome, Edge or Firefox on a desktop or laptop. MP4 needs H.264 support in the browser. WebM (VP8/VP9) works everywhere.

## Test it

```bash
npm test                                  # 22 unit tests (math, quality gates, feedback rules)
node tests/browser/make-fixtures.mjs      # test-only clips → tests/fixtures (needs ffmpeg)
npm run test:browser                      # 16 end-to-end tests in headless Chromium, real detection
```

To check your own clip end to end, with a screenshot of every frame and number:

```bash
node tests/browser/check-clip.mjs ~/swing-dtl.mp4 down-the-line 0.80 1.70 2.00
node tests/browser/check-clip.mjs ~/swing-faceon.mp4 face-on 0.80 1.70 2.00 left
```

Run it again with one mark moved by a frame to see how the numbers change. The page also shows this live: its sensitivity line gives the tempo range for ±1 frame on each mark.

Test fixtures are built from Google's public MediaPipe sample image `pose.jpg`. They live in `tests/fixtures/`, are git-ignored and are never served by the app.

## How the numbers are calculated

| Measure | Formula |
|---|---|
| Backswing | top − takeaway (video timestamps) |
| Downswing | impact − top |
| Tempo | backswing ÷ downswing. Refused if any mark is missing, out of order, or any interval is zero. |
| Torso tilt (down the line) | `atan2(|shoulderMidX − hipMidX|, hipMidY − shoulderMidY)` in degrees, with pixel y pointing down. Median of the frames at each mark, compared takeaway → impact. Withheld if the nearby estimates span more than 10°. |
| Hip shift (face-on) | `(hipMidX_top − hipMidX_takeaway) ÷ ankleSeparation_takeaway × 100`. The direction is reported as screen left or right, and as toward or away from the target once you say which side the target is on. |

Normalized landmarks are converted to pixels with the decoded frame's own `videoWidth` and `videoHeight`.

## Quality thresholds (`public/js/quality.js`)

| Check | Threshold |
|---|---|
| Nose, both shoulders, hips and ankles visible and inside the frame | visibility ≥ 0.60 at each mark **and** at least one of its ±33 ms frames |
| One golfer | Up to 2 poses are detected. A second pose whose core (shoulders and hips) median visibility is ≥ 0.60 and whose height is ≥ 25% of the golfer's means "more than one person". |
| Subject size | nose to ankles ≥ 30% of frame height |
| Hands at top | the higher wrist is no more than 0.25 torso lengths below the shoulder line, and has risen ≥ 0.5 torso lengths since takeaway |
| Hands at impact | the higher wrist is ≥ 0.5 torso lengths below the shoulder line, and has dropped ≥ 0.5 torso lengths since the top |
| View fits | shoulder width ÷ torso length < 0.45 means down the line, > 0.60 means face-on, and anything between is "unclear, refilm" |
| Face-on feet | ankle separation ≥ 0.6 × shoulder width and ≥ 3% of frame width |
| Camera steady | the ankle midpoint moves ≤ 8% of body height from takeaway to impact. The mean grey difference outside the golfer's box (widened 60% for the club) must be ≤ 12/255. |
| Not a still clip | the takeaway, top and impact frames must not be practically identical (mean grey difference ≥ 1/255) |
| Constant speed | Frame intervals are sampled with `requestVideoFrameCallback`. The clip is flagged if > 20% of intervals are more than 25% off the median. Takeaway to impact taking > 3.0 s or < 0.5 s of video is flagged as possible slow motion or a mis-mark. You also confirm both points with checkboxes. |

The view ratios, the 25% second-person size, 30% subject size and the hand and feet limits are my own engineering choices. They are not published standards. Each one has a unit test, so if you change one, update its test and the table above.

The coaching bands in `coach.js` decide which single item to show: tilt change > 5°, hip shift > 10% of stance, tempo more than 0.4 from your reference, or outside 2.5–3.5. These are Swing Lab heuristics and are labelled as such in the UI.

## Sources

- **Filming (camera at hand height, level, fixed; down the line aimed parallel to the target line through the hands; face-on square to the line)**: [Titleist: How to film your swing](https://www.titleist.com/teamtitleist/team-titleist/f/golf-tips/54984/online-golf-instruction-how-to-film-your-swing/296770), [GOLF.com filming cheat sheet](https://golf.com/news/cheat-sheet-heres-how-to-film-your-golf-swing-perfectly-every-time/), [GolfWRX: camera alignment](https://golfwrx.com/160889/use-the-proper-proper-camera-alignment-when-filming-your-swing/), [The Sand Trap: Recording your golf swing](https://thesandtrap.com/b/playing_tips/filming_your_swing)
- **Tempo near 3:1 among playing pros, wider among amateurs**: [Grober & Cholewicki (arXiv)](https://arxiv.org/abs/physics/0611291), [Golf Digest on Grober](https://www.golfdigest.com/story/yale-professor-robert-grober-golf-swing-tempo-lecture)
- **Early extension and loss of posture (down the line), and the rod/trail-glute cue**: [TPI: Early Extension](https://www.mytpi.com/articles/swing/early-extension-swing-characteristic), [Titleist: Your Cure for Early Extension](https://www.titleist.com/instruction/stop-early-extension)
- **Sway (face-on)**: [TPI: Sway](https://cdn.site.mytpi.com/improve-my-game/swing-characteristics/sway)
- **Limits of 2D video**: [Penn State Golf: Possibilities and Limitations of 2D](https://golf.psu.edu/biomechanics-of-golf/visual-assessment-3d-data/possibilities-and-limitations-of-2d)
- **Pose model**: [MediaPipe Pose Landmarker for Web](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js). The API was checked against `vision.d.ts` and the README in the pinned npm package.

## Limitations

- One 2D camera cannot measure clubface, club path, ball flight, speed, 3D rotation, force or foot pressure, and Swing Lab doesn't try.
- Torso tilt and hip shift change with camera height, distance and angle. Compare only clips filmed from the same tripod spot.
- Pose Landmarker Lite estimates joints. Loose clothing, low light and motion blur (especially near impact) reduce accuracy, so always check the overlay.
- Tempo uses video timestamps. With phone slow motion or edited speed, the times are not real times.
- The "Suggest marks" estimate is a simple hand-height heuristic. It is labelled as an estimate and you should check it.
- The thresholds have not yet been calibrated on a set of real golf swings.
