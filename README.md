# Silver Wolf LV.999 — 3D desktop pet

A little 3D character that lives on your desktop: she stands on the edge of your
screen, wanders around, plays her handheld, blows bubble gum, "hacks" a holo
panel, naps, follows your cursor with her head, and complains when you pick her
up. The window is transparent, frameless, always on top, and click-through
everywhere except on the pet herself.

![The built-in pet idling, gaming, blowing gum, hacking and jumping](docs/preview.png)

The **model is swappable**. The app ships with a built-in stand-in (a procedural
chibi styled after Silver Wolf LV.999, so it runs with zero downloads) and loads
**PMX / PMD (MMD)**, **VRM** or **GLB / glTF** characters you supply — all
driven by the same animations. Humanoid rigs with recognisable bone names work
best; see *How model swapping works*. No character model is included (see
*Licensing*).

## Run it

Needs [Node.js](https://nodejs.org) 22+.

```bash
npm install
```

```bash
npm start
```

She appears at the bottom-right of your primary screen, with an icon in the
system tray / menu bar.

`npm install` and `npm start` both check that the Electron binary really got
unpacked and repair it if not (`scripts/ensure-electron.mjs`). Electron's own
install step fails silently on some newer Node versions — Node 26 for one —
which otherwise shows up as "Electron failed to install correctly".

| Do this | She does |
| --- | --- |
| Click | Reacts — a wave first, then nods, laughs, shrugs, cheers in turn |
| Double-click | "LEVEL UP!" jump |
| Drag | Dangles; let go and she falls and lands |
| Wiggle the mouse over her | Petting (she may laugh) |
| Right-click (or the tray icon) | Menu |
| Drop a `.pmx` / `.vrm` / `.glb` on her | Swaps the model |
| Drop a `.vmd` on her | Dances to that motion |
| **Talk to her…** in the menu, or **Ctrl+Alt+Shift+T** (**⌘⌥⇧T** on macOS) from anywhere | A chat box opens at her feet — she answers, remembers and reacts; the same keys close it |

Menu: model picker, size, model zoom, actions, dance motions, wander on/off, speech bubbles,
always-on-top, full click-through, toon outline, hair/cloth physics, a
**hologram projection look**, frame rate (30 / 60 fps / display refresh rate),
"bring back to this screen".

<img src="docs/hologram.png" alt="Hologram projection look" width="240">

## Using the real Silver Wolf LV.999 model

The pet recognises a Silver Wolf model you supply yourself (by its file name,
see *Characters*). MMD (`.pmx`) models of Honkai: Star Rail characters,
including **银狼LV.999 (Silver Wolf LV.999)**, have been distributed on
模之屋 (aplaybox) from an account presented as HoYoverse's:
<https://www.aplaybox.com/u/516827875> (free, login required). This project is
not affiliated with HoYoverse or that site; check the account and the terms on
the download page yourself.

1. Download the model there and unzip it — keep the `.pmx` next to its texture folder.
2. Either drop the `.pmx` onto the pet, use **Model → Load model file…**, or put the
   whole folder in the models folder (**Model → Open models folder**) and pick it
   from the menu.

The choice is remembered. The model is sized from what it actually draws —
parts that start hidden and are switched on by a morph (wings, effects) are
ignored — but if she still looks too small or too big (a visible prop can
inflate the bounding box), use **Model zoom** (50 – 200 %). If textures are
missing the pet says which files it could not find.

Models like these come with their own terms — typically non-commercial fan
use and **no redistribution** — so this repository does not contain any, and
`models/` is git-ignored. See [models/README.md](models/README.md) for other sources and formats.

While she is running you can also poke her from a terminal — handy for scripts:

```bash
npx electron . --do=dance
```

`--do=` takes any move by name (`wave`, `sit`, `sleep`, `jump`, `walk`, `dance`,
`stretch`, `think`, `rock`, `peek`, `kick`, `spin`, `nod`, `shrug`, `laugh`,
`cheer`, `clap`, `bow`, and character moves such as `game`, `gum`, `hack`,
`pray`, `curtsy`); `--model=<file>` and `--motion=<file>`
switch the model or dance to a `.vmd`; `--say="hello"` talks to her and
`--chat` opens the chat box.

## Moves

Everything she does on her own is procedural and works on any humanoid model,
whatever the character:

- **Idle:** weight shifting from leg to leg, breathing, a drifting gaze, blinks.
- **Idle variety:** looking around, thinking (hand to chin), rocking on her
  heels, a stretch and yawn, leaning in to peer at the screen, swinging a foot,
  a spin on the spot.
- **Seated:** sitting, napping.
- **Reactions:** wave, nod, shrug, laugh, cheer, clap, bow, jump, landing.

All of that is the **neutral** layer: every character has it, along with every
dance and idle clip from the motion library. It is under **Do** in the menu,
grouped as Reactions and Idle, and reachable with `--do=<name>`.

## Talking to her

**Talk to her…** opens a text box at her feet. She answers in her own voice,
gestures as she talks, does what you ask ("can you spin?"), and remembers what
you tell her ("my name is …", "remember that …", "my favorite game is …") —
across restarts. She also has moods: petting cheers her up, a hard drop
annoys her, late nights tire her out, and how she feels shapes what she does
on her own. Leave her alone for a while and she speaks up (less often the
longer you ignore her — and not at all with speech bubbles off); the tray
tooltip and the top of the menu say how she feels.

The chat shortcut is the `chatShortcut` entry in `settings.json` (an
[Electron accelerator](https://www.electronjs.org/docs/latest/api/accelerator);
`""` turns it off). If another app already holds it, the menu shows no
shortcut and the pet logs a warning.

**Her mind** in the menu chooses who writes her replies:

| Choice | What happens | Asks before sending? |
| --- | --- | --- |
| Offline (built-in rules) — the default | Pattern rules in her own voice; nothing is sent anywhere | — |
| Ollama server | The main process asks the [Ollama](https://ollama.com) server at `ollamaUrl` (default `http://127.0.0.1:11434`, model `ollamaModel`, default `llama3.2`) | Yes, for that address — even on this computer (see below) |
| Claude (Anthropic, cloud) | The main process calls the Anthropic Messages API with `anthropicModel` (default `claude-opus-5-5`; a cheaper model such as `claude-haiku-5-5` can be set in `settings.json`) | Yes, and it needs a key |

**Where the trust boundary is.** Only the offline rules are local by
construction. The app can tell where a model *server* is (a loopback address
is on this computer) but not where it *runs the model*: Ollama can pass a chat
on to a cloud model (its `-cloud` models do), and any program can listen on
`127.0.0.1`. So no provider is treated as local inference, and every
destination — a provider at one address — needs its own agreement. Before the
first chat to a destination she asks, naming the address, and says what goes:
your message, her last few lines of conversation, the facts she remembers about
you and how she feels. The agreement covers that address only; changing
`ollamaUrl` or switching to Claude asks again. **Allow sending chats to …** in
the same menu takes it back for the current destination and returns her to
offline. (An agreement given with the old single "off this computer" switch
is not carried over: she asks again.)

The Anthropic API key is entered in a small window
(**Set Anthropic API key…**) and encrypted with your system's credential store
(Keychain, Windows DPAPI, or a Linux keyring through Electron's `safeStorage`);
if there is no such store the key is refused rather than saved in plain text.
The page that draws her never sees the key and cannot reach the network: its
content-security policy blocks fetch and friends, and because that does not
stop WebRTC, the app also closes the whole session (WebRTC may not use UDP,
every connection goes to a proxy that refuses it, and network requests and
permission prompts are refused); `npm run test:electron` checks this by
counting what actually arrives at loopback listeners.

A new message cancels a reply she is still waiting for, a reply takes at most
30 seconds and is read only up to 256 KB, and she shows a thinking look
meanwhile. Typing "forget everything" (or "forget about me") is carried out
by the app itself, never sent to a model: the reply in progress is cancelled,
waiting lines are dropped, the cleared memory is saved at once and she says so.
To bound cost, at most 6 requests a minute and 200 a day are sent (counted
since the app started; not saved across restarts), with replies capped at
2048 tokens. If the model cannot answer she says why (no key, not reachable,
too slow, too many questions…). Bored remarks and reactions stay offline
either way. Ollama's address and both model names are edited in
`settings.json` for now.

What she remembers is sent as notes in a marked data block, each with who
wrote it (her offline rules, from your words, or the model's own reading).
That keeps a note from breaking out of the block; it does not stop a model
from being swayed by what a note says, so treat a model's notes as its
guesses.

Status: the language-model paths are tested against a fake provider server
(unit tests and the Electron test); no test calls a real provider. See
[docs/AGENT_DESIGN.md](docs/AGENT_DESIGN.md) for where the companion is going.
Everything she remembers stays on your computer in `agent.json` (**Memory →
Show memory file**) and **Memory → Forget everything…** wipes it.

## Characters

On top of the neutral layer a character can have moves, a voice and bubble
colours of its own. The model's file name decides who she is:

| Character | Recognised by | Her own moves | Voice |
| --- | --- | --- | --- |
| Silver Wolf (and the built-in pet) | `silver wolf`, `SW999`, `银狼` | handheld game, bubble gum, holo-panel "hack", unimpressed hand-on-hip | bored gamer-hacker, `LV.999` tag |
| Remielle | `蕾米埃尔`, `Remiel…` | prayer, curtsy (and she spins more) | gentle and a little formal |
| anyone else | — | none: neutral layer only | neutral, friendly |

Her own moves appear under her name at the bottom of **Do**, and she only does
them of her own accord if they are hers. Each character is one folder in
`src/renderer/characters/` (definition, moves, lines) — see
[src/renderer/characters/README.md](src/renderer/characters/README.md) to add one.

## Motions (dance)

MMD models can play `.vmd` motions: put the motion's folder in `motions/`
(or drop the `.vmd` on her, or use **Dance → Load motion file…**) and pick it
under **Dance (.vmd motion)**. An audio file next to the motion is played as
its soundtrack. Motions in a folder called `idle` are instead played on her own
now and then, as extra idle animation. Her own hair and cloth physics keep running, the window widens
for as long as the dance needs it, and a click stops her.

Both classic IK-driven dances and "baked" motions exported from other rigs
work; for the baked kind the pet does the bone adjustment their ReadMe asks
for by itself, so models never need editing. Details in
[motions/README.md](motions/README.md).

## How model swapping works

Every model is wrapped in an `Avatar` that accepts poses on one *normalized
humanoid*: T-pose at rest, 1 unit tall, +Z forward. The animator only ever
talks to that rig.

| Format | How it is driven |
| --- | --- |
| Built-in | Primitive-built skeleton that already is the normalized rig |
| VRM 0.x / 1.0 | `@pixiv/three-vrm` normalized bones, expressions, spring bones, eye look-at |
| PMX / PMD | `MMDLoader` + bone-name mapping (センター, 上半身, 左腕 … plus common Chinese / English renames), A-pose → T-pose correction, append-rotation ("D" bones), morphs (まばたき, 笑い, あ …), ammo.js hair/cloth physics |

MMD models are lit the way MMD lights them (texture colour × toon ramp, one
white light) rather than with the tinted studio rig the built-in pet uses, and
the window grows sideways to fit wide models (wings, big props).

MMD physics is stepped at a fixed rate (at least 60 Hz) whatever the display refresh rate is,
and the model is carried through physics space as its window moves, so hair
and cloth trail behind a walk, swing when she is dragged and fly up in a fall.
| GLB / glTF | Bone-name auto-mapping (Mixamo, VRoid, Unreal/Blender styles) with rest-pose retargeting; non-humanoid files get simple body motion and play their own animation clip |

Props (console, bubble gum, holo panel) are placed from bone world positions, so
they work with any model.

## Develop

```bash
npm run web
```

Opens a browser preview at `http://localhost:5177/` with live rebuild — same
renderer, on a simulated desktop. Add `?model=<url>` to preview a served model.

```bash
npm run check
```

Lints (the project's coding standard, see below), runs the unit tests
(`npm run test:unit`, Node's test runner) and the end-to-end checks
in headless Chromium: clicking, dragging, falling, walking, every move,
model-load fallback. Set `PET_FIXTURES=/path/with/models` to also load every
model in that folder, and `PET_MOTION=<path inside it>.vmd` to dance each MMD
model to that motion — that also checks the legs never pass through each other
and do not snap when a dance starts. `npm run test:electron` drives the real
Electron window, the companion flow against a fake Ollama server, and the
renderer's network isolation (WebRTC included) against loopback listeners. If
Playwright's own Chromium is not installed
(`npx playwright install chromium`), point `PET_CHROMIUM` at any Chromium binary.

GitHub Actions runs the same checks on every pull request and on pushes to the
main branch ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)), on
Ubuntu with Node 22: one job runs `npm run lint`, `npm run test:unit` and
`npm test`; a second runs `npm run test:electron` under `xvfb-run` with
`PET_SOFTWARE_GL=1` (software WebGL; no `PET_HIDDEN`, the virtual display is
already invisible). CI has no models or motions, so the
`PET_FIXTURES` dance checks run only on your machine.

```bash
npm run pack
```

Builds a standalone app for your OS into `release/`.

### Where things are

```
shared/pet-config.cjs     window sizes, settings, file types — shared by both processes
electron/                 main process
  main.cjs                lifecycle and wiring
  pet-controller.cjs      carries out menu / renderer / command-line requests
  pet-window.cjs          the transparent always-on-top window
  menu.cjs                tray + right-click menu
  library.cjs             model / motion discovery, specs for the renderer
  protocol.cjs            pet:// (bundled renderer + allowed model folders)
  network-guard.cjs       keeps every page off the network (WebRTC included)
  companion-service.cjs   her language-model mind: one request at a time, timeout, caps
  companion-consent.cjs   the consent policy: per-destination agreements, endpoint vs. inference
  companion-providers.cjs Anthropic Messages API and Ollama adapters, prompt, bounded replies
  credential-store.cjs    API keys encrypted with safeStorage; key-window.cjs asks for one
  settings-store.cjs  agent-store.cjs (agent.json)  ipc.cjs  preload.cjs
src/renderer/
  main.js                 entry point (+ window.__pet automation hook)
  app/                    PetApp (composition root, frame loop), MotionDirector
                          (.vmd dances / idle clips / soundtrack), PointerInput, ChatInput,
                          the agent's Body adapter, Toast
  agent/                  her mind: event bus, inner state (mood…), memory, intents,
                          minds/ (ScriptedMind offline; RemoteMind asks the main process)
  behavior/brain.js       state machine: what she does, walking / dragging / falling
  moves/                  the move registry and every shared move (one definition each)
  animation/animator.js   plays moves, cross-fades, breathing / blinking / head look
  characters/             who she is: neutral behaviour + one folder per character
  avatars/                Avatar contract (base), retargeting (rig), built-in chibi,
                          VRM / glTF, mmd/ (avatar, .vmd motion, legs, physics, grants, shading)
  scene/                  three.js stage (outline, hologram, alpha probe) and props
  speech/                 speech bubble and the neutral lines
  host/                   Electron bridge, or a simulated desktop in the browser
```

Adding a move is one `defineMove({...})` call — see
[src/renderer/moves/README.md](src/renderer/moves/README.md). Architecture,
the coding standard and the project's plans are in [docs/](docs/):
[ARCHITECTURE.md](docs/ARCHITECTURE.md), [CODING_STANDARD.md](docs/CODING_STANDARD.md),
[PROGRESS.md](docs/PROGRESS.md) (the progress ledger),
[AGENT_DESIGN.md](docs/AGENT_DESIGN.md) (where the companion agent is going). Contributors start at
[CONTRIBUTING.md](CONTRIBUTING.md); AI assistants at [AGENTS.md](AGENTS.md).

## Platform notes

- **Windows / macOS:** per-pixel click-through — only the pet's own pixels take the mouse.
  Tested on macOS (arm64) and in CI on Ubuntu; Windows is not tested.
- **Linux:** needs a compositor for transparency. Electron cannot forward mouse
  events there, so the pet's whole window rectangle takes clicks (use
  *Click-through* in the tray menu to make it fully ignore the mouse).
- three.js is pinned to r171, the last release that includes the MMD loader.

## Licensing

- **The MIT licence ([LICENSE](LICENSE)) covers this repository's source code
  only.** It grants no rights to any character, name, artwork or model.
- **Silver Wolf, Honkai: Star Rail and their names, designs and likenesses are
  © HoYoverse / miHoYo.** This is an unofficial, non-commercial fan project,
  not affiliated with or endorsed by HoYoverse. The built-in stand-in is an
  original procedural model, but it is styled after Silver Wolf; that design
  resemblance is not something the MIT licence can license. The same goes for
  any other character the pet recognises (such as Remielle): its rights stay
  with its owner.
- **Models, motions and music you load are yours to source** and stay under
  their creators' terms. The project ships none, packaging refuses to include
  them, and the tests use only assets generated in code
  ([docs/FIXTURES.md](docs/FIXTURES.md)).
- The dialogue lines are original to this repository. Third-party libraries
  keep their own licences.

## Credits

Built with [three.js](https://threejs.org), [three-vrm](https://github.com/pixiv/three-vrm),
[ammo.js](https://github.com/kripken/ammo.js) and [Electron](https://www.electronjs.org).
