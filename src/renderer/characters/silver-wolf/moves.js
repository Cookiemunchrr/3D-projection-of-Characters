// Silver Wolf's own moves: her handheld, bubble gum, "aether editing" and the
// hand-on-hip stance.
import { poseArm, poseLeg, poseSitting, poseStanding, rotateBone, smoothStep } from '../../moves/pose-kit.js';
import { defineMove } from '../../moves/registry.js';

// weight on one leg, hand on hip — her default "unimpressed" stance
defineMove({
    name: 'smug',
    meanings: ['proud', 'dismiss'],
    label: 'Unimpressed',
    duration: [4, 9],
    isFacingCursor: true,
    pose(pose, context) {
        poseStanding(pose, context, 0.5);
        pose.hips.x = 0.012;
        rotateBone(pose, 'hips', 0, 0, 4);
        rotateBone(pose, 'spine', 1, 0, -5);
        poseLeg(pose, 'left', { out: 1, fwd: -1 });
        poseLeg(pose, 'right', { out: 9, fwd: 6, knee: 10, foot: -4 });
        poseArm(pose, 'left', { down: 52, fwd: -16, twist: 62, bend: 96 });
        poseArm(pose, 'right', { down: 78, fwd: 3, twist: 10, bend: 10 });
        rotateBone(pose, 'head', -2, 0, 5);
        pose.expr.smug = 1;
        return { look: 0.8 };
    },
});

// sitting with a handheld console
defineMove({
    name: 'game',
    meanings: ['play', 'bored'],
    label: 'Play a game',
    duration: [14, 34],
    isSeated: true,
    pose(pose, context) {
        poseSitting(pose, context);
        const mash = Math.sin(context.clock * 13);
        rotateBone(pose, 'spine', 6, 0, 0);
        rotateBone(pose, 'chest', 3, 0, Math.sin(context.clock * 0.7) * 2);
        poseArm(pose, 'left', { down: 76, fwd: 34, twist: 40, bend: 96 + mash * 1.5 });
        poseArm(pose, 'right', { down: 76, fwd: 34, twist: 40, bend: 96 - mash * 1.5 });
        rotateBone(pose, 'neck', 4, 0, 0);
        rotateBone(pose, 'head', 8, 0, Math.sin(context.clock * 0.45) * 3);
        pose.expr.smug = 0.5;
        return { look: 0.12, console: 1 };
    },
});

// blowing bubble gum (the brain grows the bubble and pops it)
defineMove({
    name: 'gum',
    meanings: ['bored', 'playful'],
    label: 'Bubble gum',
    duration: [4.4, 4.4],
    pose(pose, context) {
        poseStanding(pose, context, 0.6);
        poseArm(pose, 'left', { down: 82, fwd: -14, twist: 0, bend: 20 });
        poseArm(pose, 'right', { down: 82, fwd: -14, twist: 0, bend: 20 });
        rotateBone(pose, 'head', -5, 0, 4);
        pose.expr.mouth = 0.3;
        if (context.gumPop > 0) {
            pose.expr.surprised = context.gumPop;
            pose.expr.blink = context.gumPop;
        }
        return { look: 0.4, gum: context.gumSize || 0 };
    },
});

// "aether editing": gauntlet out, holo panel up
defineMove({
    name: 'hack',
    meanings: ['focus'],
    label: 'Hack something',
    duration: [4, 7],
    enterLine: { chance: 0.7 },
    pose(pose, context) {
        poseStanding(pose, context, 0.5);
        rotateBone(pose, 'spine', 1, -8, 0);
        poseArm(pose, 'left', { down: 80, fwd: -6, twist: 10, bend: 14 });
        poseArm(pose, 'right', { down: 26, fwd: 58, twist: 10, bend: 28 + Math.sin(context.clock * 9) * 5 });
        rotateBone(pose, 'rightHand', 0, 0, Math.sin(context.clock * 7) * 8);
        rotateBone(pose, 'head', 2, -10, -3);
        pose.expr.smug = 1;
        return { look: 0.15, holo: smoothStep(context.moveTime * 3) };
    },
});
