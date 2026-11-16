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
import { line } from './lines.js';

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
  zoom = THREE.MathUtils.clamp(Number(settings.zoom) || 1, 0.5, 1.4);
  frameInterval = settings.lowPower ? 1 / 30 : 0;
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
    host.modelStatus({ ok: true, label: next.label, kind: next.kind });
    if (announce) brain.say(line('model'));
    if (spec && !next.humanoid) toast('No humanoid skeleton found — showing the model with simple motion only.', false, 6000);
  } catch (err) {
    console.error('[pet] model failed to load', err);
    if (token !== loadToken) return;
    host.modelStatus({ ok: false, error: String(err && err.message ? err.message : err) });
    toast(`Could not load ${spec && spec.name ? spec.name : 'model'}: ${err && err.message ? err.message : err}`, true, 8000);
    if (!avatar || spec) {
      useAvatar(await loadAvatar(null));
      brain.say(line('modelError'), { force: true });
    }
  }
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
  if (!MODEL_EXTENSIONS.includes(ext)) {
    toast(`"${file.name}" is not a supported model (${MODEL_EXTENSIONS.join(', ')}).`, true);
    return;
  }
  host.dropFile(file);
});

// ---- host events ----------------------------------------------------------

host.onTick((tick) => brain.tick(tick));

host.onCommand((cmd) => {
  if (cmd.type === 'model') {
    setModel(cmd.model);
  } else if (cmd.type === 'settings') {
    if (cmd.bounds && (cmd.bounds.width !== stage.width || cmd.bounds.height !== stage.height)) {
      brain.resized(cmd.bounds);
      layout(cmd.bounds);
    }
    applySettings(cmd.settings);
  } else if (cmd.type === 'action') {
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
    // low-power mode: skip display frames until 1/30 s has accumulated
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
  await setModel(init.model, false);
  applySettings(settings);
  if (init.fresh !== false) brain.pos.y = Math.min(brain.pos.y, brain.groundY);
  frame();
  setTimeout(() => brain.greet(), 700);
}

// test / automation hook
window.__pet = { brain, animator, stage, host, get avatar() { return avatar; }, setModel };

start();
