# Architecture

The pet is an Electron app with two processes. The **main process**
(`electron/`) owns the OS window, tray, menu, settings and files. The
**renderer** (`src/renderer/`, bundled to `dist/renderer/` by esbuild) owns
everything you see: the character, her behavior and the 3D scene. They talk
over a narrow IPC bridge (`electron/preload.cjs`). Constants both sides need
live in `shared/pet-config.cjs`.

The renderer also runs in a plain browser (`npm run web`, the tests), where
`host/web-host.js` simulates the desktop.

## One frame

```
host tick (cursor, work area) ─┐
Agent.update(dt)            feelings drift with time; intents from her mind are carried out
                               ▼
Brain.update(dt)            decides the state (a move), walks / falls / drags the window
   │ moveContext
   ▼
Animator.update(dt)         plays the move's pose function, cross-fades, breathing, blinks, head look,
                            then follow-through springs on spine, head and arms
   │ Pose (normalized humanoid)
   ▼
MotionDirector.update()     picks the .vmd motion and time when the state is a dance / idle clip
   ▼
Avatar.applyPose(pose)      retargets the pose onto the model — or poses the .vmd motion — and
                            cross-fades the *finished* pose whenever the source changes
Avatar.update(dt)           physics (MMD hair / cloth, VRM spring bones)
Props.update / Stage.render draws; the alpha probe makes the window click-through off the pet
```

`PetApp` (`app/pet-app.js`) builds all of these and runs that loop.

## Components (renderer)

| Folder | Responsibility | Depends on |
| --- | --- | --- |
| `app/` | Composition root, frame loop, model loading, command handling (`PetApp`); .vmd playback, soundtrack, idle clips (`MotionDirector`); pointer and drag-and-drop (`PointerInput`); notices (`Toast`). | everything below |
| `agent/` | Her mind (see [AGENT_DESIGN.md](AGENT_DESIGN.md)): `EventBus`, `InnerState` (mood, energy, boredom, affinity), `MemoryStore`, intents and `IntentQueue`, and swappable `Mind`s (`ScriptedMind` offline; `RemoteMind`, which asks the host — in Electron the main process's `CompanionService` — and gets intents back). Pure JavaScript, no three.js; talks to the body only through the `Body` adapter (`app/agent-body.js`). | moves (meanings) via the Body |
| `behavior/` | `Brain`: the state machine — what she does next, habits, clicks, petting, walking, being dragged, falling, facing the cursor. | moves, characters, speech |
| `moves/` | The **move registry** and every shared move. A move = pose function + duration + flags + menu entry. | nothing but `three` |
| `animation/` | `Animator`: plays moves by name, cross-fades, adds breathing, blinking and head look-at; `FollowThrough`: damped rotation springs on the upper body for overlapping action. | moves |
| `characters/` | Who she is: the neutral behavior, and one folder per character (definition, own moves, lines). | moves |
| `avatars/` | The `Avatar` contract and one implementation per model format; `RetargetRig` maps the normalized humanoid onto real skeletons. `mmd/` holds the MMD avatar, .vmd motion, leg chains, physics, append-rotation solver and shading. | `three`, loaders |
| `scene/` | `Stage` (renderer, camera, lights, outline, hologram, alpha probe) and `Props`. | `three` |
| `speech/` | Speech bubble and line selection (neutral voice + the current character's). | — |
| `host/` | The bridge to the window: Electron or the simulated web desktop. | shared config |

Dependencies point downward only: `moves/`, `agent/` and `avatars/` know
nothing about the app, so they can be tested and reused on their own (the
agent and the move registry have Node unit tests in `test/unit/`).

## Key contracts

### The normalized humanoid (`avatars/base.js`)

Every model is driven through one imaginary skeleton: T-pose at rest, one unit
tall with the feet at y = 0, +Z forward, the character's left at +X. A `Pose`
holds a local rotation per bone (`hips`, `spine`, `chest`, `neck`, `head`,
arms, legs), the hips' offset and expression weights. Moves only ever write
`Pose`s; each `Avatar` subclass turns them into its own bones. That is what
makes models swappable.

### Avatar

`applyPose(pose)`, `setYaw(yaw)`, `setLookTarget(point)`,
`setWindowVelocity(vx, vy)`, `boneWorldPosition(name, out)`,
`setOptions({physics})`, `update(dt)`, `dispose()`, plus `metrics`,
`halfWidth`, `lighting`, `kind`, `label`. MMD avatars add `loadMotion`,
`hasMotion`, `setMotionTime`. New formats register a loader in
`avatars/index.js`.

### Moves

See [src/renderer/moves/README.md](../src/renderer/moves/README.md). The brain,
the animator and the menu all read the registry; the "Do" menu is sent from
the renderer to the main process in the model-status message, so adding a
move needs no change in `electron/`.

### Main ↔ renderer

| Direction | Channel | Payload |
| --- | --- | --- |
| renderer → main | `pet:init` (invoke) | returns settings, bounds, work area, first model / motion specs |
| renderer → main | `pet:set-position`, `pet:set-interactive`, `pet:menu`, `pet:save-settings`, `pet:model-path` (dropped file), `pet:model-status` (label, width, move menu), `pet:feelings` (mood and energy in words, for the tray tooltip and menu), `pet:chat-closed` (give the keyboard back), `pet:agent-save` (agent.json) | |
| renderer → main | `pet:agent-load` (invoke) | returns saved agent data or null |
| main → renderer | `pet:tick` (every 50 ms) | cursor, work area, bounds |
| main → renderer | `pet:command` | `{type: 'model' \| 'motion' \| 'idle-motions' \| 'settings' \| 'action' \| 'reset-position' \| 'pause' \| 'chat' (`toggle: true` from the global shortcut) \| 'agent-reset'}` |

Files reach the renderer only through `pet://` URLs; the protocol serves the
bundled renderer and files inside folders the library has handed out. Paths
that could reach the network or a device on Windows (UNC `//server/share`,
`//?/`, `//./`, alternate data streams, `CON` / `NUL` …) are refused before
they are resolved or touched on disk (`isUnsafeRequestPath`).

## Trust boundaries

- **No network from any page.** The pet page's CSP blocks fetch, XHR,
  WebSocket and the like, but not WebRTC. `electron/network-guard.cjs` closes
  the whole default session before any window loads: WebRTC may not use
  non-proxied UDP (`setWebRTCIPHandlingPolicy`), every proxied connection
  (HTTP, WebSocket, WebRTC's TCP) goes to a loopback proxy owned by the main
  process that closes it, loopback included (`<-loopback>`), http(s)/ws(s)
  requests are cancelled in `webRequest`, and permission requests are
  refused. Each layer was shown to be needed: without the WebRTC policy STUN
  and ICE checks leave over UDP, without the proxy TURN and ICE-TCP leave
  over TCP. `test/electron-egress.mjs` counts what reaches loopback UDP / TCP
  listeners from the pet page and from a CSP-less page in the same session.
  The main process's own requests (Node's `fetch`) are not affected.
- **Chats leave only by consent per destination.** `companion-consent.cjs`
  holds the policy: each provider describes its `destination` (provider and
  address), `endpoint` (loopback or network) and `inference` (`remote` or
  `unverified`); no provider counts as local inference, so every destination
  needs an agreement stored in the private `remoteConsents` setting.
- **Privacy commands never reach a mind.** `agent/privacy-commands.js`
  recognizes "forget everything"; the agent carries it out itself, and
  `PetController.forgetEverything` cancels the companion service directly.
- **Untrusted files are bounded before parsing.** `.vmd` files are read with a
  size limit and checked (`avatars/mmd/vmd-check.js`: counts against the file
  size, a 20-minute length limit, finite numbers) before three parses them;
  measuring a motion uses at most 3000 samples. Provider replies are read
  only up to 256 KB and must be a JSON object of the expected shape.

## MMD motion playback and blending

A `.vmd` poses the model's own bones (no retargeting). `MMDMotion.apply(time)`
produces the motion's *finished* pose: keys (smoothed over one 30 fps key),
leg IK, append rotations and floor contact. `MMDAvatar.applyPose` then
cross-fades that finished pose with the previous source's finished pose over
0.4 s.

Three details matter for legs (all in `avatars/mmd/`):

1. **Blend after IK, not before.** Blending the raw keys and then running IK
   at full strength made the legs snap to the motion's foot targets on the
   first frame of a dance, and made a fade-out start from legs that had never
   been through IK.
2. **Feet never meet.** IK foot offsets are absolute model units authored on
   another model's hips; a "feet together" key can put both feet on the same
   spot on a slimmer model. `MMDLegs` (`mmd-legs.js`) keeps the two leg-IK
   targets at least `MIN_FOOT_GAP` × their rest distance apart.
3. **Legs fade in foot space.** Slerping each leg bone's rotation separately
   can swing the feet through each other mid-fade even when both end poses
   are fine. During every cross-fade the feet instead move in a straight
   line from where they were to where the new pose puts them (kept apart),
   and `MMDLegs.solveTo` bends the legs to follow and refreshes the D-bones.

The smoke test (`PET_FIXTURES` + `PET_MOTION`) checks the ankle gap while
fading into and out of a dance (every motion) and throughout IK dances, and
that the legs do not snap when a dance starts. Baked motions key the legs
directly and are not protected mid-dance yet (see PROGRESS.md).

Procedural poses skip the waist-cancel links (`腰キャンセル`), because moves
are authored on a pelvis that carries the legs; motions keep them.
