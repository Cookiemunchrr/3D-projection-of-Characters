---
name: verify-animation
description: Reproduce, measure and visually check animation problems on the pet (clipping, snapping, feet through the floor, bad transitions, moves that look wrong on a model) in headless Chromium, and verify fixes. Use when the user reports something that looks wrong while she moves or dances, or after changing moves, the animator, avatars, retargeting, IK or motion playback.
---

# Verify animation

Animation bugs are found by **measuring** and **looking**. Do both, before and
after a change, and keep the before / after numbers for the report and for
docs/PROGRESS.md.

## 1. Fixtures

The user's models and motions live in the git-ignored `models/` and
`motions/`. Never commit or upload them. Make a scratch fixtures folder
(APFS clone on macOS costs no space):

```bash
mkdir -p "$SCRATCH/fixtures" && cp -cR models motions "$SCRATCH/fixtures/"
```

For one model only, copy just its folder into `$SCRATCH/fx/models/`.
Fixture paths below are relative to that folder.

If Playwright's own Chromium is missing, set `PET_CHROMIUM` to any Chromium
binary (e.g. an older one under `~/Library/Caches/ms-playwright/`).

## 2. Reproduce and measure

- **Dance transitions / legs:**
  `node test/transition-frames.mjs <fixtures> <model> <motion> out.png` —
  prints ankle gap and ankle speed per frame from idle into the dance and
  writes close-ups at 0 – 1.5 s. A gap near 0 = legs through each other; a
  speed spike in the first 0.4 s = a snap.
- **Any move on a model:**
  `node test/shot.mjs out.png "model=/fixtures/<model>" "bow:1100,sit:1500" <fixtures>`
  renders each move after the given milliseconds, side by side.
- **Other quantities:** copy the pattern in `transition-frames.mjs` — record
  bone positions every animation frame through `window.__pet` (`avatar`,
  `brain`, `animator`), in `avatar.root` space (body heights), then analyse in
  Node. Useful bones on MMD models: `左足首` / `右足首` (ankles), `左ひざ`,
  `左足ＩＫ` (IK target), `センター`, `グルーブ`, `腰`. `avatar.rig.entries`
  holds rest positions of the humanoid bones; `avatar.motions.dance` the
  loaded motion.
- Read rendered images yourself (they are PNGs) — numbers alone miss things.

## 3. Find the cause

Know the pipeline (docs/ARCHITECTURE.md, *MMD motion playback and blending*):
procedural pose → retarget → append rotations; or motion keys → IK → append
rotations → floor contact; then the 0.4 s cross-fade of finished poses; then
physics. Check which stage introduces the problem by printing values right
after each stage. Typical causes seen in this project: IK offsets authored for
another model's proportions, blending before IK, per-bone slerp swinging
limbs through each other mid-fade, waist-cancel grants, physics not reset,
frame-rate-dependent timing. Intermittent failures usually mean the problem
lives in a short window (a fade): sample every frame and repeat runs.

## 4. Verify the fix

1. Re-run the same measurement and image; compare with the numbers from step 2.
2. Run with the fix disabled once to prove the check actually catches it.
3. `npm test` plus the dance checks on every local model:
   `PET_FIXTURES=<fixtures> PET_MOTION="motions/<name>/<name>.vmd" npm test`
   — try a classic IK motion and a baked one if both are available.
4. If the bug was not covered, add a check to `test/smoke.mjs` (see
   `checkDance` for the pattern).
5. Log the cause, the fix and the before / after numbers in docs/PROGRESS.md.
