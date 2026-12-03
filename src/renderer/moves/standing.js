// Standing moves every character has: the default idle and looking around.
import {
    RELAXED_ARM, computeDrift, computeGlance, findSegment, hashUnit, mixArm, poseArm, poseStanding, rotateBone,
    smoothStep,
} from './pose-kit.js';
import { defineMove } from './registry.js';

/** Ways to hold the arms while standing; each is [left arm, right arm] (see poseArm). */
export const IDLE_STANCES = Object.freeze({
    relaxed: [RELAXED_ARM, RELAXED_ARM],
    behindBack: [
        { down: 80, fwd: -26, twist: -22, bend: 40 },
        { down: 80, fwd: -26, twist: -22, bend: 40 },
    ],
    handOnHip: [RELAXED_ARM, { down: 50, fwd: -14, twist: 62, bend: 98 }],
    clasped: [
        { down: 76, fwd: 22, twist: 46, bend: 58 },
        { down: 76, fwd: 22, twist: 46, bend: 58 },
    ],
});
const DEFAULT_IDLE_STANCES = ['relaxed', 'behindBack', 'relaxed', 'clasped'];
const STANCE_MIN_SECONDS = 9;
const STANCE_MAX_SECONDS = 22;
const STANCE_CHANGE_SECONDS = 1.1;

/**
 * Returns the arm angles of the idle stance at `clock`: a stance is held for
 * a while, then she changes to another (the character says which she likes).
 *
 * @param {number} clock Animator clock, seconds.
 * @param {{idleStances?: string[]}} character The current character.
 * @return {{left: object, right: object}} Arm angles for poseArm.
 */
export function computeIdleArms(clock, character) {
    const names = (character && character.idleStances) || DEFAULT_IDLE_STANCES;
    const stanceOf = (segment) => IDLE_STANCES[names[Math.floor(hashUnit(segment, 23) * names.length)]]
            || IDLE_STANCES.relaxed;
    const { segment, elapsed } = findSegment(clock, STANCE_MIN_SECONDS, STANCE_MAX_SECONDS, 29);
    const weight = smoothStep(elapsed / STANCE_CHANGE_SECONDS);
    const [fromLeft, fromRight] = stanceOf(segment - 1);
    const [toLeft, toRight] = stanceOf(segment);
    return { left: mixArm(fromLeft, toLeft, weight), right: mixArm(fromRight, toRight, weight) };
}

defineMove({
    name: 'idle',
    meanings: ['neutral'],
    duration: [3, 8],
    isFacingCursor: true,
    pose(pose, context) {
        const { clock } = context;
        poseStanding(pose, context);
        const arms = computeIdleArms(clock, context.character);
        poseArm(pose, 'left', arms.left);
        poseArm(pose, 'right', arms.right);
        // quick glances, held for a while, rather than a slow drift
        const glance = computeGlance(clock);
        rotateBone(pose, 'neck', glance.pitch * 0.4, glance.yaw * 0.4, 0);
        rotateBone(pose, 'head', glance.pitch * 0.6, glance.yaw * 0.6, computeDrift(clock, 0.21, 0.37, 5) * 2.5);
        return { look: 1 };
    },
});

defineMove({
    name: 'look',
    meanings: ['curious', 'bored'],
    duration: [3.5, 6],
    menu: { group: 'Idle', label: 'Look around', order: 260 },
    pose(pose, context) {
        poseStanding(pose, context);
        poseArm(pose, 'left', RELAXED_ARM);
        poseArm(pose, 'right', RELAXED_ARM);
        // turn to look at one thing, hold, then another — the body follows a little
        const glance = computeGlance(context.clock * 1.6, 40);
        rotateBone(pose, 'spine', 1.5, glance.yaw * 0.15, 0);
        rotateBone(pose, 'neck', glance.pitch * 0.4, glance.yaw * 0.35, 0);
        rotateBone(pose, 'head', glance.pitch * 0.6 - 3, glance.yaw * 0.5, -glance.yaw * 0.08);
        return { look: 0 };
    },
});
