# Motions

`.vmd` files in this folder (or next to a model in `models/`) show up under
**Dance (.vmd motion)** in the pet's menu when running from source. The packaged
app uses its own folder — **Dance → Open motions folder** opens it. You can also
drop a `.vmd` straight onto the pet. Everything here except this file is
git-ignored: motions and music are not redistributed with the project.

```
motions/
  SomeDance/
    SomeDance.vmd
    SomeDance.wav      <- optional soundtrack, played with the motion
  idle/
    stretch.vmd        <- anything in a folder called "idle" is an idle clip
    look-around.vmd
```

- Motions need an **MMD model** (`.pmx` / `.pmd`): a `.vmd` keys MMD bones by
  name. VRM / GLB models and the built-in pet cannot play them (they still get
  every built-in move — see the main README).
- An audio file (`.wav`, `.mp3`, `.ogg`, `.m4a`, `.flac`) in the same folder is
  used as the soundtrack; one with the same name as the motion wins. Turn it off
  with **Play the motion's music**.
- Camera and light tracks are ignored — she dances in her window.
- Click her (or pick anything under **Do**) to stop a motion.

## Idle clips

Motions inside a folder named `idle` (or with `idle` / `待機` / `待机` /
`standby` in the file name) are **idle clips**: instead of waiting to be picked
from the menu, she plays one now and then between her other habits, silently,
and a different one each time. Short loops work best — a stretch, a look
around, shifting weight, fixing her hair. Use **Dance → Rescan idle clips**
after adding files while she is running.

## Where to find motions

Nothing is bundled, and each author sets their own terms — read the ReadMe that
comes with a motion (credit, no re-upload, no commercial use are the usual
ones). Good places to look:

- **模之屋 (aplaybox.com)** — the site the official miHoYo / HoYoverse models
  come from also hosts motions (动作). Free with a login.
- **BowlRoll (bowlroll.net)** — the largest MMD file host; most Japanese
  motion makers publish here. Some downloads need a password that is given in
  the description of the creator's video.
- **Niconico / YouTube / bilibili** — search for `MMD モーション配布`
  ("motion distribution") or `MMD 动作配布`; the download link is in the video
  description.
- **DeviantArt** — search `MMD motion DL`.

Search terms that find idle-style clips rather than full dances:
`待機モーション` (standby motion), `立ちモーション` (standing), `ループモーション`
(looping), `日常モーション` (everyday), `仕草` (gestures), or in Chinese
`待机动作`, `日常动作`.

Mixamo and other FBX / BVH libraries are not read directly. They can be turned
into `.vmd` with Blender and the MMD Tools add-on (import the FBX onto an MMD
armature, then export motion), which is the route to take for a big generic
library.

## Two kinds of motion

- **Classic MMD motions** drive the feet with IK. They play as authored.
- **Baked motions** (exported from another rig, every bone keyed, usually with a
  ReadMe telling you to "disable IK" and "move the グルーブ bone up to the
  waist") carry the whole body's rotation on グルーブ. You do **not** need to
  edit your model: the pet pivots that bone at the waist itself, rescales the
  steps to your model's leg length and keeps her feet on the floor.

All motions are smoothed between their 30 fps keys, so they stay fluid at 60 or
120 fps and do not shake the hair physics. Bones the model does not have (the
original character's hair, skirt …) are skipped; the model's own hair and cloth
physics run as usual.
