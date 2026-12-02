// Sitting on the floor edge and napping.
import { poseArm, poseSitting, rotateBone } from './pose-kit.js';
import { defineMove } from './registry.js';

defineMove({
    name: 'sit',
    meanings: ['relax'],
    duration: [8, 18],
    isSeated: true,
    menu: { group: 'Idle', label: 'Sit', order: 270 },
    pose(pose, context) {
        poseSitting(pose, context);
        rotateBone(pose, 'spine', 8, 0, 0);
        rotateBone(pose, 'chest', 4, 0, 0);
        poseArm(pose, 'left', { down: 70, fwd: 28, twist: 20, bend: 30 });
        poseArm(pose, 'right', { down: 70, fwd: 28, twist: 20, bend: 30 });
        rotateBone(pose, 'head', -4, 0, Math.sin(context.clock * 0.6) * 3);
        return { look: 0.8 };
    },
});

defineMove({
    name: 'sleep',
    meanings: ['tired'],
    duration: [25, 60],
    isSeated: true,
    enterLine: { chance: 1, ms: 3000 },
    menu: { group: 'Idle', label: 'Nap', order: 280 },
    pose(pose, context) {
        poseSitting(pose, context);
        const breathe = Math.sin(context.clock * 1.1);
        rotateBone(pose, 'spine', 8 + breathe * 1.2, 0, 3);
        rotateBone(pose, 'chest', 4 + breathe, 0, 2);
        poseArm(pose, 'left', { down: 80, fwd: 14, twist: 18, bend: 26 });
        poseArm(pose, 'right', { down: 80, fwd: 14, twist: 18, bend: 26 });
        rotateBone(pose, 'neck', 8, 0, 4);
        rotateBone(pose, 'head', 14 + breathe * 1.5, 0, 9);
        pose.expr.sleepy = 1;
        return { look: 0, noBlink: true, breathe: 0 };
    },
});
