# Silver Wolf LV.999 — 3D desktop pet

A little 3D character that lives on your desktop: she stands on the edge of your
screen, wanders around, plays her handheld, blows bubble gum, "hacks" a holo
panel, naps, follows your cursor with her head, and complains when you pick her
up. The window is transparent, frameless, always on top, and click-through
everywhere except on the pet herself.

![The built-in pet idling, gaming, blowing gum, hacking and jumping](docs/preview.png)

The **model is swappable**. The app ships with a built-in stand-in (a procedural
chibi styled after Silver Wolf LV.999, so it runs with zero downloads) and loads
any **PMX / PMD (MMD)**, **VRM** or **GLB / glTF** character you give it — all
driven by the same animations.

## Run it

Needs [Node.js](https://nodejs.org) 20+.

```bash
npm install
```

```bash
npm start
```

She appears at the bottom-right of your primary screen, with an icon in the
system tray / menu bar.

| Do this | She does |
| --- | --- |
| Click | Waves and says something |
| Double-click | "LEVEL UP!" jump |
| Drag | Dangles; let go and she falls and lands |
| Wiggle the mouse over her | Petting |
| Right-click (or the tray icon) | Menu |
| Drop a `.pmx` / `.vrm` / `.glb` on her | Swaps the model |

Menu: model picker, size, model zoom, actions, wander on/off, speech bubbles,
always-on-top, full click-through, toon outline, hair/cloth physics, a
**hologram projection look**, 30 fps low-power mode, "bring back to this screen".

<img src="docs/hologram.png" alt="Hologram projection look" width="240">

## Using the real Silver Wolf LV.999 model

HoYoverse publishes official MMD (`.pmx`) models of Honkai: Star Rail characters,
including **银狼LV.999 (Silver Wolf LV.999)**, on its official 模之屋 account:
<https://www.aplaybox.com/u/516827875> (free, login required).

1. Download the model there and unzip it — keep the `.pmx` next to its texture folder.
2. Either drop the `.pmx` onto the pet, use **Model → Load model file…**, or put the
   whole folder in the models folder (**Model → Open models folder**) and pick it
   from the menu.

The choice is remembered. If she looks too small or too big (accessories can
inflate a model's bounding box), use **Model zoom**.

The official models are for non-commercial fan use and must **not be
redistributed**, so this repository does not contain them and `models/` is
git-ignored. See [models/README.md](models/README.md) for other sources and formats.

## How model swapping works

Every model is wrapped in an `Avatar` that accepts poses on one *normalized
humanoid*: T-pose at rest, 1 unit tall, +Z forward. The animator only ever
talks to that rig.

| Format | How it is driven |
| --- | --- |
| Built-in | Primitive-built skeleton that already is the normalized rig |
| VRM 0.x / 1.0 | `@pixiv/three-vrm` normalized bones, expressions, spring bones, eye look-at |
| PMX / PMD | `MMDLoader` + bone-name mapping (センター, 上半身, 左腕 …), A-pose → T-pose correction, append-rotation ("D" bones), morphs (まばたき, 笑い, あ …), ammo.js hair/cloth physics |
| GLB / glTF | Bone-name auto-mapping (Mixamo, VRoid, Unreal/Blender styles) with rest-pose retargeting; non-humanoid files get simple body motion and play their own animation clip |

Props (console, bubble gum, holo panel) are placed from bone world positions, so
they work with any model.

## Develop

```bash
npm run web
```

Opens a browser preview at `http://localhost:5177/` with live rebuild — same
renderer, on a fake desktop. Add `?model=<url>` to preview a served model.

```bash
npm test
```

End-to-end checks in headless Chromium (needs Playwright available): clicking,
dragging, falling, walking, every behaviour, model-load fallback. Set
`PET_FIXTURES=/path/to/models` to also load every model in that folder.
`npm run test:electron` drives the real Electron window the same way.

```bash
npm run pack
```

Builds a standalone app for your OS into `release/`.

```
electron/main.cjs      window, tray/menu, settings, pet:// protocol, model discovery
electron/preload.cjs   IPC bridge
src/renderer/
  main.js              frame loop, pointer + click-through, model loading
  brain.js             behaviour state machine, walking / dragging / falling
  animator.js          procedural clips on the normalized humanoid
  stage.js             three.js scene, outline, hologram pass, alpha probe
  props.js  bubble.js  lines.js  host.js
  avatars/             base (contract), rig (retargeting), chibi, gltf (VRM/GLB), mmd
```

Adding a behaviour = one clip function in `animator.js` + one entry in
`GROUND_STATES` in `brain.js` (and a menu line in `electron/main.cjs`).

## Platform notes

- **Windows / macOS:** per-pixel click-through — only the pet's own pixels take the mouse.
- **Linux:** needs a compositor for transparency. Electron cannot forward mouse
  events there, so the pet's whole window rectangle takes clicks (use
  *Click-through* in the tray menu to make it fully ignore the mouse).
- three.js is pinned to r171, the last release that includes the MMD loader.

## Credits

Silver Wolf and Honkai: Star Rail are © HoYoverse / miHoYo. This is an
unofficial, non-commercial fan project; the built-in stand-in model and all
dialogue lines are original to this repository. Code is MIT licensed.
Built with [three.js](https://threejs.org), [three-vrm](https://github.com/pixiv/three-vrm),
[ammo.js](https://github.com/kripken/ammo.js) and [Electron](https://www.electronjs.org).
