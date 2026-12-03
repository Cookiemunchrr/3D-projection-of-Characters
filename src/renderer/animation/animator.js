// Procedural animation on the normalized humanoid (see avatars/base.js).
//
// Moves (moves/*.js) are pure functions that write a Pose. The Animator plays
// one at a time, cross-fades between them, and layers breathing, blinking and
// the head following the cursor on top; finally the upper body follows the
// result through damped springs (follow-through.js), so nothing snaps.
import * as THREE from 'three';
import { Pose } from '../avatars/base.js';
import { FollowThrough } from './follow-through.js';
import { resolvePose } from '../moves/index.js';
import { AXIS_X, AXIS_Z, DEGREES, clamp, smoothStep } from '../moves/pose-kit.js';

const DEFAULT_MOVE = 'idle';
const DEFAULT_FADE_SECONDS = 0.28;
const BLINK_SECONDS = 0.15;
const LOOK_EASE_RATE = 7; // 1 / s
const PROP_EASE_RATE = 9; // 1 / s
const BREATH_RATE = 1.7; // radians / s: about 16 breaths a minute

const scratchEuler = new THREE.Euler();
const scratchQuaternion = new THREE.Quaternion();

/**
 * Plays procedural moves and blends between them, producing one Pose per frame.
 */
export class Animator {
    constructor() {
        /** The pose of the current frame; read by the avatar. */
        this.out = new Pose();
        /** Strength of each prop layer (console, gum, holo panel) and of head tracking. */
        this.layers = { look: 1, console: 0, gum: 0, holo: 0 };
        /** Seconds since the animator started. */
        this.T = 0;
        this.#moveName = DEFAULT_MOVE;
    }

    #followThrough = new FollowThrough();
    #fromPose = new Pose();
    #targetPose = new Pose();
    #moveName;
    #moveTime = 0;
    #fadeProgress = 1;
    #fadeSeconds = DEFAULT_FADE_SECONDS;
    #blinkCountdown = 2;
    #blinkRemaining = 0;
    #lookYaw = 0;
    #lookPitch = 0;

    /** The move playing now. */
    get clip() {
        return this.#moveName;
    }

    /**
     * Starts playing move `name`, cross-fading from the current pose.
     * Unknown names play the idle move.
     *
     * @param {string} name Move id.
     * @param {number} fadeSeconds Cross-fade length; 0 cuts straight to the new move.
     */
    play(name, fadeSeconds = DEFAULT_FADE_SECONDS) {
        const resolved = resolvePose(name) ? name : DEFAULT_MOVE;
        if (resolved === this.#moveName && fadeSeconds > 0) {
            return;
        }
        this.#fromPose.copy(this.out);
        this.#moveName = resolved;
        this.#moveTime = 0;
        this.#fadeProgress = fadeSeconds > 0 ? 0 : 1;
        this.#fadeSeconds = fadeSeconds;
    }

    /**
     * Advances the animation and returns the pose for this frame.
     *
     * @param {number} dt Seconds since the last frame.
     * @param {object} context What moves may read: { metrics, walkPhase, swing, gumSize, gumPop, look }.
     * @return {Pose} The pose (owned by the animator; copy it to keep it).
     */
    update(dt, context) {
        this.#moveTime += dt;
        this.T += dt;
        const moveContext = { ...context, moveTime: this.#moveTime, clock: this.T };
        const poseMove = resolvePose(this.#moveName);
        const hints = poseMove(this.#targetPose.reset(), moveContext) || {};

        this.#addBreathing(hints);
        if (this.#fadeProgress < 1) {
            this.#fadeProgress = Math.min(1, this.#fadeProgress + dt / Math.max(0.001, this.#fadeSeconds));
            this.out.lerpPoses(this.#fromPose, this.#targetPose, smoothStep(this.#fadeProgress));
        } else {
            this.out.copy(this.#targetPose);
        }
        this.#addHeadLook(dt, hints, context.look);
        this.#followThrough.apply(this.out, dt);
        this.#addBlink(dt, hints);
        this.#easePropLayers(dt, hints);
        return this.out;
    }

    // A breath lifts the chest and, a little later, the shoulders; the head
    // counters so the gaze stays put.
    #addBreathing(hints) {
        const strength = hints.breathe === undefined ? 1 : hints.breathe;
        const inhale = strength * Math.sin(this.T * BREATH_RATE);
        const shoulders = strength * Math.sin(this.T * BREATH_RATE - 0.6);
        const pose = this.#targetPose;
        pose.q.chest.multiply(scratchQuaternion.setFromAxisAngle(AXIS_X, -inhale * 1.6 * DEGREES));
        pose.q.leftUpperArm.premultiply(scratchQuaternion.setFromAxisAngle(AXIS_Z, shoulders * 1.2 * DEGREES));
        pose.q.rightUpperArm.premultiply(scratchQuaternion.setFromAxisAngle(AXIS_Z, -shoulders * 1.2 * DEGREES));
        pose.q.head.multiply(scratchQuaternion.setFromAxisAngle(AXIS_X, inhale * 0.8 * DEGREES));
    }

    // Head and neck turn toward the cursor, eased so they never snap.
    #addHeadLook(dt, hints, look = { yaw: 0, pitch: 0 }) {
        const weight = hints.look === undefined ? 1 : hints.look;
        const ease = 1 - Math.exp(-dt * LOOK_EASE_RATE);
        this.#lookYaw += (look.yaw * weight - this.#lookYaw) * ease;
        this.#lookPitch += (look.pitch * weight - this.#lookPitch) * ease;
        scratchQuaternion.setFromEuler(scratchEuler.set(this.#lookPitch * 0.4, this.#lookYaw * 0.4, 0, 'YXZ'));
        this.out.q.neck.premultiply(scratchQuaternion);
        scratchQuaternion.setFromEuler(scratchEuler.set(this.#lookPitch * 0.6, this.#lookYaw * 0.6, 0, 'YXZ'));
        this.out.q.head.premultiply(scratchQuaternion);
    }

    #addBlink(dt, hints) {
        if (hints.noBlink) {
            this.#blinkRemaining = 0;
            return;
        }
        this.#blinkCountdown -= dt;
        if (this.#blinkCountdown <= 0) {
            this.#blinkRemaining = BLINK_SECONDS;
            this.#blinkCountdown = 2.2 + Math.random() * 3.8;
        }
        if (this.#blinkRemaining > 0) {
            this.#blinkRemaining -= dt;
            const closed = Math.sin(clamp(1 - this.#blinkRemaining / BLINK_SECONDS, 0, 1) * Math.PI);
            this.out.expr.blink = Math.max(this.out.expr.blink, closed);
        }
    }

    // Props (console, holo panel) follow the move, eased; the gum is set directly.
    #easePropLayers(dt, hints) {
        const ease = 1 - Math.exp(-dt * PROP_EASE_RATE);
        this.layers.console += ((hints.console || 0) - this.layers.console) * ease;
        this.layers.holo += ((hints.holo || 0) - this.layers.holo) * ease;
        this.layers.gum = hints.gum || 0;
    }
}
