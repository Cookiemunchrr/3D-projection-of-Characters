// Things she does now and then while standing around.
import {
    clamp, computeDrift, computeEnvelope, crouch, poseArm, poseLeg, poseStanding, raiseArm, rotateBone,
} from './pose-kit.js';
import { defineMove } from './registry.js';

// arms overhead, lean back, yawn
defineMove({
    name: 'stretch',
    meanings: ['tired', 'relax'],
    duration: [3.5, 3.5],
    enterLine: { chance: 0.4 },
    menu: { group: 'Idle', label: 'Stretch', order: 200 },
    pose(pose, context) {
        const strength = computeEnvelope(context.moveTime, 0.9, 1.7, 0.9);
        poseStanding(pose, context, 1 - strength * 0.8);
        pose.hips.y += 0.008 * strength;
        rotateBone(pose, 'spine', 1.5 - 9 * strength, 0, 0);
        rotateBone(pose, 'chest', -6 * strength, 0, 0);
        const wobble = Math.sin(context.moveTime * 2.4) * 4 * strength;
        raiseArm(pose, 'left', -72 + strength * 148 + wobble, strength * 16, 4 * strength);
        raiseArm(pose, 'right', -72 + strength * 148 - wobble, strength * 16, 4 * strength);
        rotateBone(pose, 'head', -9 * strength, 0, wobble * 0.5);
        pose.expr.sleepy = strength * 0.85;
        pose.expr.mouth = computeEnvelope(context.moveTime, 1.1, 0.9, 0.6) * 0.55;
        return { look: 1 - strength, noBlink: strength > 0.4 };
    },
});

// hand to the chin, other arm across the waist
defineMove({
    name: 'think',
    meanings: ['think', 'unsure'],
    duration: [4, 7.5],
    isFacingCursor: true,
    menu: { group: 'Idle', label: 'Think', order: 210 },
    pose(pose, context) {
        poseStanding(pose, context, 0.5);
        poseArm(pose, 'right', { down: 82, fwd: 68, twist: 62, bend: 140 });
        poseArm(pose, 'left', { down: 74, fwd: 20, twist: 78, bend: 92 });
        rotateBone(pose, 'head', 5, 4, -6 + Math.sin(context.clock * 0.6) * 2);
        pose.expr.smug = 0.25;
        return { look: 0.35 };
    },
});

// hands behind the back, rocking heel to toe and looking around
defineMove({
    name: 'rock',
    meanings: ['wait', 'bored'],
    duration: [4.5, 8],
    menu: { group: 'Idle', label: 'Rock on her heels', order: 220 },
    pose(pose, context) {
        const rocking = Math.sin(context.clock * 1.7);
        poseStanding(pose, context, 0.3);
        pose.hips.z = rocking * 0.011;
        pose.hips.y += Math.max(0, rocking) * 0.006;
        rotateBone(pose, 'hips', rocking * 2.2, 0, 0);
        poseLeg(pose, 'left', { out: 2.5, fwd: rocking * 2.2, foot: -rocking * 7 });
        poseLeg(pose, 'right', { out: 2.5, fwd: rocking * 2.2, foot: -rocking * 7 });
        poseArm(pose, 'left', { down: 84, fwd: -28, twist: -24, bend: 36 });
        poseArm(pose, 'right', { down: 84, fwd: -28, twist: -24, bend: 36 });
        rotateBone(pose, 'head', -3, computeDrift(context.clock, 0.5, 0.23) * 12, rocking * 1.5);
        return { look: 0.45 };
    },
});

// leaning in for a closer look at the screen, hands on the knees
defineMove({
    name: 'peek',
    meanings: ['curious'],
    duration: [3, 5],
    menu: { group: 'Idle', label: 'Lean in', order: 230 },
    pose(pose, context) {
        poseStanding(pose, context, 0.2);
        crouch(pose, context.metrics, 0.2);
        rotateBone(pose, 'spine', 26, 0, 0);
        rotateBone(pose, 'chest', 8, 0, 0);
        poseArm(pose, 'left', { down: 84, fwd: 34, twist: 16, bend: 8 });
        poseArm(pose, 'right', { down: 84, fwd: 34, twist: 16, bend: 8 });
        rotateBone(pose, 'neck', -10, 0, 0);
        rotateBone(pose, 'head', -16, 0, Math.sin(context.clock * 0.8) * 4);
        pose.expr.surprised = 0.2;
        return { look: 1 };
    },
});

// idly swinging a foot at nothing
defineMove({
    name: 'kick',
    meanings: ['bored', 'playful'],
    duration: [1.75, 1.75],
    menu: { group: 'Idle', label: 'Swing a foot', order: 240 },
    pose(pose, context) {
        const strength = computeEnvelope(context.moveTime, 0.35, 0.9, 0.5);
        const swing = Math.sin(clamp((context.moveTime - 0.3) / 1.1, 0, 1) * Math.PI * 2);
        poseStanding(pose, context, 0.2);
        pose.hips.x = 0.014 * strength;
        rotateBone(pose, 'hips', 0, 0, 3.5 * strength);
        rotateBone(pose, 'spine', 1.5, 0, -4 * strength);
        poseLeg(pose, 'left', { out: 1.5 });
        poseLeg(pose, 'right', {
            out: 4 * strength,
            fwd: (8 + swing * 26) * strength,
            knee: (10 - swing * 8) * strength,
            foot: -10 * strength,
        });
        poseArm(pose, 'left', { down: 84, fwd: -24, twist: -20, bend: 32 });
        poseArm(pose, 'right', { down: 84, fwd: -24, twist: -20, bend: 32 });
        rotateBone(pose, 'head', 8 * strength, 0, -3 * strength);
        return { look: 0.3 };
    },
});

// a turn on the spot — the brain supplies the rotation
defineMove({
    name: 'spin',
    meanings: ['happy', 'playful'],
    duration: [1.7, 1.7],
    menu: { group: 'Idle', label: 'Spin', order: 250 },
    pose(pose, context) {
        const strength = computeEnvelope(context.moveTime, 0.3, 1.0, 0.4);
        poseStanding(pose, context, 0);
        pose.hips.y += 0.01 * strength;
        raiseArm(pose, 'left', -72 + strength * 58, 6 * strength, 0);
        raiseArm(pose, 'right', -72 + strength * 58, 6 * strength, 0);
        poseLeg(pose, 'left', { out: 2, foot: 10 * strength });
        poseLeg(pose, 'right', { out: 2 + 6 * strength, fwd: 6 * strength, knee: 16 * strength, foot: 10 * strength });
        pose.expr.joy = strength * 0.8;
        return { look: 0 };
    },
});
