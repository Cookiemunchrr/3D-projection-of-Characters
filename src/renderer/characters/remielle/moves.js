// Remielle's own moves: a prayer and a curtsy.
import { DEGREES, computeEnvelope, poseArm, poseLeg, poseStanding, rotateBone } from '../../moves/pose-kit.js';
import { defineMove } from '../../moves/registry.js';

// hands clasped before the chest, head bowed, eyes closed
defineMove({
    name: 'pray',
    meanings: ['hope', 'calm'],
    label: 'Pray',
    duration: [4.5, 8],
    isFacingCursor: true,
    enterLine: { chance: 0.4 },
    pose(pose, context) {
        poseStanding(pose, context, 0.25);
        poseArm(pose, 'left', { down: 72, fwd: 62, twist: 54, bend: 96 });
        poseArm(pose, 'right', { down: 72, fwd: 62, twist: 54, bend: 96 });
        rotateBone(pose, 'neck', 8, 0, 0);
        rotateBone(pose, 'head', 12 + Math.sin(context.clock * 0.9) * 1.5, 0, 0);
        pose.expr.blink = 1;
        return { look: 0, noBlink: true, breathe: 0.6 };
    },
});

// one foot drawn back, a dip of the knees, skirt held out
defineMove({
    name: 'curtsy',
    meanings: ['greet', 'thanks', 'polite'],
    label: 'Curtsy',
    duration: [2.6, 2.6],
    isFacingCursor: true,
    enterLine: { chance: 0.4 },
    pose(pose, context) {
        const strength = computeEnvelope(context.moveTime, 0.6, 0.9, 0.8);
        const { metrics } = context;
        poseStanding(pose, context, 1 - strength);
        const hipAngle = 20 * strength;
        const kneeAngle = 40 * strength;
        pose.hips.y -= metrics.upperLeg * (1 - Math.cos(hipAngle * DEGREES))
                + metrics.lowerLeg * (1 - Math.cos((kneeAngle - hipAngle) * DEGREES));
        poseLeg(pose, 'left', { out: 3, fwd: hipAngle, knee: kneeAngle, foot: hipAngle - kneeAngle });
        poseLeg(pose, 'right', {
            out: 3 - 8 * strength,
            fwd: hipAngle - 26 * strength,
            knee: kneeAngle + 4 * strength,
            foot: 38 * strength,
            turn: 14 * strength,
        });
        for (const side of ['left', 'right']) {
            poseArm(pose, side, {
                down: 76 - 20 * strength,
                fwd: 2 - 8 * strength,
                twist: 12 - 26 * strength,
                bend: 14 + 16 * strength,
            });
        }
        rotateBone(pose, 'spine', 1.5 + 7 * strength, 0, 0);
        rotateBone(pose, 'head', 10 * strength, 0, 3 * strength);
        pose.expr.joy = strength * 0.5;
        return { look: 1 - strength * 0.6 };
    },
});
