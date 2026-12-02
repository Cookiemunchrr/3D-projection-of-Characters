// Follow-through: the upper body chases the pose instead of snapping to it.
//
// Each listed bone is a damped spring on its rotation. The spine moves first
// and settles fast; the head, arms and hands lag a little behind and overshoot
// a touch before settling. That overlapping action is most of what makes a
// procedural character read as alive rather than as a puppet driven by sine
// waves. The legs are left exact so the feet stay planted.
import * as THREE from 'three';

const TWO_PI = Math.PI * 2;
const MAX_SUBSTEP_SECONDS = 1 / 120;
const MAX_FRAME_SECONDS = 0.1;
const SNAP_ANGLE = 2.5; // radians: farther than this (a teleport) jumps straight to the target

/** Spring per bone: natural frequency in Hz (higher = stiffer) and damping ratio (< 1 overshoots). */
export const FOLLOW_THROUGH_SPRINGS = Object.freeze({
    spine: { frequency: 6.5, damping: 0.9 },
    chest: { frequency: 5.5, damping: 0.8 },
    neck: { frequency: 5, damping: 0.75 },
    head: { frequency: 4.2, damping: 0.62 },
    leftUpperArm: { frequency: 4.6, damping: 0.68 },
    rightUpperArm: { frequency: 4.6, damping: 0.68 },
    leftLowerArm: { frequency: 4, damping: 0.55 },
    rightLowerArm: { frequency: 4, damping: 0.55 },
    leftHand: { frequency: 3.4, damping: 0.5 },
    rightHand: { frequency: 3.4, damping: 0.5 },
});

const scratchError = new THREE.Quaternion();
const scratchAxis = new THREE.Vector3();
const scratchStep = new THREE.Quaternion();
const scratchSpinAxis = new THREE.Vector3();

/**
 * Writes the rotation vector (axis × angle, shortest way) that turns `from` into `to`.
 *
 * @param {THREE.Quaternion} from Current rotation.
 * @param {THREE.Quaternion} to Target rotation.
 * @param {THREE.Vector3} out Receives axis × angle in radians.
 * @return {THREE.Vector3} `out`.
 */
function rotationBetween(from, to, out) {
    scratchError.copy(from).invert().premultiply(to); // to · from⁻¹
    if (scratchError.w < 0) {
        scratchError.set(-scratchError.x, -scratchError.y, -scratchError.z, -scratchError.w);
    }
    const sinHalf = Math.hypot(scratchError.x, scratchError.y, scratchError.z);
    if (sinHalf < 1e-8) {
        return out.set(0, 0, 0);
    }
    const angle = 2 * Math.atan2(sinHalf, scratchError.w);
    return out.set(scratchError.x, scratchError.y, scratchError.z).multiplyScalar(angle / sinHalf);
}

/**
 * Damped rotation springs that make chosen bones of a Pose lag behind and
 * settle onto their targets.
 */
export class FollowThrough {
    /**
     * Creates the springs.
     *
     * @param {Record<string, {frequency: number, damping: number}>} springs Spring settings per bone.
     */
    constructor(springs = FOLLOW_THROUGH_SPRINGS) {
        this.#bones = Object.entries(springs).map(([name, { frequency, damping }]) => {
            const omega = TWO_PI * frequency;
            return {
                name,
                stiffness: omega * omega,
                dampingFactor: 2 * damping * omega,
                rotation: new THREE.Quaternion(),
                velocity: new THREE.Vector3(),
            };
        });
    }

    #bones;
    #hasStarted = false;
    /** How strongly the springs apply, 0..1 (0 passes the pose through untouched). */
    strength = 1;

    /** Snaps every spring onto the next target (after a teleport, a model swap). */
    reset() {
        this.#hasStarted = false;
    }

    /**
     * Moves the springs toward `pose` and writes their rotations back into it.
     *
     * @param {Pose} pose The target pose; the listed bones are replaced by their springs.
     * @param {number} dt Seconds since the last frame.
     */
    apply(pose, dt) {
        if (!this.#hasStarted) {
            for (const bone of this.#bones) {
                bone.rotation.copy(pose.q[bone.name]);
                bone.velocity.set(0, 0, 0);
            }
            this.#hasStarted = true;
            return;
        }
        const seconds = Math.min(Math.max(dt, 0), MAX_FRAME_SECONDS);
        const steps = Math.max(1, Math.ceil(seconds / MAX_SUBSTEP_SECONDS));
        const step = seconds / steps;
        for (const bone of this.#bones) {
            const target = pose.q[bone.name];
            for (let i = 0; i < steps; i += 1) {
                this.#advance(bone, target, step);
            }
            if (this.strength < 1) {
                target.slerp(bone.rotation, this.strength);
            } else {
                target.copy(bone.rotation);
            }
        }
    }

    // Semi-implicit Euler on the rotation error.
    #advance(bone, target, step) {
        const error = rotationBetween(bone.rotation, target, scratchAxis);
        if (error.length() > SNAP_ANGLE) {
            bone.rotation.copy(target);
            bone.velocity.set(0, 0, 0);
            return;
        }
        bone.velocity.addScaledVector(error, bone.stiffness * step);
        bone.velocity.multiplyScalar(Math.max(0, 1 - bone.dampingFactor * step));
        const speed = bone.velocity.length();
        if (speed > 1e-9) {
            scratchSpinAxis.copy(bone.velocity).divideScalar(speed);
            scratchStep.setFromAxisAngle(scratchSpinAxis, speed * step);
            bone.rotation.premultiply(scratchStep).normalize();
        }
    }
}
