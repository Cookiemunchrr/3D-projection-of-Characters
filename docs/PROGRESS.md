# Progress ledger

The running record of what is done, what is known to be wrong, and what comes
next. **Update it in the same change as the work** — add to *Log*, move items
between sections, record decisions. Anyone (person or AI assistant) picking
the project up should be able to start from this file and
[ARCHITECTURE.md](ARCHITECTURE.md).

Item format: `- [ ] short title — detail (where)`. Tick (`[x]`) and move to the
log when done.

## Status

- **Version:** 0.1.0, not yet released or open-sourced.
- **Works:** built-in pet, PMX / PMD / VRM / GLB models, procedural moves,
  characters (Silver Wolf, Remielle — recognised in models the user supplies),
  .vmd dances and idle clips with soundtrack, MMD hair / cloth physics, tray
  menu, browser preview, and a companion agent (chat, moods, local memory)
  whose replies come from offline rules, a local Ollama model or Claude
  (opt-in). The model paths are verified against a fake provider only.
- **Runtime:** Electron 45.3.4 (supported; was 33.x until 2026-12-03).
- **Checks:** see the 2026-12-03 (review-fix round 2) log entry for the
  latest run and exactly what was and was not verified. CI (Ubuntu 24.04 / Node 22) checks
  every push to PR #1. `npm run test:pack` refuses to package while a module
  the app needs is untracked (by design), so it must run after a commit.

## Known issues

- [ ] **No live provider call has been verified.** The Anthropic and Ollama
  adapters are tested only against `test/support/fake-provider-server.mjs`.
  In particular the Anthropic request's `output_config.effort` and
  `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`, sent for
  Opus 5.5 and other models that take it) have never met the real API.
  First live check: a real key, `companionMind: anthropic`, one message.
- [ ] Ollama's address and both model names can only be changed in
  `settings.json`; the menu offers the provider, key and consent only.
- [ ] The API-key window (`electron/key-window.cjs`) is not driven by any
  automated test (the Electron test would have to touch the real Keychain);
  the store and the service are unit-tested with a fake `safeStorage`, and
  the consent dialogs through `PetController` with fake dialogs.
- [ ] Replies are not streamed. Request caps (6 a minute, 200 a day) are kept
  in memory and start over when the app restarts; there is no money-based
  budget.
- [ ] **Windows was not run.** The pet:// UNC / device-path refusal is tested
  with Windows path rules (`path.win32`) on macOS only; the real app on real
  Windows has never been started.
- [ ] The egress test observes UDP and TCP to loopback listeners only. DNS
  lookups (for example `<link rel=dns-prefetch>`) and WebRTC's mDNS multicast
  are not observed; with non-proxied UDP disabled WebRTC gathers no host
  candidates (so it should send no mDNS), and every page connection goes to
  the refusing proxy, which resolves nothing, but neither is measured.
- [ ] Remembered facts can still sway a model: the `<pet_memory>` block keeps
  them from breaking the prompt's structure and marks who wrote each, which
  is not a defence against what a note says.
- [ ] Measuring a `.vmd` still runs on the page's thread (it needs the
  model's skeleton); it is capped at 3000 samples and files are checked
  first, but a very large legitimate file (up to 96 MB) still parses
  synchronously when its bytes arrive.

- [ ] **`npm audit`: cross-spawn 7.0.6 (critical, Windows-only command
  injection when spawning .bat files).** Dev-only (eslint,
  @electron/packager → @malept/cross-spawn-promise); not in the packaged app.
  The fix (7.1.x) was published 2026-11-28; take it through an `overrides`
  entry once it is two weeks old (after 2026-12-12). Do not `audit fix --force`.

- [ ] Foot separation is a floor-plane clamp on the IK targets; knees and
  thighs can still touch in deep crossed-leg poses on very slim models
  (`avatars/mmd/mmd-legs.js`, `MIN_FOOT_GAP`).
- [ ] **Baked motions are not protected mid-dance.** They key the leg bones
  directly (no IK), so the foot clamp does not apply. Lunxian's scissor
  cross-step at 0.9 s brings Remielle's ankles to 0.010 body heights for about one
  frame (by design of the dance, but the shins may touch). Fix idea: after a
  baked pose, if the ankles come closer than the minimum, solve the legs with
  `MMDLegs.solveTo` to separated ankle points. The smoke test reports this
  without failing (`info … baked motion: not enforced`).
- [ ] Skirt / coat rigid bodies are not reset when a dance starts, so a very
  fast first move can leave cloth on the wrong side of a leg for a moment
  (`avatars/mmd/mmd-physics.js`).
- [ ] three.js warns that `MMDLoader` / `MMDPhysics` are deprecated (removed
  after r171, the version pinned in `package.json`).
- [ ] Playwright's matching Chromium must be installed for `npm test`
  (`npx playwright install chromium`), or `PET_CHROMIUM` set.
- [ ] **`PET_HIDDEN=1` breaks the walking check on Linux.** The hidden
  window is never shown, and on X11 an unmapped window keeps its position
  after `setBounds`, so "walking moved the window" fails (x stays put); the
  other checks pass. CI runs under xvfb without `PET_HIDDEN`. Fix idea: show
  the window off screen, or at zero opacity, instead of never showing it
  (`electron/pet-window.cjs`).

## Next up

### Review-fix round — resume here (started 2026-12-02)

Driven by an external review: fix in priority order, each with a regression
test that fails first. Rules: no commits / pushes unless asked; temporary
profiles and synthetic sentinels only; no paid or live provider calls in
tests; report mocked vs live coverage separately; no new characters, dance
polish or style cleanup this round; keep `contextIsolation`, `sandbox` on and
`nodeIntegration` off.

- [x] P1.1 safe packaging, P1.2 pet:// canonical boundary, P1.3 reliable
  forget, P1.4 persistence / settings / IPC hardening, Electron 33 → 45.3.4
  (see the 2026-12-03 log).
- [x] P1 verification: committed (321815f), `npm run test:pack` passed with
  the packaged Electron 45 app launching, pushed for CI.
- [x] P2.5 stale motion loads, P2.6 second launch, P2.7 speech lifecycle,
  P2.8 favorite key, P3 minimal companion, P4 fixtures / honest docs /
  licensing (see the 2026-12-03 P2–P4 log).
- [x] Commit P2–P4 (9b1e62f), `npm run test:pack` on it, CI on it: all done
  2026-12-03 (CI success on 9b1e62f).
- [x] Review-fix round 2 (P1 renderer egress / consent per destination /
  typed forget; P2 bounded VMD work, request ids, bounded replies, motion
  audio; P3 licence, json-file, tests and claims; memory prompt boundary;
  Windows paths): see the round 2 log entry. **Not committed** (the user
  asked for no commit); `npm run test:pack` must run after the commit
  (the new `electron/network-guard.cjs` and `companion-consent.cjs` are
  untracked until then).
- [ ] **First live provider check** (see *Known issues*): one real Ollama
  model, then one Anthropic call with the user's own key.
- [ ] Menu fields for the Ollama address / model names; a "what she sends"
  preview next to the consent switch.

**Direction:** an interactive companion agent — see
[AGENT_DESIGN.md](AGENT_DESIGN.md) for the plan and phases.

- [ ] **Agent Phase 0 — body:** mouth shapes for lip-sync, gaze targets.
  (Meaning tags on every move: done.)
- [ ] **Animation follow-ups:** apply the held-glance / stance approach to
  the remaining sine-driven moves (rock, think, kick, laugh); a turn-in-place
  step when she changes facing; feet planting (IK) for the walk on MMD
  models; a viseme-based mouth once text-to-speech lands (Phase 4).
- [ ] **Agent Phase 1 — follow-ups:** a "what she remembers" viewer inside
  the app (today: open `agent.json`); more `react()` rules (a hard drop, being
  woken, late nights) now that `bored` shows the pattern.
- [ ] **Agent Phase 2 — LLM (rest):** persona cards per character, intents
  as tool calls, streamed speech, budget caps, more providers (OpenAI,
  DeepSeek). The first slice (Anthropic + Ollama, keys, consent, lifecycle)
  landed 2026-12-03.

- [ ] **Unit tests** with `node:test` for the pure modules: move registry,
  `pose-kit`, `Library`, `sanitizeMoveMenu`, `SettingsStore`, `fitLine`.
- [ ] **Type checking**: `tsc --checkJs --noEmit` over the JSDoc types, then
  fix what it finds.
- [ ] Open-source housekeeping: CODE_OF_CONDUCT, issue / PR templates, a
  note on model and motion licences (never commit them).

## Clean-up

Older code that passes lint but not yet the review-only rules of the coding
standard.

- [ ] `avatars/chibi.js`, `avatars/gltf.js`, `avatars/rig.js`,
  `scene/stage.js`, `scene/props.js`: short names (`e`, `b`, `c`, `_q`),
  public fields that should be `#private`, magic numbers in geometry code.
- [ ] `behavior/brain.js` exposes its state as public fields (tests poke
  them); move to getters plus a small test API.
- [ ] `scripts/` and `test/` were reformatted only.

## Later (scaling up)

- Motion retargeting: scale IK foot offsets by this model's hip width and leg
  length instead of only clamping; knee / thigh collision; hand IK for props.
- Migrate to the maintained `three-mmd-loader`, then upgrade three.js.
- Character packs loaded from the user's folder (definition + lines as data,
  moves as optional scripts) so characters can be shared without rebuilding.
- Settings window instead of a long tray menu; per-character settings.
- Localized speech lines (a `lines/<locale>.js` per character).
- Several pets at once; pets that notice each other.
- Code signing, auto-update, Windows / Linux test matrix.
- Reduced-motion / low-power mode that also caps physics.

## Decisions

- **2026-12-03 — Provider calls use plain `fetch`, not the Anthropic SDK.**
  The packaged app ships no `node_modules` (packaging check: no
  dependencies), Ollama needs raw HTTP anyway, and both are easy to point at
  a fake server. Revisit if streaming or tool use makes the SDK worth
  packaging.
- **2026-12-03 — Default cloud model `claude-opus-5-5`, effort `low`.** The
  user picks a cheaper model (`claude-haiku-5-5`) in `settings.json`; cost is
  their decision. Ask the user before changing the default.
- **2026-12-03 (round 2) — Consent per destination; no provider is local
  inference.** Replaces the single `cloudConsent` switch (dropped on load,
  not migrated: it was given for "off this computer" and cannot be mapped to
  a destination). A loopback address only says where the endpoint is;
  Ollama may forward to cloud models and anything can listen on loopback, so
  an Ollama server needs an agreement too. Agreements are stored in the
  private `remoteConsents` list; policy in `electron/companion-consent.cjs`.
- **2026-12-03 (round 2) — The renderer's network is closed for the whole
  session, in layers.** CSP alone does not stop WebRTC (measured: STUN / ICE
  UDP and TURN / ICE-TCP left the page). WebRTC policy
  `disable_non_proxied_udp` + a refusing loopback proxy for everything
  (`<-loopback>`) + `webRequest` cancel + permissions refused; both of the
  first two were shown necessary. Checked by observing traffic, not flags.
- **2026-12-03 (round 2) — Privacy commands are handled by the agent, not a
  mind.** "Forget everything" must work whatever mind is in charge and must
  never be sent to a provider.
- **2026-12-03 (round 2) — Untrusted `.vmd` checked before parsing; no
  worker.** Measuring needs the live skeleton, so a worker would mean a
  second copy of the model; instead the file size, counts, length (≤ 20 min)
  and numbers are checked in one pass and measuring is capped at 3000
  samples.
- **2026-12-03 (round 2) — Request caps instead of a money budget.** 6 a
  minute, 200 a day, in memory. The app does not know prices, so a money cap
  would be a guess; counts are exact.
- **2026-12-03 — No plaintext fallback for keys.** Without an OS credential
  store (including Linux's `basic_text` backend) the key is refused with an
  explicit message; Ollama keeps working.
- **2026-12-03 — A new message cancels the reply in progress.** In the
  renderer (turn counter + AbortController → `cancelCompanion`) and in the
  main process (one request at a time), so a slow answer can never land
  after a newer one.
- **2026-12-03 — Reply lines are "held".** A line from a reply stays up for
  its reading time and idle chatter cannot cover it; the next line waits
  (backpressure) and memory records a line only once it is on screen.
- **2026-12-03 — Fact keys are always the normalized form** (`favorite-food`);
  minds write and read keys through `normalizeFactKey`.
- **2026-12-03 — Only the latest motion load may fill an avatar slot.** The
  guard lives in `MMDAvatar.loadMotion` (where the slot is written), not only
  in the director, so any caller is protected; `clearMotion` cancels too.

- **2026-12-03 — Packages hold git-tracked files only, and packaging fails
  if one needs an untracked file.** Including untracked files would ship
  stray local secrets inside allowlisted folders (the pack check plants one
  in `electron/`). `scripts/pack.mjs` checks every local `require` resolves.
- **2026-12-03 — Electron 45.3.4.** Supported majors were 43–45; 45 has the
  longest support. Chosen ≥ 2 weeks after release.
- **2026-12-03 — Software GL (`PET_SOFTWARE_GL`) is Linux-only.** macOS
  Electron 44+ ships only Metal ANGLE; asking for SwiftShader left no WebGL
  at all. Mac test machines use their GPU.
- **2026-12-03 — Only the pet page may use IPC.** Every handler checks
  `event.sender` / `senderFrame` against the pet window's main frame on
  `pet://app/` (`PetWindow.isPetPage`); invokes from elsewhere throw.

- **2026-12-02 — Return focus on macOS by hiding the app for a moment.**
  `blur()` does not hand the keyboard to another app on macOS, and Electron
  exposes no plain "deactivate"; `app.hide()` followed by `showInactive()` on
  the pet does, with the pet staying on screen (checked with `lsappinfo`).
- **2026-12-02 — Test thresholds for motion are per second of animation
  time,** never per frame, so a slow or stalled machine cannot fail them.
- **2026-12-02 — CI runs Electron in its own job, without fixtures.** A slow
  or broken Electron run should not hide lint / unit / browser results, and
  the jobs run in parallel. Models and motions are the user's local files,
  so CI never sees them and the `PET_FIXTURES` dance checks stay local.
- **2026-12-02 — Her proactive remarks obey "Speech bubbles".** No separate
  quiet switch yet: turning bubbles off already means "don't talk at me".
  Phase 3's proactive remarks (perception) may need their own switch.
- **2026-12-02 — The agent decides *when* she speaks up; the mind decides
  *what*.** Timing (threshold, back-off, attention reset) lives in `Agent`, so
  an LLM mind gets the same restraint for free and only writes the line.

- **2026-11-30 — Blend MMD sources after IK.** Cross-fades mix finished poses
  (keys + IK + append rotations); see ARCHITECTURE.md. Alternative considered:
  blending IK target positions and solving once — rejected, it still snaps the
  legs on the first frame because the procedural pose never uses IK.
- **2026-11-30 — Fade legs in foot space.** Per-bone slerp between the idle
  stance and an IK solution swung SW999's feet through each other for a few
  frames mid-fade (intermittent: only when a frame landed in that window).
  During fades the ankles now move on straight lines and leg IK follows.
- **2026-11-30 — Clamp foot distance instead of rescaling IK offsets.** A
  clamp fixes every model / motion pair without knowing the source model's
  proportions. Rescaling is listed under *Later*.
- **2026-11-30 — Procedural poses skip waist-cancel grants.** Moves treat the
  hips bone as a pelvis that carries the legs; with `腰キャンセル` active the
  legs ignored the hips' rotation.
- **2026-11-30 — Moves are a registry.** One definition per move drives the
  brain, the animator and the menu (the renderer sends the menu to the main
  process), so adding a move touches one file.
- **2026-11-30 — Coding standard** = SE-EDU Java standard read for JavaScript,
  enforced by ESLint where possible (docs/CODING_STANDARD.md).
- **2026-11-30 — The agent is a separate, three.js-free component.** It
  reaches the world only through a `Body` adapter and a store, so minds can be
  swapped (scripted → LLM) and everything is unit-testable in Node. Minds
  return intents; they never touch the brain or bubble directly.
- **2026-11-30 — Feelings are computed, not generated.** Mood, energy,
  boredom and affinity change with events and time without any model call;
  a model will read them, not invent them.
- **2026-11-30 — Shared config** in `shared/pet-config.cjs` (CommonJS so
  Electron can require it; esbuild bundles it for the renderer).

## Log

### 2026-12-03 (review-fix round 2, committed, not pushed)

- **P1.1 renderer egress:** WebRTC reached the network from the pet page
  (CSP does not cover it): STUN over UDP and TURN / ICE over TCP left the
  renderer. `electron/network-guard.cjs` now applies three layers to every
  window: WebRTC policy `disable_non_proxied_udp`, a session proxy pointing
  at an app-owned port that refuses every connection (loopback is not
  bypassed), and `webRequest` cancelling http(s)/ws(s); all permission
  requests are denied. `main.cjs` exits if the guard cannot start.
  Regression: `test/electron-egress.mjs` in real Electron (part of
  `npm run test:electron`) tries 18 ways out, from the pet page and a
  CSP-less page in the same session, against loopback UDP/TCP listeners,
  and asserts that WebRTC actually started. Mutation runs: without the
  policy UDP leaks, without the proxy TURN/ICE-TCP leaks.
- **P1.2 consent per destination:** loopback Ollama was exempt from consent,
  but a loopback URL says nothing about where inference runs (it can be a
  proxy or tunnel). `electron/companion-consent.cjs` keys consent by
  `"<provider> <origin+path>"`; providers declare `endpoint` and `inference`
  (`INFERENCE_WITHOUT_CONSENT` is empty). The setting is `remoteConsents`
  (≤ 20 validated entries); the old single `cloudConsent` is dropped on load
  (conservative: one more question, never a silent send). The dialog names
  the URL; the menu has "Allow sending chats to …" to revoke, which cancels
  in-flight requests. README rewritten to match.
- **P1.3 typed forget:** "forget everything" was a ScriptedMind rule, so with
  RemoteMind the request went to the model. `Agent.handleMessage` now
  handles it before any mind (`agent/privacy-commands.js`), cancels the
  outstanding reply, wipes memory and saves; `PetController.forgetEverything`
  cancels the companion before clearing. Tests with the scripted mind, a spy
  mind, RemoteMind and the real `CompanionService` + fake server.
- **P2.4 VMD:** `vmd-check.js` reads `.vmd` files with a byte cap (stream
  cancelled past 96 MiB) and validates counts against remaining bytes, frame
  numbers (≤ 20 min), finite / bounded floats, before three.js parses them;
  duration measuring is capped at 3000 samples; a superseded load skips
  parsing. Still on the main thread (bounded; worker deferred, Known issues).
- **P2.5 request ids:** duplicate active ids are refused; a finished request
  deletes its own entry only. **P2.6 provider bodies:** 256 KB cap
  (content-length precheck, reader cancelled), error bodies discarded unread,
  redirects refused, envelopes validated; in-memory caps 6 / min and
  200 / day (`budget` → "busy" line). **P2.7 dance audio:** `MotionDirector`
  derives the soundtrack from one rule and `suspend()`s on hide / pause.
- **P3.8** LICENSE scope (code only). **P3.9** `json-file.cjs` counts UTF-8
  bytes and cleanup never throws. **P3.10** tests now prove what they claim:
  rename / cleanup failure injection, a rejecting loader, real thinking-line
  cleanup including cancellation (bubble `kind` + `hideIfShowing`), lines
  saved after the save timer, mocked vs live coverage stated in test
  headers; AGENT_DESIGN no longer claims a token budget the code lacks.
- **Investigations:** memory facts carry provenance (`rules` / `model` /
  `unknown`) and go to the model as a delimited block of JSON lines with the
  prompt saying it is data; this limits, not solves, injection (Known
  issues). `protocol.cjs` refused-path check (`isUnsafeRequestPath`) for UNC,
  device namespace, drive-relative, ADS and reserved names, verified with
  `path.win32` semantics only: **not run on real Windows**.
- `test/pack-check.mjs` stops after a refused pack instead of failing again
  on an undefined path.
- **Fail-first (new tests on 9b1e62f):** privacy-forget 3 of 4 failed,
  speech-lifecycle 3 new failed, persistence 5, companion-service 18,
  motion-audio 6 of 7, controller-privacy 5 of 5, protocol-paths 16 of 17
  (the 17th shows the old path resolution produced UNC / device paths);
  vmd-limits could not load (module new). Some of those fail because the
  API is new (injectable dialogs, exported helpers) rather than by
  assertion; the privacy, speech, json-file and body-limit failures are
  assertion-level.
- **Checks (macOS arm64, Electron 45.3.4):** lint clean; unit 202/202;
  `npm test` passed; `PET_HIDDEN=1 npm run test:electron` passed (smoke,
  companion, egress). `npm run test:pack` passed (33 checks, no sentinel
  leaked) on the round-2 commit in this checkout (committed at the user's
  request; not pushed). Not run: real Windows, any live provider, CI.

### 2026-12-03 (review-fix round, P1 commit, P2–P4)

- **P1 closed:** committed as 321815f at the user's request; `npm run
  test:pack` passed (leak checks and the packaged Electron 45 app launching
  with a fresh profile); pushed to PR #1. CI run 47126800990 on 321815f
  passed both jobs on Ubuntu (lint / unit / browser; Electron 45 under xvfb
  with software GL).
- **P2.5 stale motion loads:** an older, slower `.vmd` load finished last and
  replaced the newer one in `MMDAvatar.motions` (the director ignored its
  info but the avatar played it). `loadMotion` now keeps a per-slot request
  number and disposes superseded loads (`isSuperseded` error);
  `clearMotion` empties a slot and cancels; `setDance(null)` uses it.
  Regression: `test/unit/motion-loads.test.mjs` (real `MMDAvatar`, synthetic
  mesh and `.vmd`s served with delays; 4 of 5 failed before the fix).
- **P2.6 second launch:** `handleSecondLaunch` showed a hidden window but left
  the renderer paused, so `--chat` / `--say` / `--do` landed in a frozen page.
  One `#reveal()` path now shows and un-pauses (also used by the chat and the
  Show menu item). Regression: `test/unit/second-launch.test.mjs` (4 of 5
  failed before).
- **P2.7 speech lifecycle:** all lines of a reply were shown in one frame
  (only the last was visible) yet all were recorded as said; idle chatter
  could cover a reply; an older reply arriving late was used. Now: held
  reply lines (`Bubble` `hold` / `isHolding` / `release`), the queue waits
  for `canSay` and caps at 12, a new message interrupts the old reply, a turn
  counter drops stale replies, memory records only lines `say` reports as
  shown. Regression: `test/unit/speech-lifecycle.test.mjs` (real Agent, body
  adapter and Bubble; 5 of 5 failed before).
- **P2.8 favorite key:** the mind stored `favorite food`, memory normalized it
  to `favorite-food`, and the bored remark looked for `favorite ` — so it
  never came up. Regression through `handleMessage` → save → reload → bored
  remark in `test/unit/agent.test.mjs` (failed before); the old unit test's
  injected key was corrected.
- **P3 companion (smallest useful slice):** `RemoteMind` (renderer) →
  `pet:companion-ask` / `pet:companion-cancel` → `CompanionService` (main):
  Anthropic Messages API and Ollama adapters, JSON replies turned into
  intents, a 30 s timeout, one request at a time, cancellation from the
  renderer, short error codes she explains in her own voice. Keys:
  `CredentialStore` over `safeStorage`, refused without a real OS store;
  `KeyWindow` (sandboxed, no page script). Consent: `cloudConsent` set only
  from the menu dialog. Settings: `companionMind` (public), `ollamaUrl`,
  `ollamaModel`, `anthropicModel`, `cloudConsent` (private, validated).
  Tests (mocked providers only): `credential-store` (7), `companion-service`
  (16), `remote-mind` (8, including the full flow through the real service
  to the fake server), and `test/electron-companion.mjs` in the real app
  against a fake Ollama (now part of `npm run test:electron`). Mutation check:
  removing the consent guard fails 2 tests, storing keys unencrypted fails 4.
- **P4:** `docs/FIXTURES.md` (every test asset and its provenance; the repo
  and CI use only assets generated in code); README: *Licensing* section (MIT
  covers the code only, not Silver Wolf, HoYoverse's or any character's
  rights; the built-in stand-in is styled after Silver Wolf), softer claims
  (no "any model", the aplaybox account described rather than vouched for,
  Windows untested), the companion's real status. User-supplied Silver Wolf
  support unchanged.
- New support code: `test/support/synthetic-mmd.mjs`,
  `test/support/fake-provider-server.mjs`.
- **Checks (macOS arm64, Node 26, Electron 45.3.4):** `npm run lint` clean;
  `npm run test:unit` 116/116; `npm test` passed; dance checks with
  `PET_FIXTURES` (scratch copies of the four local MMD models) passed with
  IRIS OUT (IK) and with Lunxian (baked; closest ankle gap 0.010 on the
  Remielle 白 / 黑 models, reported, not enforced — known issue);
  `PET_HIDDEN=1 npm run test:electron` passed (smoke + companion).
  Not run: `npm run test:pack` (refuses while the new P3 files are
  untracked), CI for P2–P4 (not pushed), any live provider.

### 2026-12-03 (review-fix round, P1 — in progress)

- **Packaging (P1.1):** `scripts/pack.mjs` stages only git-tracked
  `electron/`, `shared/`, `assets/`, `LICENSE` plus `dist/renderer` and a
  trimmed package.json; `npm run pack` uses it. `test/pack-check.mjs`
  (`npm run test:pack`) plants sentinel models, motions, music,
  `.claude` settings / worktrees, `.env` and a stray secret in `electron/`,
  packages, unpacks `app.asar`, proves none shipped, then launches the
  packaged app with a fresh profile. New: refuses to package when a module
  needs an untracked file (found because the packaged app hung on Electron's
  "App threw an error" dialog over the untracked `json-file.cjs`).
- **pet:// (P1.2):** canonical paths (`realpathSync.native`) for roots and
  targets, servable-extension allowlist on both the requested and real file,
  identical 403 for missing / refused; CSP `script-src 'self' 'wasm-unsafe-eval'`.
  Electron test covers traversal, encoded traversal, symlinked file / folder
  escapes, aliases (`/var` vs `/private/var`), Unicode names.
- **Forget (P1.3):** agent generation counter drops late replies and queued
  intents; menu reset and "forget everything" share one path, hush the
  bubble and save at once (`test/unit/agent-forget.test.mjs`, 7 tests).
- **Persistence / settings / IPC (P1.4):** `electron/json-file.cjs` (bounded
  reads, atomic writes); `sanitizeAgentData`; settings allowlist with per-key
  validators and a public-key list for the renderer
  (`test/unit/persistence.test.mjs`, 15 tests). `electron/ipc.cjs` refuses
  other senders, ignores out-of-range coordinates and non-model drop paths;
  the Electron test drives a rogue `nodeIntegration` window and bad values
  from the pet page (failed before the fix, passes after).
- **Electron 33 → 45.3.4;** `PET_SOFTWARE_GL` Linux-only; the Electron test
  finds the pet window by its `pet://app/` URL.
- **Checks (macOS):** lint clean; unit 69/69; `npm test` all passed;
  `PET_HIDDEN=1 npm run test:electron` all passed on Electron 45.3.4;
  `npm run test:pack`: packaging and leak checks pass, packaged launch not yet
  verified (blocked on the untracked file, see *Next up*). Not run this round:
  CI on Linux, dance checks with fixtures.

### 2026-12-02 (known issues: focus, fade timing, snap check)

- **Closing the chat box gives the keyboard back** to the app the user was
  in (`pet:chat-closed` → `PetWindow.releaseFocus`). On macOS the menu-bar
  app has to deactivate: `app.hide()` then `showInactive()` on the pet.
  Checked in the real app: Finder in front → `--chat` takes the focus →
  closing returns it to Finder with the pet still visible; without the fix
  Electron kept it.
- **MMD cross-fades are timed in frame time** (`update(dt)`, capped at 0.05 s
  per frame by the app) instead of `performance.now()`, so a stall slows a
  fade down instead of skipping it.
- **The "no leg snap" check measures speed** (ankle-gap change per second of
  animation time, limit 20 rest gaps/s) instead of per-frame steps; smooth
  starts reach 3.5–8.7, the old snap was about 40. A long frame no longer
  looks like a snap.
- ESLint skips `.claude/worktrees/` (other sessions' checkouts inside the
  repo made `npm run lint` report 150 000 errors from their `dist/` and
  `node_modules/`).

### 2026-12-02 (CI)

- **GitHub Actions** (`.github/workflows/ci.yml`) on every pull request,
  on pushes to `main` / `claude/nice-noether-jo5m34`, and by hand. Ubuntu,
  Node 22, npm cache from `setup-node`. Two parallel jobs:
  - *Lint, unit and browser tests:* `npm ci` (with
    `ELECTRON_SKIP_BINARY_DOWNLOAD`, which `ensure-electron.mjs` honors),
    `npm run lint`, `npm run test:unit`, then Playwright's Chromium (cached
    in `~/.cache/ms-playwright`, keyed on the Playwright version; on a hit
    only `install-deps` runs) and `npm test`.
  - *Electron smoke test:* `npm ci` (postinstall runs `ensure-electron.mjs`;
    Electron's download cached in `~/.cache/electron`), Electron's system
    libraries + xvfb from apt, then `xvfb-run -a npm run test:electron`
    with `PET_SOFTWARE_GL=1`.
- Found while replaying the jobs in `ubuntu:24.04` containers (arm64 and
  amd64, Node 22.23.5): Electron needs GTK 3, which
  `playwright install-deps chromium` does not install, so the job lists
  Electron's libraries itself; and `PET_HIDDEN=1` fails the walking check on
  X11 (see *Known issues*), so CI leaves it unset. With both changes all
  checks pass in the containers: lint, 49 unit tests, browser smoke, and all
  10 Electron checks (always-on-top included). Not yet seen on GitHub's
  runners.

### 2026-12-02 (agent Phase 1 follow-ups)

- **She speaks up when ignored.** The agent raises a new `bored` event when
  boredom reaches 0.75, she is awake and free, and speech bubbles are on;
  `ScriptedMind.react` answers with a `chatBored` line (by name when she
  knows it) or asks about one of the user's favorites, and a sleepy pet only
  stretches. First remark ≥ 10 min after start-up or the last attention;
  the gap then doubles up to an hour (details in AGENT_DESIGN.md). New
  lines for the neutral voice, Silver Wolf and Remielle.
- **Chat shortcut:** `CommandOrControl+Alt+Shift+T` opens / closes the chat
  box from anywhere (Electron `globalShortcut`, shown on the menu item; the
  browser preview matches it on the page). Configurable as `chatShortcut`
  in `settings.json`, `''` turns it off; a taken or invalid accelerator is
  skipped with a warning.
- **Mood in the tray:** the renderer reports mood and energy in words
  (`pet:feelings`, when they change, checked every 2 s); the tray tooltip
  reads "… · feeling cheerful and awake" and the menu shows it under the
  model name.
- Tests: 7 unit tests (timing, backoff, attention reset, quiet / asleep /
  busy, favorites, sleepy); smoke checks for the shortcut, the bored remark
  and the feelings report; Electron check for the chat toggle (and logs
  whether the global shortcut registered).

### 2026-11-30 (animation pass: "make it a real character")

Watched the running app (screen captures of idle, wave, walk) — it looked
like a mannequin: arms dead straight, symmetric stance, frozen head, one
joint moving at a time, sine-wave motion. Changes:

- **Follow-through springs** (`animation/follow-through.js`): spine, chest,
  neck, head, arms and hands chase the pose through damped rotation springs
  (stiffer at the core, looser at the hands), giving overlap and settle to
  every move and transition. Legs untouched so feet stay planted.
- **Idle with life:** contrapposto stance (pelvis tilt, free knee bent and
  turned out, shoulders countering) with the weight held 5–13 s then shifted;
  relaxed arms with soft elbows; quick glances held for seconds instead of a
  sine drift; breathing that lifts chest and shoulders; idle arm stances that
  change every 9–22 s, per character (`idleStances`: Silver Wolf favors a
  hand on the hip, Remielle hands clasped).
- **Walk rewritten:** pelvis swing and drop, counter-rotating shoulders,
  bigger arm swing with elbow bend, knee folding on the swing leg, head steady.
- **Wave rewritten:** whole body — bounce in, lean, head tilt, a friendly
  mid-height wave with the hand trailing the forearm.
- **Look around** uses held glances (turn, hold, turn) instead of a sweep.
- **Talking mouth:** her mouth moves in syllable-like beats and her head
  bobs while a line is on screen (`Bubble.isSpeaking`).
- **Eyes follow you on MMD models** (`左目` / `右目` eye bones, eased,
  limited) — verified with close-ups for left / right / up / down.
- `--say="…"` and `--chat` command-line options to talk to the running pet.
- Tests: 7 new unit tests (springs, held values); 42 unit tests total.


### 2026-11-30 (agent core)

- Agent Phase 1 built (see AGENT_DESIGN.md): `src/renderer/agent/` —
  `EventBus`, `InnerState` (mood, energy, boredom, affinity; drift with time
  and events), `MemoryStore` (capped episodes + facts), intents with
  validation and an `IntentQueue` that waits for the body and drops stale
  intents, the `Mind` contract and an offline `ScriptedMind` (names, notes,
  favorites, recall, forget, feelings, move requests, small talk).
- The brain reports events to the agent and her feelings weight her habits
  (tired → naps, bored → looks around); very low energy droops her eyelids.
- **Talk to her…** menu item opens a chat box at her feet; replies use her
  voice (`chat…` lines, overridden per character); **Memory** menu shows
  `agent.json` or forgets everything (with a confirmation).
- Memory persists: `agent.json` in user data (Electron, `agent-store.cjs`),
  `localStorage` in the browser preview.
- Moves carry `meanings` tags; `findMovesByMeaning` lets minds ask for body
  language.
- Tests: `npm run test:unit` (35 Node tests: agent core, ScriptedMind, move
  registry); smoke checks for chat, a requested move, mood and memory across
  reloads; Electron check that `agent.json` is written. Package is now ESM
  (`"type": "module"`), Node 22+.

### 2026-11-30

- Fixed legs passing through each other when a dance starts. Three causes:
  (1) IRIS OUT keys "feet together" as ±0.73 units, which on SW999 (feet 0.74
  units from centre) put both ankles on the same spot — leg-IK targets are now
  kept apart; (2) the cross-fade blended raw keys before IK, so the legs
  snapped on the first frame — it now blends finished poses; (3) per-bone
  slerp mid-fade could swing the feet through each other — fades now move the
  feet in foot space (`avatars/mmd/mmd-legs.js`). Verified on SW999: closest
  ankle gap 0.007 → 0.038 body heights, first-frame step 0.056 → 0.012;
  regression checks in `test/smoke.mjs` (fades for every motion, the whole
  dance for IK motions). The mid-fade crossing was intermittent (about 1 run
  in 3): it only showed when a frame landed in that window.
- Procedural poses no longer cancelled by `腰キャンセル` on MMD models.
- Refactor into components: `app/`, `behavior/`, `moves/` (registry),
  `animation/`, `characters/<name>/`, `avatars/mmd/` (avatar, motion,
  physics, grants, shading), `scene/`, `speech/`, `host/`; Electron main split
  into controller, window, menu, library, protocol, settings, IPC.
- Coding standard, ESLint config, `npm run lint` / `lint:fix` / `check`.
- Docs: README developer section, ARCHITECTURE, CODING_STANDARD, this ledger,
  CONTRIBUTING, AGENTS.md; project skills in `.claude/skills/`.
- Playwright added as a dev dependency; `PET_CHROMIUM` override in the test
  harness.

### 2026-11-16

- Motions (.vmd dances, idle clips, soundtrack), characters, new moves, MMD
  physics at a fixed rate, MMD shading, model sizing (commit `a2e1613`).
- First version: desktop pet with swappable models (commit `faeaf83`).
