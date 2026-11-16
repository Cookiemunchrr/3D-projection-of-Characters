// Procedural animation on the normalized humanoid (see avatars/base.js).
// Conventions: T-pose at rest, +Z forward, character's left = +X, angles in
// degrees. Clips are pure functions that write a Pose; the Animator
// cross-fades between them and layers breathing, blinking and head look-at.
import * as THREE from 'three';
import { Pose } from './avatars/base.js';

const D = Math.PI / 180;
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const clamp = THREE.MathUtils.clamp;
const smooth = (t) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };
// 0 → 1 over `rise`, held for `hold`, back to 0 over `fall` (seconds)
const envelope = (t, rise, hold, fall) => smooth(t / rise) * (1 - smooth((t - rise - hold) / fall));
// slow, never-quite-repeating wander in -1 … 1
const drift = (T, a, b, phase = 0) => Math.sin(T * a + phase) * 0.6 + Math.sin(T * b + phase * 1.7 + 1.3) * 0.4;

function rot(pose, bone, x = 0, y = 0, z = 0) {
  pose.q[bone].setFromEuler(_e.set(x * D, y * D, z * D, 'XYZ'));
}

/**
 * Hanging-arm pose. down: 0 = T-pose, 90 = straight down. fwd swings the arm
 * forward, twist turns the elbow inward, bend flexes the elbow.
 */
function arm(pose, side, { down = 76, fwd = 0, twist = 0, bend = 12 } = {}) {
  const s = side === 'left' ? 1 : -1;
  const q = pose.q[`${side}UpperArm`];
  q.setFromAxisAngle(X, -fwd * D);
  q.multiply(_q.setFromAxisAngle(Z, -s * down * D));
  q.multiply(_q.setFromAxisAngle(X, twist * D));
  pose.q[`${side}LowerArm`].setFromAxisAngle(Y, -s * bend * D);
}

/** Arm lifted in the frontal plane: raise above horizontal, forearm bent up. */
function armRaise(pose, side, raise, forearm, fwd = 0) {
  const s = side === 'left' ? 1 : -1;
  const q = pose.q[`${side}UpperArm`];
  q.setFromAxisAngle(Y, -s * fwd * D);
  q.multiply(_q.setFromAxisAngle(Z, s * raise * D));
  pose.q[`${side}LowerArm`].setFromAxisAngle(Z, s * forearm * D);
}

function leg(pose, side, { fwd = 0, knee = 0, out = 0, foot = 0, turn = 0 } = {}) {
  const s = side === 'left' ? 1 : -1;
  rot(pose, `${side}UpperLeg`, -fwd, s * turn, s * out);
  rot(pose, `${side}LowerLeg`, knee, 0, 0);
  rot(pose, `${side}Foot`, foot, 0, 0);
}

function crouch(pose, m, amount) {
  const a = 52 * amount;
  const b = 104 * amount;
  const drop = m.upperLeg * (1 - Math.cos(a * D)) + m.lowerLeg * (1 - Math.cos((b - a) * D));
  pose.hips.y -= drop;
  for (const side of ['left', 'right']) leg(pose, side, { fwd: a, knee: b, out: 4 * amount, foot: a - b });
  rot(pose, 'spine', 14 * amount, 0, 0);
}

function standBase(pose, c, swayAmount = 1) {
  const sway = Math.sin(c.T * 0.9) * swayAmount;
  // nobody stands square for long: the weight wanders from one leg to the
  // other, the hip on that side rises and the free knee softens
  const shift = drift(c.T, 0.23, 0.11) * swayAmount;
  const onLeft = Math.max(0, shift);
  const onRight = Math.max(0, -shift);
  pose.hips.x = sway * 0.004 + shift * 0.011;
  rot(pose, 'hips', 0, 0, sway * 1.2 + shift * 2.4);
  rot(pose, 'spine', 1.5, 0, -sway * 1.0 - shift * 2.8);
  leg(pose, 'left', { out: 2.5 + onRight * 2.5, fwd: onRight * 5, knee: onRight * 9, foot: -onRight * 4 });
  leg(pose, 'right', { out: 2.5 + onLeft * 2.5, fwd: onLeft * 5, knee: onLeft * 9, foot: -onLeft * 4 });
}

function sitBase(pose, c) {
  const m = c.m;
  const a = 100;
  const butt = Math.max(m.ankleY * 1.25, 0.055);
  const kneeY = butt - Math.cos(a * D) * m.upperLeg;
  const cosShin = clamp((kneeY - m.ankleY) / Math.max(1e-4, m.lowerLeg), -1, 1);
  const shin = Math.acos(cosShin) / D; // shin angle from straight down
  const b = a - shin;
  pose.hips.y = butt - m.legTopY + 0.012;
  pose.hips.z = -0.02;
  // knees together: reads well from the 3/4 view the brain turns us to
  for (const side of ['left', 'right']) leg(pose, side, { fwd: a, knee: b, out: 1, foot: shin * 0.55 });
}

const CLIPS = {
  idle(pose, c) {
    standBase(pose, c);
    const breathe = Math.sin(c.T * 1.8);
    arm(pose, 'left', { down: 76 + breathe, fwd: 2 + drift(c.T, 0.31, 0.17, 1) * 2.5, twist: 12, bend: 14 + drift(c.T, 0.27, 0.13, 2) * 3 });
    arm(pose, 'right', { down: 76 + breathe, fwd: 2 + drift(c.T, 0.29, 0.19, 3) * 2.5, twist: 12, bend: 14 + drift(c.T, 0.25, 0.15, 4) * 3 });
    // the gaze drifts a little even when nothing is going on
    rot(pose, 'head', drift(c.T, 0.21, 0.37, 5) * 2, drift(c.T, 0.17, 0.09, 6) * 5, Math.sin(c.T * 0.5) * 1.5);
    return { look: 1 };
  },

  // weight on one leg, hand on hip — her default "unimpressed" stance
  smug(pose, c) {
    standBase(pose, c, 0.5);
    pose.hips.x = 0.012;
    rot(pose, 'hips', 0, 0, 4);
    rot(pose, 'spine', 1, 0, -5);
    leg(pose, 'left', { out: 1, fwd: -1 });
    leg(pose, 'right', { out: 9, fwd: 6, knee: 10, foot: -4 });
    arm(pose, 'left', { down: 52, fwd: -16, twist: 62, bend: 96 });
    arm(pose, 'right', { down: 78, fwd: 3, twist: 10, bend: 10 });
    rot(pose, 'head', -2, 0, 5);
    pose.expr.smug = 1;
    return { look: 0.8 };
  },

  look(pose, c) {
    standBase(pose, c);
    arm(pose, 'left', { down: 78, fwd: -8, twist: 8, bend: 16 });
    arm(pose, 'right', { down: 78, fwd: -8, twist: 8, bend: 16 });
    const yaw = Math.sin(c.t * 1.1) * 38;
    rot(pose, 'neck', 0, yaw * 0.4, 0);
    rot(pose, 'head', -4, yaw * 0.6, 0);
    rot(pose, 'spine', 1.5, yaw * 0.2, 0);
    return { look: 0 };
  },

  walk(pose, c) {
    const p = c.phase;
    const sin = Math.sin(p);
    const cos = Math.cos(p);
    pose.hips.y = Math.cos(2 * p) * 0.006 - 0.004;
    rot(pose, 'hips', 2, sin * 5, cos * 1.5);
    rot(pose, 'spine', 4, -sin * 5, -cos * 1.2);
    rot(pose, 'chest', 0, -sin * 3, 0);
    leg(pose, 'left', { fwd: sin * 27 + 4, knee: Math.max(0, cos) * 42 + 5, foot: -sin * 8 });
    leg(pose, 'right', { fwd: -sin * 27 + 4, knee: Math.max(0, -cos) * 42 + 5, foot: sin * 8 });
    arm(pose, 'left', { down: 76, fwd: -sin * 24, twist: 10, bend: 18 + Math.max(0, -sin) * 12 });
    arm(pose, 'right', { down: 76, fwd: sin * 24, twist: 10, bend: 18 + Math.max(0, sin) * 12 });
    rot(pose, 'head', -2, 0, cos * 2);
    return { look: 0.25 };
  },

  wave(pose, c) {
    standBase(pose, c, 0.4);
    rot(pose, 'spine', 1, 0, -4);
    arm(pose, 'right', { down: 76, fwd: 2, twist: 12, bend: 14 });
    armRaise(pose, 'left', 28, 72 + Math.sin(c.t * 11) * 24, 8);
    rot(pose, 'head', 0, 0, -6);
    pose.expr.joy = smooth(c.t * 5);
    pose.expr.mouth = 0.5 * pose.expr.joy;
    return { look: 1 };
  },

  sit(pose, c) {
    sitBase(pose, c);
    rot(pose, 'spine', 8, 0, 0);
    rot(pose, 'chest', 4, 0, 0);
    arm(pose, 'left', { down: 70, fwd: 28, twist: 20, bend: 30 });
    arm(pose, 'right', { down: 70, fwd: 28, twist: 20, bend: 30 });
    rot(pose, 'head', -4, 0, Math.sin(c.T * 0.6) * 3);
    return { look: 0.8 };
  },

  // sitting with a handheld console
  game(pose, c) {
    sitBase(pose, c);
    const mash = Math.sin(c.T * 13);
    rot(pose, 'spine', 6, 0, 0);
    rot(pose, 'chest', 3, 0, Math.sin(c.T * 0.7) * 2);
    arm(pose, 'left', { down: 76, fwd: 34, twist: 40, bend: 96 + mash * 1.5 });
    arm(pose, 'right', { down: 76, fwd: 34, twist: 40, bend: 96 - mash * 1.5 });
    rot(pose, 'neck', 4, 0, 0);
    rot(pose, 'head', 8, 0, Math.sin(c.T * 0.45) * 3);
    pose.expr.smug = 0.5;
    return { look: 0.12, console: 1 };
  },

  sleep(pose, c) {
    sitBase(pose, c);
    const breathe = Math.sin(c.T * 1.1);
    rot(pose, 'spine', 8 + breathe * 1.2, 0, 3);
    rot(pose, 'chest', 4 + breathe, 0, 2);
    arm(pose, 'left', { down: 80, fwd: 14, twist: 18, bend: 26 });
    arm(pose, 'right', { down: 80, fwd: 14, twist: 18, bend: 26 });
    rot(pose, 'neck', 8, 0, 4);
    rot(pose, 'head', 14 + breathe * 1.5, 0, 9);
    pose.expr.sleepy = 1;
    return { look: 0, noBlink: true, breathe: 0 };
  },

  // blowing bubble gum
  gum(pose, c) {
    standBase(pose, c, 0.6);
    arm(pose, 'left', { down: 82, fwd: -14, twist: 0, bend: 20 });
    arm(pose, 'right', { down: 82, fwd: -14, twist: 0, bend: 20 });
    rot(pose, 'head', -5, 0, 4);
    pose.expr.mouth = 0.3;
    if (c.pop > 0) { pose.expr.surprised = c.pop; pose.expr.blink = c.pop; }
    return { look: 0.4, gum: c.gum || 0 };
  },

  // "aether editing": gauntlet out, holo panel up
  hack(pose, c) {
    standBase(pose, c, 0.5);
    rot(pose, 'spine', 1, -8, 0);
    arm(pose, 'left', { down: 80, fwd: -6, twist: 10, bend: 14 });
    arm(pose, 'right', { down: 26, fwd: 58, twist: 10, bend: 28 + Math.sin(c.T * 9) * 5 });
    rot(pose, 'rightHand', 0, 0, Math.sin(c.T * 7) * 8);
    rot(pose, 'head', 2, -10, -3);
    pose.expr.smug = 1;
    return { look: 0.15, holo: smooth(c.t * 3) };
  },

  // ---- idle variety --------------------------------------------------------

  // arms overhead, lean back, yawn
  stretch(pose, c) {
    const e = envelope(c.t, 0.9, 1.7, 0.9);
    standBase(pose, c, 1 - e * 0.8);
    pose.hips.y += 0.008 * e;
    rot(pose, 'spine', 1.5 - 9 * e, 0, 0);
    rot(pose, 'chest', -6 * e, 0, 0);
    const wobble = Math.sin(c.t * 2.4) * 4 * e;
    armRaise(pose, 'left', -72 + e * 148 + wobble, e * 16, 4 * e);
    armRaise(pose, 'right', -72 + e * 148 - wobble, e * 16, 4 * e);
    rot(pose, 'head', -9 * e, 0, wobble * 0.5);
    pose.expr.sleepy = e * 0.85;
    pose.expr.mouth = envelope(c.t, 1.1, 0.9, 0.6) * 0.55;
    return { look: 1 - e, noBlink: e > 0.4 };
  },

  // hand to the chin, other arm across the waist
  think(pose, c) {
    standBase(pose, c, 0.5);
    arm(pose, 'right', { down: 82, fwd: 68, twist: 62, bend: 140 });
    arm(pose, 'left', { down: 74, fwd: 20, twist: 78, bend: 92 });
    rot(pose, 'head', 5, 4, -6 + Math.sin(c.T * 0.6) * 2);
    pose.expr.smug = 0.25;
    return { look: 0.35 };
  },

  // hands behind the back, rocking heel to toe and looking around
  rock(pose, c) {
    const r = Math.sin(c.T * 1.7);
    standBase(pose, c, 0.3);
    pose.hips.z = r * 0.011;
    pose.hips.y += Math.max(0, r) * 0.006;
    rot(pose, 'hips', r * 2.2, 0, 0);
    leg(pose, 'left', { out: 2.5, fwd: r * 2.2, foot: -r * 7 });
    leg(pose, 'right', { out: 2.5, fwd: r * 2.2, foot: -r * 7 });
    arm(pose, 'left', { down: 84, fwd: -28, twist: -24, bend: 36 });
    arm(pose, 'right', { down: 84, fwd: -28, twist: -24, bend: 36 });
    rot(pose, 'head', -3, drift(c.T, 0.5, 0.23) * 12, r * 1.5);
    return { look: 0.45 };
  },

  // leaning in for a closer look at the screen, hands on the knees
  peek(pose, c) {
    standBase(pose, c, 0.2);
    crouch(pose, c.m, 0.2);
    rot(pose, 'spine', 26, 0, 0);
    rot(pose, 'chest', 8, 0, 0);
    arm(pose, 'left', { down: 84, fwd: 34, twist: 16, bend: 8 });
    arm(pose, 'right', { down: 84, fwd: 34, twist: 16, bend: 8 });
    rot(pose, 'neck', -10, 0, 0);
    rot(pose, 'head', -16, 0, Math.sin(c.T * 0.8) * 4);
    pose.expr.surprised = 0.2;
    return { look: 1 };
  },

  // idly swinging a foot at nothing
  kick(pose, c) {
    const e = envelope(c.t, 0.35, 0.9, 0.5);
    const swing = Math.sin(clamp((c.t - 0.3) / 1.1, 0, 1) * Math.PI * 2);
    standBase(pose, c, 0.2);
    pose.hips.x = 0.014 * e;
    rot(pose, 'hips', 0, 0, 3.5 * e);
    rot(pose, 'spine', 1.5, 0, -4 * e);
    leg(pose, 'left', { out: 1.5 });
    leg(pose, 'right', { out: 4 * e, fwd: (8 + swing * 26) * e, knee: (10 - swing * 8) * e, foot: -10 * e });
    arm(pose, 'left', { down: 84, fwd: -24, twist: -20, bend: 32 });
    arm(pose, 'right', { down: 84, fwd: -24, twist: -20, bend: 32 });
    rot(pose, 'head', 8 * e, 0, -3 * e);
    return { look: 0.3 };
  },

  // a turn on the spot — the brain supplies the rotation
  spin(pose, c) {
    const e = envelope(c.t, 0.3, 1.0, 0.4);
    standBase(pose, c, 0);
    pose.hips.y += 0.01 * e;
    armRaise(pose, 'left', -72 + e * 58, 6 * e, 0);
    armRaise(pose, 'right', -72 + e * 58, 6 * e, 0);
    leg(pose, 'left', { out: 2, foot: 10 * e });
    leg(pose, 'right', { out: 2 + 6 * e, fwd: 6 * e, knee: 16 * e, foot: 10 * e });
    pose.expr.joy = e * 0.8;
    return { look: 0 };
  },

  // ---- reactions -----------------------------------------------------------

  shrug(pose, c) {
    const e = envelope(c.t, 0.25, 0.65, 0.45);
    standBase(pose, c, 0.4);
    arm(pose, 'left', { down: 76 - 10 * e, fwd: 8 * e, twist: 12 - 46 * e, bend: 14 + 62 * e });
    arm(pose, 'right', { down: 76 - 10 * e, fwd: 8 * e, twist: 12 - 46 * e, bend: 14 + 62 * e });
    rot(pose, 'head', 2 * e, 0, 8 * e);
    pose.expr.smug = e * 0.8;
    return { look: 1 };
  },

  nod(pose, c) {
    const e = envelope(c.t, 0.15, 0.85, 0.3);
    standBase(pose, c, 0.6);
    arm(pose, 'left', { down: 76, fwd: 2, twist: 12, bend: 14 });
    arm(pose, 'right', { down: 76, fwd: 2, twist: 12, bend: 14 });
    rot(pose, 'neck', (3 + Math.sin(c.t * 11) * 4) * e, 0, 0);
    rot(pose, 'head', (4 + Math.sin(c.t * 11) * 8) * e, 0, 0);
    pose.expr.joy = e * 0.5;
    return { look: 1 };
  },

  laugh(pose, c) {
    const e = envelope(c.t, 0.2, 1.5, 0.5);
    const bounce = Math.sin(c.t * 17);
    standBase(pose, c, 0.4);
    pose.hips.y -= Math.abs(bounce) * 0.004 * e;
    rot(pose, 'spine', 1.5 + (6 + bounce * 2.5) * e, 0, 0);
    rot(pose, 'chest', bounce * 2 * e, 0, 0);
    arm(pose, 'left', { down: 74, fwd: 10 * e, twist: 20, bend: 18 + 22 * e + bounce * 3 * e });
    arm(pose, 'right', { down: 80, fwd: 46 * e, twist: 12 + 60 * e, bend: 14 + 122 * e });
    rot(pose, 'head', (-7 + bounce * 2) * e, 0, 4 * e);
    pose.expr.joy = e;
    pose.expr.mouth = 0.75 * e;
    return { look: 1 };
  },

  cheer(pose, c) {
    const e = envelope(c.t, 0.25, 1.2, 0.5);
    const hop = Math.abs(Math.sin(c.t * 8.5));
    standBase(pose, c, 0);
    crouch(pose, c.m, (1 - hop) * 0.16 * e);
    pose.hips.y += hop * 0.04 * e;
    armRaise(pose, 'left', -72 + e * 138 + Math.sin(c.t * 17) * 6 * e, 18 * e, 0);
    armRaise(pose, 'right', -72 + e * 138 - Math.sin(c.t * 17) * 6 * e, 18 * e, 0);
    rot(pose, 'head', -6 * e, 0, 0);
    pose.expr.joy = e;
    pose.expr.mouth = 0.7 * e;
    return { look: 1 };
  },

  clap(pose, c) {
    const e = envelope(c.t, 0.3, 1.6, 0.5);
    const beat = Math.sin(c.t * 15);
    standBase(pose, c, 0.3);
    // hands meet well out in front, clear of the chest whatever the build
    arm(pose, 'left', { down: 76 - 8 * e, fwd: 62 * e, twist: 12 + 46 * e, bend: 14 + (64 + beat * 9) * e });
    arm(pose, 'right', { down: 76 - 8 * e, fwd: 62 * e, twist: 12 + 46 * e, bend: 14 + (64 + beat * 9) * e });
    rot(pose, 'head', 2 * e, 0, Math.sin(c.t * 3) * 4 * e);
    pose.expr.joy = e;
    return { look: 1 };
  },

  bow(pose, c) {
    const e = envelope(c.t, 0.6, 0.9, 0.8);
    standBase(pose, c, 1 - e);
    rot(pose, 'spine', 1.5 + 30 * e, 0, 0);
    rot(pose, 'chest', 13 * e, 0, 0);
    rot(pose, 'neck', 6 * e, 0, 0);
    rot(pose, 'head', 8 * e, 0, 0);
    arm(pose, 'left', { down: 78, fwd: 2 + 16 * e, twist: 12 + 34 * e, bend: 14 + 22 * e });
    arm(pose, 'right', { down: 78, fwd: 2 + 16 * e, twist: 12 + 34 * e, bend: 14 + 22 * e });
    pose.expr.blink = e > 0.5 ? 1 : 0;
    return { look: 1 - e };
  },

  // ---- character moves (see characters.js) ---------------------------------

  // Remielle: hands clasped before the chest, head bowed, eyes closed
  pray(pose, c) {
    standBase(pose, c, 0.25);
    arm(pose, 'left', { down: 72, fwd: 62, twist: 54, bend: 96 });
    arm(pose, 'right', { down: 72, fwd: 62, twist: 54, bend: 96 });
    rot(pose, 'neck', 8, 0, 0);
    rot(pose, 'head', 12 + Math.sin(c.T * 0.9) * 1.5, 0, 0);
    pose.expr.blink = 1;
    return { look: 0, noBlink: true, breathe: 0.6 };
  },

  // Remielle: one foot drawn back, a dip of the knees, skirt held out
  curtsy(pose, c) {
    const e = envelope(c.t, 0.6, 0.9, 0.8);
    const m = c.m;
    standBase(pose, c, 1 - e);
    const a = 20 * e;
    const b = 40 * e;
    pose.hips.y -= m.upperLeg * (1 - Math.cos(a * D)) + m.lowerLeg * (1 - Math.cos((b - a) * D));
    leg(pose, 'left', { out: 3, fwd: a, knee: b, foot: a - b });
    leg(pose, 'right', { out: 3 - 8 * e, fwd: a - 26 * e, knee: b + 4 * e, foot: 38 * e, turn: 14 * e });
    arm(pose, 'left', { down: 76 - 20 * e, fwd: 2 - 8 * e, twist: 12 - 26 * e, bend: 14 + 16 * e });
    arm(pose, 'right', { down: 76 - 20 * e, fwd: 2 - 8 * e, twist: 12 - 26 * e, bend: 14 + 16 * e });
    rot(pose, 'spine', 1.5 + 7 * e, 0, 0);
    rot(pose, 'head', 10 * e, 0, 3 * e);
    pose.expr.joy = e * 0.5;
    return { look: 1 - e * 0.6 };
  },

  drag(pose, c) {
    const swing = c.swing || 0;
    const kick = Math.sin(c.T * 5);
    rot(pose, 'hips', 0, 0, swing * 34);
    rot(pose, 'spine', -3, 0, swing * 14);
    armRaise(pose, 'left', 22 + kick * 6, 26, 6);
    armRaise(pose, 'right', 22 - kick * 6, 26, 6);
    leg(pose, 'left', { fwd: 10 + kick * 9, knee: 22 - kick * 9, out: 5 + swing * 12, foot: -25 });
    leg(pose, 'right', { fwd: 10 - kick * 9, knee: 22 + kick * 9, out: 5 - swing * 12, foot: -25 });
    rot(pose, 'head', 6, 0, -swing * 16);
    pose.expr.surprised = c.t < 0.7 ? 1 : 0.25;
    pose.expr.mouth = c.t < 0.7 ? 0.7 : 0.25;
    return { look: 0.3 };
  },

  fall(pose, c) {
    const flail = Math.sin(c.T * 19);
    rot(pose, 'spine', -6, 0, 0);
    armRaise(pose, 'left', 42 + flail * 14, 18, 0);
    armRaise(pose, 'right', 42 - flail * 14, 18, 0);
    leg(pose, 'left', { fwd: 26 + flail * 14, knee: 48, out: 8 });
    leg(pose, 'right', { fwd: 26 - flail * 14, knee: 48, out: 8 });
    pose.expr.surprised = 1;
    pose.expr.mouth = 0.9;
    return { look: 0 };
  },

  land(pose, c) {
    const amount = (1 - smooth(c.t / 0.5)) * 0.85;
    standBase(pose, c, 0);
    crouch(pose, c.m, amount);
    arm(pose, 'left', { down: 58 + (1 - amount) * 18, fwd: 6, twist: 10, bend: 22 });
    arm(pose, 'right', { down: 58 + (1 - amount) * 18, fwd: 6, twist: 10, bend: 22 });
    pose.expr.blink = c.t < 0.18 ? 1 : 0;
    return { look: 0.5 };
  },

  jump(pose, c) {
    const t = c.t;
    standBase(pose, c, 0);
    let up = 0;
    if (t < 0.18) {
      crouch(pose, c.m, smooth(t / 0.18) * 0.7);
    } else if (t < 0.78) {
      const u = (t - 0.18) / 0.6;
      const h = 4 * u * (1 - u);
      pose.hips.y = h * 0.2;
      up = smooth(u * 4);
      leg(pose, 'left', { fwd: 16 * h, knee: 34 * h, out: 6 });
      leg(pose, 'right', { fwd: 16 * h, knee: 34 * h, out: 6 });
    } else {
      const amount = (1 - smooth((t - 0.78) / 0.3)) * 0.6;
      crouch(pose, c.m, amount);
      up = amount;
    }
    armRaise(pose, 'left', -70 + up * 128, up * 12, 0);
    armRaise(pose, 'right', -70 + up * 128, up * 12, 0);
    pose.expr.joy = t > 0.12 ? 1 : 0;
    pose.expr.mouth = t > 0.12 ? 0.7 : 0;
    return { look: 0.4 };
  },
};

export const CLIP_NAMES = Object.keys(CLIPS);

export class Animator {
  constructor() {
    this.out = new Pose();
    this.from = new Pose();
    this.to = new Pose();
    this.clip = 'idle';
    this.t = 0;
    this.T = 0;
    this.fade = 1;
    this.fadeTime = 0.25;
    this.blinkIn = 2;
    this.blink = 0;
    this.layers = { look: 1, console: 0, gum: 0, holo: 0 };
    this.lookYaw = 0;
    this.lookPitch = 0;
  }

  play(name, fade = 0.28) {
    if (!CLIPS[name]) name = 'idle';
    if (name === this.clip && fade > 0) return;
    this.from.copy(this.out);
    this.clip = name;
    this.t = 0;
    this.fade = fade > 0 ? 0 : 1;
    this.fadeTime = fade;
  }

  /**
   * @param {number} dt
   * @param {object} ctx  { m: metrics, phase, swing, gum, pop, look: {yaw, pitch} }
   * @returns {Pose}
   */
  update(dt, ctx) {
    this.t += dt;
    this.T += dt;
    const c = { ...ctx, t: this.t, T: this.T };
    const info = CLIPS[this.clip](this.to.reset(), c) || {};

    // breathing
    const breathe = (info.breathe === undefined ? 1 : info.breathe) * Math.sin(this.T * 1.8);
    this.to.q.chest.multiply(_q.setFromAxisAngle(X, breathe * 1.1 * D));

    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / Math.max(0.001, this.fadeTime));
      this.out.lerpPoses(this.from, this.to, smooth(this.fade));
    } else {
      this.out.copy(this.to);
    }

    // head look-at, eased so it never snaps
    const lookWeight = info.look === undefined ? 1 : info.look;
    const k = 1 - Math.exp(-dt * 7);
    const look = ctx.look || { yaw: 0, pitch: 0 };
    this.lookYaw += (look.yaw * lookWeight - this.lookYaw) * k;
    this.lookPitch += (look.pitch * lookWeight - this.lookPitch) * k;
    _q.setFromEuler(_e.set(this.lookPitch * 0.4, this.lookYaw * 0.4, 0, 'YXZ'));
    this.out.q.neck.premultiply(_q);
    _q.setFromEuler(_e.set(this.lookPitch * 0.6, this.lookYaw * 0.6, 0, 'YXZ'));
    this.out.q.head.premultiply(_q);

    // blinking
    if (info.noBlink) {
      this.blink = 0;
    } else {
      this.blinkIn -= dt;
      if (this.blinkIn <= 0) {
        this.blink = 0.15;
        this.blinkIn = 2.2 + Math.random() * 3.8;
      }
      if (this.blink > 0) {
        this.blink -= dt;
        const b = Math.sin(clamp(1 - this.blink / 0.15, 0, 1) * Math.PI);
        this.out.expr.blink = Math.max(this.out.expr.blink, b);
      }
    }

    // prop layers follow the clip, eased
    const kp = 1 - Math.exp(-dt * 9);
    this.layers.console += ((info.console || 0) - this.layers.console) * kp;
    this.layers.holo += ((info.holo || 0) - this.layers.holo) * kp;
    this.layers.gum = info.gum || 0;
    return this.out;
  }
}
