# Models

Anything you put in this folder shows up under **Model** in the pet's menu when
running from source (`npm start`). The packaged app uses its own folder instead —
**Model → Open models folder** opens it. Everything here except this file is
git-ignored: character models are not redistributed with the project.

On first launch, if a model is found here it is used automatically.

## Supported formats

| Format | Notes |
| --- | --- |
| `.pmx`, `.pmd` | MMD models. Keep the file inside its original folder — textures are loaded relative to it. Hair and cloth physics run automatically. |
| `.vrm` | VRM 0.x and 1.0 (VRoid Studio, VRoid Hub, Booth …). Expressions, spring bones and eye tracking work. |
| `.glb`, `.gltf` | Humanoid rigs with recognisable bone names (Mixamo, VRoid export, Unreal / Blender naming) are fully animated; anything else gets simple motion. |

Example layout:

```
models/
  SilverWolf999/
    银狼LV.999.pmx
    tex/…
  some-avatar.vrm
```

## Where to get Silver Wolf LV.999

- **Official MMD model (recommended):** HoYoverse's official 模之屋 account —
  <https://www.aplaybox.com/u/516827875> — look for 【崩坏：星穹铁道】银狼LV.999.
  Free with a login. Terms: non-commercial use, no redistribution, copyright miHoYo.
- **VRM:** there is no official VRM. You can convert the PMX yourself
  (Blender + the MMD Tools / CATS add-ons → VRM add-on), which also lets you
  retouch materials or proportions before loading it here.

Check the terms attached to any model you download; fan re-uploads on other
sites often are not authorised.

## If a model looks wrong

- **Too small / too big:** menu → **Model zoom**, 50 – 200 %. Hidden parts are already
  ignored when the model is measured; a visible prop or floating accessory still counts.
- **White or untextured:** the pet lists the texture files it could not find. Keep the
  model in its original folder; if an unzip tool garbled non-English file names, rename
  the files to the names the pet reports (or re-extract with a tool that handles the
  archive's encoding).
- **Doubled outlines or heavy lines:** turn off **Toon outline**.
- **Hair exploding or jittering:** turn off **Hair / cloth physics**.
- **Doesn't move its limbs:** the skeleton's bone names were not recognised — add
  them to the tables in `src/renderer/avatars/rig.js`.
- **Fails to load:** the pet falls back to the built-in model and shows the error.
