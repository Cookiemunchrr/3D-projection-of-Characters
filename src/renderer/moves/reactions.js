// Short reactions, mostly to being clicked.
import {
    RELAXED_ARM, computeEnvelope, crouch, poseArm, poseStanding, raiseArm, rotateBone, smoothStep,
} from './pose-kit.js';
import { defineMove } from './registry.js';

defineMove({
    name: 'wave',
    meanings: ['greet', 'happy'],
    duration: [1.9, 1.9],
    isFacingCursor: true,
    menu: { group: 'Reactions', label: 'Wave', order: 100 },
    pose(pose, context) {
        const time = context.moveTime;
        const strength = computeEnvelope(time, 0.32, 1.15, 0.43);
        const wag = Math.sin(time * 12) * strength;
        poseStanding(pose, context, 0.4);
        // a little bounce up into it, lean into the wave, head tilted
        pose.hips.y += Math.sin(Math.min(1, time / 0.32) * Math.PI) * 0.006;
        rotateBone(pose, 'spine', 1, 4 * strength, -5 * strength);
        rotateBone(pose, 'head', -2 * strength, 6 * strength, -8 * strength + wag * 1.5);
        poseArm(pose, 'right', RELAXED_ARM);
        // the arm comes up from where it hung; the hand trails the forearm
        raiseArm(pose, 'left', -70 + strength * 88, strength * (78 + wag * 22), 22 * strength);
        rotateBone(pose, 'leftHand', 0, 0, Math.sin(time * 12 - 1.1) * 16 * strength);
        pose.expr.joy = smoothStep(time * 4);
        pose.expr.mouth = 0.45 * pose.expr.joy;
        return { look: 1 };
    },
});

defineMove({
    name: 'nod',
    meanings: ['agree'],
    duration: [1.3, 1.3],
    isFacingCursor: true,
    menu: { group: 'Reactions', label: 'Nod', order: 110 },
    pose(pose, context) {
        const strength = computeEnvelope(context.moveTime, 0.15, 0.85, 0.3);
        const bob = Math.sin(context.moveTime * 11);
        poseStanding(pose, context, 0.6);
        poseArm(pose, 'left', { down: 76, fwd: 2, twist: 12, bend: 14 });
        poseArm(pose, 'right', { down: 76, fwd: 2, twist: 12, bend: 14 });
        rotateBone(pose, 'neck', (3 + bob * 4) * strength, 0, 0);
        rotateBone(pose, 'head', (4 + bob * 8) * strength, 0, 0);
        pose.expr.joy = strength * 0.5;
        return { look: 1 };
    },
});

defineMove({
    name: 'shrug',
    meanings: ['unsure', 'dismiss'],
    duration: [1.35, 1.35],
    isFacingCursor: true,
    menu: { group: 'Reactions', label: 'Shrug', order: 120 },
    pose(pose, context) {
        const strength = computeEnvelope(context.moveTime, 0.25, 0.65, 0.45);
        poseStanding(pose, context, 0.4);
        for (const side of ['left', 'right']) {
            poseArm(pose, side, {
                down: 76 - 10 * strength,
                fwd: 8 * strength,
                twist: 12 - 46 * strength,
                bend: 14 + 62 * strength,
            });
        }
        rotateBone(pose, 'head', 2 * strength, 0, 8 * strength);
        pose.expr.smug = strength * 0.8;
        return { look: 1 };
    },
});

defineMove({
    name: 'laugh',
    meanings: ['amused', 'happy'],
    duration: [2.2, 2.2],
    isFacingCursor: true,
    menu: { group: 'Reactions', label: 'Laugh', order: 130 },
    pose(pose, context) {
        const strength = computeEnvelope(context.moveTime, 0.2, 1.5, 0.5);
        const bounce = Math.sin(context.moveTime * 17);
        poseStanding(pose, context, 0.4);
        pose.hips.y -= Math.abs(bounce) * 0.004 * strength;
        rotateBone(pose, 'spine', 1.5 + (6 + bounce * 2.5) * strength, 0, 0);
        rotateBone(pose, 'chest', bounce * 2 * strength, 0, 0);
        poseArm(pose, 'left', {
            down: 74,
            fwd: 10 * strength,
            twist: 20,
            bend: 18 + 22 * strength + bounce * 3 * strength,
        });
        poseArm(pose, 'right', { down: 80, fwd: 46 * strength, twist: 12 + 60 * strength, bend: 14 + 122 * strength });
        rotateBone(pose, 'head', (-7 + bounce * 2) * strength, 0, 4 * strength);
        pose.expr.joy = strength;
        pose.expr.mouth = 0.75 * strength;
        return { look: 1 };
    },
});

defineMove({
    name: 'cheer',
    meanings: ['excited', 'celebrate', 'happy'],
    duration: [1.95, 1.95],
    isFacingCursor: true,
    menu: { group: 'Reactions', label: 'Cheer', order: 140 },
    pose(pose, context) {
        const strength = computeEnvelope(context.moveTime, 0.25, 1.2, 0.5);
        const hop = Math.abs(Math.sin(context.moveTime * 8.5));
        const shake = Math.sin(context.moveTime * 17) * 6 * strength;
        poseStanding(pose, context, 0);
        crouch(pose, context.metrics, (1 - hop) * 0.16 * strength);
        pose.hips.y += hop * 0.04 * strength;
        raiseArm(pose, 'left', -72 + strength * 138 + shake, 18 * strength, 0);
        raiseArm(pose, 'right', -72 + strength * 138 - shake, 18 * strength, 0);
        rotateBone(pose, 'head', -6 * strength, 0, 0);
        pose.expr.joy = strength;
        pose.expr.mouth = 0.7 * strength;
        return { look: 1 };
    },
});

defineMove({
    name: 'clap',
    meanings: ['celebrate', 'impressed'],
    duration: [2.4, 2.4],
    isFacingCursor: true,
    menu: { group: 'Reactions', label: 'Clap', order: 150 },
    pose(pose, context) {
        const strength = computeEnvelope(context.moveTime, 0.3, 1.6, 0.5);
        const beat = Math.sin(context.moveTime * 15);
        poseStanding(pose, context, 0.3);
        // hands meet well out in front, clear of the chest whatever the build
        for (const side of ['left', 'right']) {
            poseArm(pose, side, {
                down: 76 - 8 * strength,
                fwd: 62 * strength,
                twist: 12 + 46 * strength,
                bend: 14 + (64 + beat * 9) * strength,
            });
        }
        rotateBone(pose, 'head', 2 * strength, 0, Math.sin(context.moveTime * 3) * 4 * strength);
        pose.expr.joy = strength;
        return { look: 1 };
    },
});

defineMove({
    name: 'bow',
    meanings: ['thanks', 'polite', 'goodbye'],
    duration: [2.3, 2.3],
    menu: { group: 'Reactions', label: 'Bow', order: 160 },
    pose(pose, context) {
        const strength = computeEnvelope(context.moveTime, 0.6, 0.9, 0.8);
        poseStanding(pose, context, 1 - strength);
        rotateBone(pose, 'spine', 1.5 + 30 * strength, 0, 0);
        rotateBone(pose, 'chest', 13 * strength, 0, 0);
        rotateBone(pose, 'neck', 6 * strength, 0, 0);
        rotateBone(pose, 'head', 8 * strength, 0, 0);
        for (const side of ['left', 'right']) {
            poseArm(pose, side,
                    { down: 78, fwd: 2 + 16 * strength, twist: 12 + 34 * strength, bend: 14 + 22 * strength });
        }
        pose.expr.blink = strength > 0.5 ? 1 : 0;
        return { look: 1 - strength };
    },
});
