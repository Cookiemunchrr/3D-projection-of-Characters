// Building blocks for procedural poses.
//
// Conventions: the normalized humanoid (see avatars/base.js) is in T-pose at
// rest, +Z is forward, the character's left is +X, and every angle here is in
// degrees. Move files combine these helpers into whole-body poses.
import * as THREE from 'three';

export const DEGREES = Math.PI / 180;
export const AXIS_X = new THREE.Vector3(1, 0, 0);
export const AXIS_Y = new THREE.Vector3(0, 1, 0);
export const AXIS_Z = new THREE.Vector3(0, 0, 1);
export const clamp = THREE.MathUtils.clamp;

/** Arms hanging relaxed: elbows soft, hands a little forward and turned in. */
export const RELAXED_ARM = Object.freeze({ down: 72, fwd: 7, twist: 24, bend: 24 });

const scratchEuler = new THREE.Euler();
const scratchQuaternion = new THREE.Quaternion();

/**
 * Returns the smoothstep of `t` clamped to 0..1 (eases in and out).
 *
 * @param {number} t Progress, any range.
 * @return {number} Eased value in 0..1.
 */
export function smoothStep(t) {
    const c = clamp(t, 0, 1);
    return c * c * (3 - 2 * c);
}

/**
 * Returns a 0 → 1 → 0 envelope: rises over `rise`, holds for `hold`, falls over
 * `fall` (all in seconds).
 *
 * @param {number} t Seconds since the move started.
 * @param {number} rise Seconds to reach full strength.
 * @param {number} hold Seconds at full strength.
 * @param {number} fall Seconds to fade back out.
 * @return {number} Strength in 0..1.
 */
export function computeEnvelope(t, rise, hold, fall) {
    return smoothStep(t / rise) * (1 - smoothStep((t - rise - hold) / fall));
}

/**
 * Returns a slow, never-quite-repeating wander in -1..1, for idle variety.
 *
 * @param {number} time Seconds.
 * @param {number} rateA First frequency.
 * @param {number} rateB Second frequency.
 * @param {number} phase Offset so several drifts do not move together.
 * @return {number} Value in -1..1.
 */
export function computeDrift(time, rateA, rateB, phase = 0) {
    return Math.sin(time * rateA + phase) * 0.6 + Math.sin(time * rateB + phase * 1.7 + 1.3) * 0.4;
}

/**
 * Returns a repeatable pseudo-random number in [0, 1) for an integer `n`
 * (the same n always gives the same number, so poses never jitter).
 *
 * @param {number} n Any integer.
 * @param {number} seed Varies the sequence.
 * @return {number} Value in [0, 1).
 */
export function hashUnit(n, seed = 0) {
    const value = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
    return value - Math.floor(value);
}

/**
 * Returns which held segment `time` falls in and how long it has run.
 * Segments have varying lengths; every 8 make a cycle so the search is short.
 *
 * @param {number} time Seconds.
 * @param {number} minHold Shortest segment.
 * @param {number} maxHold Longest segment.
 * @param {number} seed Varies the lengths.
 * @return {{segment: number, elapsed: number}} Segment index and seconds since it began.
 */
export function findSegment(time, minHold, maxHold, seed = 0) {
    const segmentsPerCycle = 8;
    const cycleLength = segmentsPerCycle * maxHold;
    const cycle = Math.floor(time / cycleLength);
    let start = cycle * cycleLength;
    let segment = cycle * segmentsPerCycle;
    let length = minHold + (maxHold - minHold) * hashUnit(segment, seed);
    while (time >= start + length && segment < cycle * segmentsPerCycle + segmentsPerCycle - 1) {
        start += length;
        segment += 1;
        length = minHold + (maxHold - minHold) * hashUnit(segment, seed);
    }
    return { segment, elapsed: time - start };
}

/**
 * Returns a value that holds still for a while, then moves quickly to a new
 * one — how people actually shift: weight, gaze and gestures settle, then
 * change. Segment k lasts `minHold`..`maxHold` seconds and holds `valueOf(k)`;
 * the change takes `blend` seconds.
 *
 * @param {number} time Seconds.
 * @param {{minHold: number, maxHold: number, blend: number, seed?: number}} timing Segment timing.
 * @param {(segment: number) => number} valueOf The value held in a segment.
 * @return {number} The current value.
 */
export function computeHeld(time, { minHold, maxHold, blend, seed = 0 }, valueOf) {
    const { segment, elapsed } = findSegment(time, minHold, maxHold, seed);
    const progress = smoothStep(elapsed / blend);
    const previous = valueOf(segment - 1);
    return previous + (valueOf(segment) - previous) * progress;
}

/**
 * Returns where her weight is: -1 on the right leg … +1 on the left. Held for
 * several seconds, shifted over about a second, never quite the same twice.
 *
 * @param {number} clock Animator clock, seconds.
 * @return {number} Weight side, -1..1.
 */
export function computeWeightSide(clock) {
    return computeHeld(clock, { minHold: 5, maxHold: 13, blend: 1.1, seed: 3 }, (segment) => {
        const side = segment % 2 === 0 ? 1 : -1; // alternate legs…
        return side * (0.55 + 0.45 * hashUnit(segment, 7)); // …by varying amounts
    });
}

/**
 * Returns a glance: small, quick head shifts held for a few seconds, as yaw
 * and pitch in degrees.
 *
 * @param {number} clock Animator clock, seconds.
 * @param {number} reach Largest turn in degrees.
 * @return {{yaw: number, pitch: number}} Head offset.
 */
export function computeGlance(clock, reach = 9) {
    const timing = { minHold: 1.2, maxHold: 4.5, blend: 0.28, seed: 11 };
    const yaw = computeHeld(clock, timing, (segment) => (hashUnit(segment, 13) * 2 - 1) * reach);
    const pitch = computeHeld(clock, timing, (segment) => (hashUnit(segment, 17) * 2 - 1) * reach * 0.35);
    return { yaw, pitch };
}

/**
 * Sets a bone's local rotation from XYZ Euler angles in degrees.
 *
 * @param {Pose} pose Pose to write.
 * @param {string} bone Humanoid bone name.
 * @param {number} x Pitch in degrees.
 * @param {number} y Yaw in degrees.
 * @param {number} z Roll in degrees.
 */
export function rotateBone(pose, bone, x = 0, y = 0, z = 0) {
    pose.q[bone].setFromEuler(scratchEuler.set(x * DEGREES, y * DEGREES, z * DEGREES, 'XYZ'));
}

/**
 * Poses a hanging arm.
 *
 * @param {Pose} pose Pose to write.
 * @param {'left'|'right'} side Which arm.
 * @param {{down?: number, fwd?: number, twist?: number, bend?: number}} angles `down`: 0 = T-pose, 90 = straight
 *         down; `fwd` swings the arm forward; `twist` turns the elbow inward; `bend` flexes the elbow.
 */
export function poseArm(pose, side, { down = 76, fwd = 0, twist = 0, bend = 12 } = {}) {
    const sign = side === 'left' ? 1 : -1;
    const upper = pose.q[`${side}UpperArm`];
    upper.setFromAxisAngle(AXIS_X, -fwd * DEGREES);
    upper.multiply(scratchQuaternion.setFromAxisAngle(AXIS_Z, -sign * down * DEGREES));
    upper.multiply(scratchQuaternion.setFromAxisAngle(AXIS_X, twist * DEGREES));
    pose.q[`${side}LowerArm`].setFromAxisAngle(AXIS_Y, -sign * bend * DEGREES);
}

/**
 * Returns arm angles part way between two sets (for blending stances).
 *
 * @param {object} from Angles at 0 (see poseArm).
 * @param {object} to Angles at 1.
 * @param {number} weight Blend, 0..1.
 * @return {{down: number, fwd: number, twist: number, bend: number}} Blended angles.
 */
export function mixArm(from, to, weight) {
    const mix = (key, fallback) => {
        const a = from[key] ?? fallback;
        return a + ((to[key] ?? fallback) - a) * weight;
    };
    return { down: mix('down', 76), fwd: mix('fwd', 0), twist: mix('twist', 0), bend: mix('bend', 12) };
}

/**
 * Lifts an arm in the frontal plane.
 *
 * @param {Pose} pose Pose to write.
 * @param {'left'|'right'} side Which arm.
 * @param {number} raise Degrees above horizontal (negative hangs below it).
 * @param {number} forearm Degrees the forearm bends up.
 * @param {number} fwd Degrees the arm swings forward.
 */
export function raiseArm(pose, side, raise, forearm, fwd = 0) {
    const sign = side === 'left' ? 1 : -1;
    const upper = pose.q[`${side}UpperArm`];
    upper.setFromAxisAngle(AXIS_Y, -sign * fwd * DEGREES);
    upper.multiply(scratchQuaternion.setFromAxisAngle(AXIS_Z, sign * raise * DEGREES));
    pose.q[`${side}LowerArm`].setFromAxisAngle(AXIS_Z, sign * forearm * DEGREES);
}

/**
 * Poses a leg.
 *
 * @param {Pose} pose Pose to write.
 * @param {'left'|'right'} side Which leg.
 * @param {{fwd?: number, knee?: number, out?: number, foot?: number, turn?: number}} angles Hip flexion,
 *         knee bend, spread, ankle flexion and hip turn, in degrees.
 */
export function poseLeg(pose, side, { fwd = 0, knee = 0, out = 0, foot = 0, turn = 0 } = {}) {
    const sign = side === 'left' ? 1 : -1;
    rotateBone(pose, `${side}UpperLeg`, -fwd, sign * turn, sign * out);
    rotateBone(pose, `${side}LowerLeg`, knee, 0, 0);
    rotateBone(pose, `${side}Foot`, foot, 0, 0);
}

/**
 * Bends both knees and lowers the hips so the feet stay on the floor.
 *
 * @param {Pose} pose Pose to write.
 * @param {object} metrics Body proportions (see defaultMetrics in avatars/base.js).
 * @param {number} amount 0 = standing, 1 = deep crouch.
 */
export function crouch(pose, metrics, amount) {
    const hipAngle = 52 * amount;
    const kneeAngle = 104 * amount;
    const drop = metrics.upperLeg * (1 - Math.cos(hipAngle * DEGREES))
            + metrics.lowerLeg * (1 - Math.cos((kneeAngle - hipAngle) * DEGREES));
    pose.hips.y -= drop;
    for (const side of ['left', 'right']) {
        poseLeg(pose, side, { fwd: hipAngle, knee: kneeAngle, out: 4 * amount, foot: hipAngle - kneeAngle });
    }
    rotateBone(pose, 'spine', 14 * amount, 0, 0);
}

/**
 * Poses a standing body in contrapposto: the weight on one leg (held, then
 * shifted — see computeWeightSide), that hip high and the pelvis tilted, the
 * free knee bent and turned out, the shoulders tilted against the hips.
 *
 * @param {Pose} pose Pose to write.
 * @param {object} context Move context (`clock` is the animator's clock).
 * @param {number} swayAmount 0 = stand square, 1 = full idle weight shifts.
 */
export function poseStanding(pose, context, swayAmount = 1) {
    const clock = context.clock;
    const side = computeWeightSide(clock) * swayAmount; // + = weight on the left leg
    const onLeft = Math.max(0, side);
    const onRight = Math.max(0, -side);
    const tilt = Math.abs(side);
    const breathSway = Math.sin(clock * 0.8) * 0.3 * swayAmount;
    // hips over the standing foot, a little lower so it stays planted
    pose.hips.x = side * 0.016 + breathSway * 0.002;
    pose.hips.y = -tilt * 0.006;
    rotateBone(pose, 'hips', 0, side * 3, side * 4.5 + breathSway * 0.6);
    // shoulders tilt against the hips, the head stays nearly level
    rotateBone(pose, 'spine', 1.5, -side * 2, -side * 5.5 - breathSway * 0.5);
    rotateBone(pose, 'chest', 0, -side * 1.5, -side * 1.5);
    rotateBone(pose, 'neck', 0, 0, side * 2.5);
    // standing leg straight, free leg relaxed: knee forward, toe turned out
    poseLeg(pose, 'left', {
        out: 2 + onRight * 3, fwd: onRight * 8, knee: onRight * 16, foot: -onRight * 7, turn: onRight * 8,
    });
    poseLeg(pose, 'right', {
        out: 2 + onLeft * 3, fwd: onLeft * 8, knee: onLeft * 16, foot: -onLeft * 7, turn: onLeft * 8,
    });
}

/**
 * Poses the lower body sitting on the floor edge, knees together.
 *
 * @param {Pose} pose Pose to write.
 * @param {object} context Move context (`metrics` holds the body proportions).
 */
export function poseSitting(pose, context) {
    const metrics = context.metrics;
    const hipAngle = 100;
    const seatHeight = Math.max(metrics.ankleY * 1.25, 0.055);
    const kneeY = seatHeight - Math.cos(hipAngle * DEGREES) * metrics.upperLeg;
    const cosShin = clamp((kneeY - metrics.ankleY) / Math.max(1e-4, metrics.lowerLeg), -1, 1);
    const shinAngle = Math.acos(cosShin) / DEGREES; // from straight down
    const kneeAngle = hipAngle - shinAngle;
    pose.hips.y = seatHeight - metrics.legTopY + 0.012;
    pose.hips.z = -0.02;
    // knees together: reads well from the 3/4 view the brain turns us to
    for (const side of ['left', 'right']) {
        poseLeg(pose, side, { fwd: hipAngle, knee: kneeAngle, out: 1, foot: shinAngle * 0.55 });
    }
}
