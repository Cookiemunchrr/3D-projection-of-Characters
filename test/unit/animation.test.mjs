// Unit tests for the animation helpers: follow-through springs and the
// held-value timing used for idle life.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import { FollowThrough } from '../../src/renderer/animation/follow-through.js';
import { Pose } from '../../src/renderer/avatars/base.js';
import { computeHeld, computeWeightSide, findSegment } from '../../src/renderer/moves/pose-kit.js';

const AXIS_Y = new THREE.Vector3(0, 1, 0);

describe('FollowThrough', () => {
    it('apply_firstFrame_passesPoseThrough', () => {
        const springs = new FollowThrough();
        const pose = new Pose();
        pose.q.head.setFromAxisAngle(AXIS_Y, 0.8);
        const expected = pose.q.head.clone();
        springs.apply(pose, 1 / 60);
        assert.ok(pose.q.head.angleTo(expected) < 1e-6);
    });

    it('apply_targetChanges_lagsThenSettles', () => {
        const springs = new FollowThrough();
        springs.apply(new Pose(), 1 / 60);
        const target = new THREE.Quaternion().setFromAxisAngle(AXIS_Y, 0.8);
        let firstLag = null;
        for (let frame = 0; frame < 180; frame += 1) {
            const pose = new Pose();
            pose.q.head.copy(target);
            springs.apply(pose, 1 / 60);
            if (frame === 0) {
                firstLag = pose.q.head.angleTo(target);
            }
            if (frame === 179) {
                assert.ok(pose.q.head.angleTo(target) < 0.01, 'settles on the target');
            }
        }
        assert.ok(firstLag > 0.5, `lags behind at first (${firstLag})`);
    });

    it('apply_legs_untouched', () => {
        const springs = new FollowThrough();
        springs.apply(new Pose(), 1 / 60);
        const pose = new Pose();
        pose.q.leftUpperLeg.setFromAxisAngle(AXIS_Y, 0.5);
        const expected = pose.q.leftUpperLeg.clone();
        springs.apply(pose, 1 / 60);
        assert.ok(pose.q.leftUpperLeg.angleTo(expected) < 1e-6);
    });

    it('apply_longStall_staysFinite', () => {
        const springs = new FollowThrough();
        springs.apply(new Pose(), 1 / 60);
        const pose = new Pose();
        pose.q.leftHand.setFromAxisAngle(AXIS_Y, 2);
        springs.apply(pose, 5);
        const q = pose.q.leftHand;
        assert.ok([q.x, q.y, q.z, q.w].every(Number.isFinite));
    });
});

describe('held values', () => {
    it('computeHeld_withinSegment_holdsValue', () => {
        const timing = { minHold: 4, maxHold: 8, blend: 0.5, seed: 1 };
        const { segment, elapsed } = findSegment(100, 4, 8, 1);
        const start = 100 - elapsed;
        const value = computeHeld(start + 1, timing, (n) => n);
        assert.equal(value, segment);
        assert.equal(computeHeld(start + 2, timing, (n) => n), segment);
    });

    it('computeHeld_overTime_isContinuous', () => {
        const timing = { minHold: 2, maxHold: 5, blend: 0.6, seed: 4 };
        let previous = computeHeld(0, timing, (n) => n * 10);
        for (let time = 0.01; time < 120; time += 0.01) {
            const value = computeHeld(time, timing, (n) => n * 10);
            assert.ok(Math.abs(value - previous) < 1, `jump at ${time.toFixed(2)}: ${previous} → ${value}`);
            previous = value;
        }
    });

    it('computeWeightSide_overAMinute_usesBothLegs', () => {
        const sides = [];
        for (let time = 0; time < 60; time += 0.5) {
            sides.push(computeWeightSide(time));
        }
        assert.ok(sides.some((side) => side > 0.5) && sides.some((side) => side < -0.5));
        assert.ok(sides.every((side) => side >= -1 && side <= 1));
    });
});
