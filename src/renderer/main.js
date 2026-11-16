// Renderer entry point: wires the host window, stage, avatar, animator and
// brain together and runs the frame loop.
import * as THREE from 'three';
import { Stage } from './stage.js';
import { Animator } from './animator.js';
import { Brain } from './brain.js';
import { Bubble } from './bubble.js';
import { Props } from './props.js';
import { createHost } from './host.js';
import { loadAvatar, MODEL_EXTENSIONS } from './avatars/index.js';
import { line, setVoice } from './lines.js';
import { characterFor } from './characters.js';

const canvas = document.getElementById('stage');
const toastEl = document.getElementById('toast');
const dropHint = document.getElementById('drop-hint');

const host = createHost();
const stage = new Stage(canvas);
const animator = new Animator();
const bubble = new Bubble(document.getElementById('bubble'));
const props = new Props(stage.scene);
const brain = new Brain({ host, animator, bubble });

let avatar = null;
let settings = {};
let spawn = 1; // 0 → 1 materialise animation
let zoom = 1; // user scale for models whose bounding box misjudges their height
let frameInterval = 0; // seconds between frames; 0 = every display frame
let paused = false;
let carry = 0;
let loadToken = 0;
let interactive = null;
let pointerInside = false;
let lastStroke = null;
const headWorld = new THREE.Vector3();
// .vmd motion ("Dance"): what to load for each new model, and its soundtrack
let motionSpec = null;
let motionInfo = null;
let motionToken = 0;
let motionAudio = null;
let character = characterFor('', 'builtin');
let dancing = false; // a motion is playing (a dance or an idle clip)
let playingSlot = null;
let danceWithSound = false;
let idleSpecs = []; // idle clips from the motion library, played on her own
let clipInfo = null;
let clipToken = 0;

function toast(text, isError = false, ms = 4200) {
  toastEl.textContent = text;
  toastEl.classList.toggle('error', isError);
  toastEl.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { toastEl.hidden = true; }, ms);
}

function applySettings(next) {
  settings = { ...settings, ...next };
  bubble.enabled = settings.chatter !== false;
  if (!bubble.enabled) bubble.hide();
  stage.outlineEnabled = settings.outline !== false && (!avatar || avatar.wantsOutline);
  stage.hologram = Boolean(settings.hologram);
  stage.emitter.visible = stage.hologram;
  zoom = THREE.MathUtils.clamp(Number(settings.zoom) || 1, 0.4, 2.2);
  // 60 fps unless asked otherwise: on a 120 Hz display, drawing every frame
  // doubles the cost of a pet that is on screen all day
  const fps = settings.lowPower ? 30 : (settings.fps === undefined ? 60 : Number(settings.fps) || 0);
  frameInterval = fps > 0 ? 1 / fps : 0;
  if (avatar) avatar.setOptions({ physics: settings.physics !== false });
  brain.configure({ settings, ppu: stage.pixelsPerUnit * zoom });
}

function layout(bounds) {
  stage.resize(bounds.width, bounds.height);
  brain.configure({ ppu: stage.pixelsPerUnit * zoom });
}

function useAvatar(next) {
  if (avatar) {
    stage.scene.remove(avatar.root);
    avatar.dispose();
  }
  avatar = next;
  // who is this? Her own moves, voice and colours sit on top of the neutral ones
  character = characterFor(next.label, next.kind);
  setVoice(character.voice);
  brain.character = character;
  for (const [key, value] of Object.entries(character.theme)) document.documentElement.style.setProperty(`--${key}`, value);
  motionInfo = null;
  clipInfo = null;
  brain.danceDuration = 0;
  brain.clipDuration = 0;
  stage.setLighting(avatar.lighting);
  stage.scene.add(avatar.root);
  spawn = 0;
  brain.configure({ metrics: avatar.metrics });
  applySettings({});
}

async function setModel(spec, announce = true) {
  const token = ++loadToken;
  if (spec) toast(`Loading ${spec.name || 'model'}…`, false, 60000);
  try {
    const next = await loadAvatar(spec);
    if (token !== loadToken) { next.dispose(); return; }
    useAvatar(next);
    toastEl.hidden = true;
    reportExtent();
    if (announce) brain.say(line('model'));
    if (motionSpec) setMotion(motionSpec, false);
    queueIdleClip();
    if (spec && !next.humanoid) toast('No humanoid skeleton found — showing the model with simple motion only.', false, 6000);
    if (next.missingFiles) {
      next.missingFiles.then((files) => {
        if (!files.length || avatar !== next) return;
        const shown = files.slice(0, 3).join(', ') + (files.length > 3 ? '…' : '');
        console.warn('[pet] model files not found:', files.join(', '));
        toast(`${files.length} texture${files.length > 1 ? 's' : ''} missing (${shown}). Keep the model in its original folder with the original file names.`, true, 12000);
      });
    }
  } catch (err) {
    console.error('[pet] model failed to load', err);
    if (token !== loadToken) return;
    host.modelStatus({ ok: false, error: String(err && err.message ? err.message : err) });
    toast(`Could not load ${spec && spec.name ? spec.name : 'model'}: ${err && err.message ? err.message : err}`, true, 8000);
    if (!avatar || spec) {
      useAvatar(await loadAvatar(null));
      reportExtent(); // tell the menu who is on screen now
      brain.say(line('modelError'), { force: true });
    }
  }
}

// ---- motions ----------------------------------------------------------------

function reportExtent() {
  if (!avatar) return;
  // while dancing the body travels: ask for a window wide enough for that too
  const info = playingSlot === 'clip' ? clipInfo : motionInfo;
  const half = dancing && info ? Math.max(avatar.halfWidth, 0.62) + info.reach : avatar.halfWidth;
  host.modelStatus({
    ok: true, label: avatar.label, kind: avatar.kind, halfWidth: half,
    character: { id: character.id, name: character.name, moves: character.moves },
  });
}

async function setMotion(spec, play) {
  const token = ++motionToken;
  motionSpec = spec;
  if (motionAudio) { motionAudio.pause(); motionAudio = null; }
  if (!spec) {
    motionInfo = null;
    brain.danceDuration = 0;
    return;
  }
  if (!avatar || !avatar.loadMotion) {
    if (play) toast('Motions (.vmd) are made for MMD skeletons — load a .pmx / .pmd model to dance.', true, 7000);
    return;
  }
  const target = avatar;
  if (play) toast(`Loading ${spec.name || 'motion'}…`, false, 60000);
  try {
    const info = await target.loadMotion(spec.url);
    if (token !== motionToken || target !== avatar) return;
    motionInfo = info;
    brain.danceDuration = info.duration;
    if (spec.audio) {
      motionAudio = new Audio(spec.audio);
      motionAudio.preload = 'auto';
      motionAudio.volume = 0.7;
    }
    if (play) {
      toastEl.hidden = true;
      danceWithSound = true;
      if (brain.state === 'dance') brain.enter('idle', { fade: 0 });
      dancing = false; // so the new soundtrack starts with the new dance
      brain.act('dance');
      if (brain.state === 'dance' && Math.random() < 0.5) brain.say(line('dance'));
      if (brain.state !== 'dance') toast('She is busy — try again once she is back on her feet.', false, 4000);
    }
  } catch (err) {
    if (token !== motionToken || target !== avatar) return; // superseded: nothing to report
    console.error('[pet] motion failed to load', err);
    motionInfo = null;
    brain.danceDuration = 0;
    if (play) toast(`Could not use ${spec.name || 'the motion'}: ${err && err.message ? err.message : err}`, true, 8000);
  }
}

// Load one of the library's idle clips for this model, ready for the brain to
// use; a different one is lined up each time one has been played.
async function queueIdleClip() {
  const token = ++clipToken;
  clipInfo = null;
  brain.clipDuration = 0;
  if (!idleSpecs.length || !avatar || !avatar.loadMotion) return;
  const target = avatar;
  const spec = idleSpecs[Math.floor(Math.random() * idleSpecs.length)];
  try {
    const info = await target.loadMotion(spec.url, 'clip');
    if (token !== clipToken || target !== avatar) return;
    clipInfo = info;
    brain.clipDuration = info.duration;
  } catch (err) {
    if (token === clipToken && target === avatar) console.warn(`[pet] idle clip ${spec.name} skipped:`, err && err.message ? err.message : err);
  }
}

// Called every frame; starts / stops the soundtrack and resizes for the motion.
function trackDance() {
  const slot = brain.state === 'dance' || brain.state === 'clip' ? brain.state : null;
  const has = Boolean(slot && avatar.hasMotion && avatar.hasMotion(slot));
  if (slot && !has) brain.enter('idle'); // nothing to play
  const now = has;
  const finishedClip = playingSlot === 'clip' && (!now || slot !== 'clip');
  if (now !== dancing || (now && slot !== playingSlot)) {
    dancing = now;
    playingSlot = now ? slot : null;
    reportExtent();
    if (motionAudio) {
      if (dancing && playingSlot === 'dance' && danceWithSound && settings.motionSound !== false) {
        motionAudio.currentTime = 0;
        motionAudio.play().catch(() => {});
      } else {
        motionAudio.pause();
      }
    }
    if (!dancing || playingSlot !== 'dance') danceWithSound = false;
    if (finishedClip && idleSpecs.length > 1) queueIdleClip();
  }
  if (dancing && playingSlot === 'dance' && motionAudio && !motionAudio.paused) {
    if (settings.motionSound === false) motionAudio.pause();
    // the animation clock is the master; pull the music back if it drifts
    else if (Math.abs(motionAudio.currentTime - brain.stateTime) > 0.15 && brain.stateTime < motionAudio.duration) motionAudio.currentTime = brain.stateTime;
  }
  if (avatar.setMotionTime) avatar.setMotionTime(dancing ? brain.stateTime : -1, playingSlot || 'dance');
}

// ---- pointer --------------------------------------------------------------

function setInteractive(on) {
  if (on === interactive) return;
  interactive = on;
  host.setInteractive(on);
}

canvas.addEventListener('pointerenter', () => { pointerInside = true; });
canvas.addEventListener('pointerleave', () => {
  pointerInside = false;
  lastStroke = null;
  if (!brain.drag) setInteractive(false);
});

canvas.addEventListener('pointermove', (e) => {
  pointerInside = true;
  const screen = host.pointerToScreen(e);
  brain.pointerMove(screen);
  if (!brain.drag && stage.probe.alpha > 16) {
    if (lastStroke) brain.stroke(Math.hypot(screen.x - lastStroke.x, screen.y - lastStroke.y));
    lastStroke = screen;
  } else {
    lastStroke = null;
  }
});

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || stage.probe.alpha <= 16) return;
  canvas.setPointerCapture(e.pointerId);
  brain.pointerDown(host.pointerToScreen(e));
});

const release = (e) => {
  if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  brain.pointerUp();
};
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (stage.probe.alpha > 16 || !host.isElectron) host.showMenu();
});

// drag a model file onto the pet to swap it
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropHint.hidden = false;
});
window.addEventListener('dragleave', () => { dropHint.hidden = true; });
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dropHint.hidden = true;
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (!file) return;
  const ext = file.name.split('.').pop().toLowerCase();
  if (!MODEL_EXTENSIONS.includes(ext) && ext !== 'vmd') {
    toast(`"${file.name}" is not a model (${MODEL_EXTENSIONS.join(', ')}) or a motion (vmd).`, true);
    return;
  }
  host.dropFile(file);
});

// ---- host events ----------------------------------------------------------

host.onTick((tick) => brain.tick(tick));

host.onCommand((cmd) => {
  if (cmd.type === 'model') {
    setModel(cmd.model);
  } else if (cmd.type === 'motion') {
    setMotion(cmd.motion, Boolean(cmd.play));
  } else if (cmd.type === 'idle-motions') {
    idleSpecs = Array.isArray(cmd.motions) ? cmd.motions : [];
    queueIdleClip();
  } else if (cmd.type === 'settings') {
    if (cmd.bounds && (cmd.bounds.width !== stage.width || cmd.bounds.height !== stage.height)) {
      brain.resized(cmd.bounds);
      layout(cmd.bounds);
    }
    applySettings(cmd.settings);
  } else if (cmd.type === 'action') {
    if (cmd.name === 'dance') {
      if (!motionInfo) toast(avatar && avatar.loadMotion ? 'No motion yet — pick a .vmd under Dance in the menu, or drop one on her.' : 'Dancing needs an MMD (.pmx / .pmd) model and a .vmd motion.', false, 6000);
      danceWithSound = true;
    }
    brain.act(cmd.name);
  } else if (cmd.type === 'reset-position') {
    brain.resetPosition();
  } else if (cmd.type === 'pause') {
    paused = Boolean(cmd.paused);
  }
});

// ---- frame loop -----------------------------------------------------------

const clock = new THREE.Clock();
const easeOutBack = (t) => { const c = 1.9; const u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; };

function frame() {
  requestAnimationFrame(frame);
  if (paused || !avatar) { clock.getDelta(); return; }
  if (frameInterval > 0) {
    // frame-rate cap: skip display frames until one interval has accumulated
    carry += clock.getDelta();
    if (carry < frameInterval - 0.002) return;
  } else {
    carry = clock.getDelta();
  }
  const dt = Math.min(carry, 0.05);
  carry = 0;

  brain.update(dt);
  const pose = animator.update(dt, brain.ctx);
  if (brain.joyBoost > 0 && pose.expr.sleepy < 0.5) pose.expr.joy = Math.max(pose.expr.joy, Math.min(1, brain.joyBoost * 2));

  trackDance();
  avatar.yaw = brain.yaw;
  avatar.setYaw(brain.yaw);
  avatar.applyPose(pose);
  if (avatar.setMotion) avatar.setMotion(brain.motion.x, brain.motion.y);
  avatar.setLookTarget(brain.lookPoint);

  // materialise: pop up out of the floor with a little overshoot
  if (spawn < 1) {
    spawn = Math.min(1, spawn + dt / 0.55);
    const s = easeOutBack(spawn);
    avatar.root.scale.set(1 + (1 - s) * 0.35, Math.max(0.001, s), 1 + (1 - s) * 0.35).multiplyScalar(zoom);
  } else if (avatar.root.scale.y !== zoom) {
    avatar.root.scale.setScalar(zoom);
  }

  avatar.update(dt);
  props.update(avatar, animator.layers, animator.T);

  // shadow shrinks while airborne
  const air = brain.onGround ? Math.max(0, pose.hips.y) * 3 : 1;
  stage.shadow.material.opacity = 0.55 * Math.max(0, 1 - air);
  stage.shadow.visible = brain.state !== 'drag' && !stage.hologram;
  if (stage.hologram) {
    const pulse = 1 + 0.06 * Math.sin(animator.T * 5);
    stage.emitter.scale.setScalar(pulse * zoom);
    stage.emitter.material.opacity = brain.onGround ? 0.9 : 0.25;
  }

  if (avatar.boneWorldPosition('head', headWorld)) headWorld.y += (1 - avatar.metrics.headY) * 0.95 * zoom;
  else headWorld.set(0, (1 + pose.hips.y) * zoom, 0);
  const top = stage.toScreen(headWorld);
  bubble.anchor(top.x, top.y, stage.width, stage.height);

  // click-through: only the pet's opaque pixels take the mouse
  const cx = brain.cursor.x - brain.pos.x;
  const cy = brain.cursor.y - brain.pos.y;
  const inside = cx >= 0 && cy >= 0 && cx < stage.width && cy < stage.height;
  if (inside) stage.probeAt(cx, cy);
  stage.render();
  if (!inside) stage.probe.alpha = 0;
  setInteractive(Boolean(brain.drag) || (inside && stage.probe.alpha > 16));
}

async function start() {
  const init = await host.init();
  settings = init.settings;
  layout(init.bounds);
  brain.configure({ bounds: init.bounds, workArea: init.workArea, settings });
  motionSpec = init.motion || null;
  idleSpecs = Array.isArray(init.idleMotions) ? init.idleMotions : [];
  await setModel(init.model, false);
  applySettings(settings);
  if (init.fresh !== false) brain.pos.y = Math.min(brain.pos.y, brain.groundY);
  frame();
  setTimeout(() => brain.greet(), 700);
}

// test / automation hook
window.__pet = { brain, animator, stage, host, get avatar() { return avatar; }, get motion() { return motionInfo; }, get clip() { return clipInfo; }, setModel, setMotion,
  setIdleMotions(specs) { idleSpecs = specs; return queueIdleClip(); } };

start();
