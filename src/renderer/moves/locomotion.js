// Moving around: walking, jumping and landing, falling, being carried.
// Walking, falling and dragging have no duration: the brain drives them.
import { crouch, poseArm, poseLeg, poseStanding, raiseArm, rotateBone, smoothStep } from './pose-kit.js';
import { defineMove } from './registry.js';

defineMove({
    name: 'walk',
    menu: { group: 'Idle', label: 'Take a walk', order: 290 },
    pose(pose, context) {
        const phase = context.walkPhase;
        const sin = Math.sin(phase); // + = left leg forward
        const cos = Math.cos(phase);
        // lowest as the feet spread at contact, highest as one passes the other
        pose.hips.y = Math.cos(2 * phase) * 0.008 - 0.006;
        pose.hips.x = cos * 0.008; // over the standing foot
        // pelvis swings with the legs, shoulders against it, head steady
        rotateBone(pose, 'hips', 1, sin * 7, cos * 3);
        rotateBone(pose, 'spine', 4, -sin * 6, -cos * 2.5);
        rotateBone(pose, 'chest', -1, -sin * 4, 0);
        rotateBone(pose, 'neck', 0, sin * 4, cos * 1);
        rotateBone(pose, 'head', -3 + Math.cos(2 * phase) * 1.5, sin * 2, 0);
        // the swinging leg folds at the knee; the planted one stays almost straight
        poseLeg(pose, 'left', {
            fwd: sin * 26 + 3, knee: Math.max(0, cos) * 50 + 6, foot: -sin * 10 - Math.max(0, cos) * 8, out: 1.5,
        });
        poseLeg(pose, 'right', {
            fwd: -sin * 26 + 3, knee: Math.max(0, -cos) * 50 + 6, foot: sin * 10 - Math.max(0, -cos) * 8, out: 1.5,
        });
        // arms swing against the legs, the forward swing bending the elbow more
        poseArm(pose, 'left', { down: 74, fwd: -sin * 26, twist: 18, bend: 20 + Math.max(0, -sin) * 20 });
        poseArm(pose, 'right', { down: 74, fwd: sin * 26, twist: 18, bend: 20 + Math.max(0, sin) * 20 });
        return { look: 0.25 };
    },
});

defineMove({
    name: 'jump',
    meanings: ['excited', 'celebrate'],
    duration: [1.1, 1.1],
    menu: { group: 'Reactions', label: 'Jump', order: 170 },
    pose(pose, context) {
        const time = context.moveTime;
        poseStanding(pose, context, 0);
        let lift = 0;
        if (time < 0.18) {
            crouch(pose, context.metrics, smoothStep(time / 0.18) * 0.7);
        } else if (time < 0.78) {
            const progress = (time - 0.18) / 0.6;
            const height = 4 * progress * (1 - progress);
            pose.hips.y = height * 0.2;
            lift = smoothStep(progress * 4);
            poseLeg(pose, 'left', { fwd: 16 * height, knee: 34 * height, out: 6 });
            poseLeg(pose, 'right', { fwd: 16 * height, knee: 34 * height, out: 6 });
        } else {
            const amount = (1 - smoothStep((time - 0.78) / 0.3)) * 0.6;
            crouch(pose, context.metrics, amount);
            lift = amount;
        }
        raiseArm(pose, 'left', -70 + lift * 128, lift * 12, 0);
        raiseArm(pose, 'right', -70 + lift * 128, lift * 12, 0);
        pose.expr.joy = time > 0.12 ? 1 : 0;
        pose.expr.mouth = time > 0.12 ? 0.7 : 0;
        return { look: 0.4 };
    },
});

defineMove({
    name: 'land',
    duration: [0.5, 0.5],
    pose(pose, context) {
        const amount = (1 - smoothStep(context.moveTime / 0.5)) * 0.85;
        poseStanding(pose, context, 0);
        crouch(pose, context.metrics, amount);
        poseArm(pose, 'left', { down: 58 + (1 - amount) * 18, fwd: 6, twist: 10, bend: 22 });
        poseArm(pose, 'right', { down: 58 + (1 - amount) * 18, fwd: 6, twist: 10, bend: 22 });
        pose.expr.blink = context.moveTime < 0.18 ? 1 : 0;
        return { look: 0.5 };
    },
});

defineMove({
    name: 'fall',
    pose(pose, context) {
        const flail = Math.sin(context.clock * 19);
        rotateBone(pose, 'spine', -6, 0, 0);
        raiseArm(pose, 'left', 42 + flail * 14, 18, 0);
        raiseArm(pose, 'right', 42 - flail * 14, 18, 0);
        poseLeg(pose, 'left', { fwd: 26 + flail * 14, knee: 48, out: 8 });
        poseLeg(pose, 'right', { fwd: 26 - flail * 14, knee: 48, out: 8 });
        pose.expr.surprised = 1;
        pose.expr.mouth = 0.9;
        return { look: 0 };
    },
});

defineMove({
    name: 'drag',
    pose(pose, context) {
        const swing = context.swing || 0;
        const kick = Math.sin(context.clock * 5);
        rotateBone(pose, 'hips', 0, 0, swing * 34);
        rotateBone(pose, 'spine', -3, 0, swing * 14);
        raiseArm(pose, 'left', 22 + kick * 6, 26, 6);
        raiseArm(pose, 'right', 22 - kick * 6, 26, 6);
        poseLeg(pose, 'left', { fwd: 10 + kick * 9, knee: 22 - kick * 9, out: 5 + swing * 12, foot: -25 });
        poseLeg(pose, 'right', { fwd: 10 - kick * 9, knee: 22 + kick * 9, out: 5 - swing * 12, foot: -25 });
        rotateBone(pose, 'head', 6, 0, -swing * 16);
        const isStartled = context.moveTime < 0.7;
        pose.expr.surprised = isStartled ? 1 : 0.25;
        pose.expr.mouth = isStartled ? 0.7 : 0.25;
        return { look: 0.3 };
    },
});
