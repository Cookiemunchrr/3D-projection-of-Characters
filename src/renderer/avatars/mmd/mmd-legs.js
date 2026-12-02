// The two leg IK chains of an MMD model (足ＩＫ → 足首), used to keep the legs
// from passing through each other.
//
// Two places need it:
//   * a playing motion: its IK foot targets are pushed apart before solving
//     (see MIN_FOOT_GAP);
//   * a cross-fade between two poses (idle → dance, dance → idle, dance →
//     dance): blending each leg bone's rotation separately can swing the feet
//     through each other even when both end poses are fine, so during a fade
//     the feet travel in a straight line from where they were to where the
//     new pose puts them, and the legs are solved to follow.
import * as THREE from 'three';
import { CCDIKSolver } from 'three/examples/jsm/animation/CCDIKSolver.js';

// Closest the two feet may come, as a share of how far apart they stand at
// rest. IK offsets are absolute model units authored on another model's hips:
// a "feet together" key that leaves a gap on the source can put both feet on
// the same spot on a slimmer model. Feet together on the standard MMD
// proportions is about 0.3–0.4 of the rest gap.
const MIN_FOOT_GAP = 0.45;
const FLOATS_PER_BONE = 7; // position xyz + quaternion xyzw
const ANKLE_PATTERN = /足首|ankle/i;

const scratchVector = new THREE.Vector3();
const scratchPush = new THREE.Vector3();
const scratchLeft = new THREE.Vector3();
const scratchRight = new THREE.Vector3();
const scratchGrant = new THREE.Quaternion();

/**
 * The left and right leg IK chains of one MMD mesh.
 */
export class MMDLegs {
    /**
     * Returns the leg chains of `mesh`, or null when it has no left / right
     * pair of IK chains ending at an ankle.
     *
     * @param {THREE.SkinnedMesh} mesh The MMD mesh.
     * @param {Float32Array} restPose Rest position and rotation of every bone.
     * @return {MMDLegs | null} The legs.
     */
    static create(mesh, restPose) {
        const bones = mesh.skeleton.bones;
        const mmdData = mesh.geometry.userData.MMD || {};
        const restPositionOf = (index, out) => {
            out.set(0, 0, 0);
            for (let bone = bones[index]; bone && bone.isBone; bone = bone.parent) {
                const offset = bones.indexOf(bone) * FLOATS_PER_BONE;
                out.x += restPose[offset];
                out.y += restPose[offset + 1];
                out.z += restPose[offset + 2];
            }
            return out;
        };
        const legChains = (mmdData.iks || []).filter((chain) => {
            return bones[chain.effector] && ANKLE_PATTERN.test(bones[chain.effector].name) && chain.links.length >= 2;
        });
        const sideOf = (chain) => restPositionOf(chain.target, scratchVector).x;
        const left = legChains.filter((chain) => sideOf(chain) > 0).sort((a, b) => sideOf(a) - sideOf(b))[0];
        const right = legChains.filter((chain) => sideOf(chain) < 0).sort((a, b) => sideOf(b) - sideOf(a))[0];
        if (!left || !right) {
            return null;
        }
        const restAxis = restPositionOf(left.target, new THREE.Vector3())
                .sub(restPositionOf(right.target, scratchVector))
                .setY(0);
        const restGap = restAxis.length();
        if (restGap < 1e-4) {
            return null;
        }
        return new MMDLegs(mesh, restPose, [left, right], restGap * MIN_FOOT_GAP, restAxis.divideScalar(restGap));
    }

    /**
     * Wraps two leg chains (use MMDLegs.create).
     *
     * @param {THREE.SkinnedMesh} mesh The MMD mesh.
     * @param {Float32Array} restPose Rest position and rotation of every bone.
     * @param {object[]} chains The [left, right] PMX IK chains.
     * @param {number} minGap Closest the feet may come, model units.
     * @param {THREE.Vector3} restAxis Unit vector from the right foot to the left at rest.
     */
    constructor(mesh, restPose, chains, minGap, restAxis) {
        const bones = mesh.skeleton.bones;
        this.#mesh = mesh;
        this.#restPose = restPose;
        this.#minGap = minGap;
        this.#restAxis = restAxis;
        this.#targets = chains.map((chain) => bones[chain.target]);
        this.#ankles = chains.map((chain) => bones[chain.effector]);
        this.#solver = new CCDIKSolver(mesh, chains);
        const legBoneIndices = new Set(chains.flatMap((chain) => [chain.effector, ...chain.links.map((l) => l.index)]));
        this.#legGrants = (mesh.geometry.userData.MMD.grants || []).filter((grant) => {
            return !grant.isLocal && grant.affectRotation && legBoneIndices.has(grant.parentIndex)
                    && bones[grant.index];
        });
    }

    #mesh;
    #restPose;
    #minGap;
    #restAxis;
    #targets; // [left, right] IK target bones
    #ankles; // [left, right] effector bones
    #solver;
    #legGrants; // append-rotation links fed by the leg bones (the D-bones)

    /** The [left, right] IK target bones. */
    get targets() {
        return this.#targets;
    }

    /**
     * Pushes two foot points apart (both evenly, on the floor plane) when they
     * are closer than the minimum gap. Points are in mesh space and changed in place.
     *
     * @param {THREE.Vector3} left Left foot.
     * @param {THREE.Vector3} right Right foot.
     */
    separate(left, right) {
        scratchPush.subVectors(left, right).setY(0);
        const gap = scratchPush.length();
        if (gap >= this.#minGap) {
            return;
        }
        if (gap > 1e-4) {
            scratchPush.divideScalar(gap);
        } else {
            scratchPush.copy(this.#restAxis);
        }
        scratchPush.multiplyScalar((this.#minGap - gap) / 2);
        left.add(scratchPush);
        right.sub(scratchPush);
    }

    /**
     * Pushes the IK targets apart where a motion keyed them too close. World
     * matrices must be current.
     */
    separateTargets() {
        this.#readMeshPosition(this.#targets[0], scratchLeft);
        this.#readMeshPosition(this.#targets[1], scratchRight);
        this.separate(scratchLeft, scratchRight);
        this.#placeBone(this.#targets[0], scratchLeft);
        this.#placeBone(this.#targets[1], scratchRight);
    }

    /**
     * Writes where the ankles are now, in mesh space. World matrices must be current.
     *
     * @param {THREE.Vector3} outLeft Receives the left ankle.
     * @param {THREE.Vector3} outRight Receives the right ankle.
     */
    readAnkles(outLeft, outRight) {
        this.#readMeshPosition(this.#ankles[0], outLeft);
        this.#readMeshPosition(this.#ankles[1], outRight);
    }

    /**
     * Bends the legs (from their current pose) so the ankles reach the given
     * points, kept apart, and updates the D-bones that follow the legs. World
     * matrices must be current.
     *
     * @param {THREE.Vector3} left Left ankle goal, mesh space.
     * @param {THREE.Vector3} right Right ankle goal, mesh space.
     */
    solveTo(left, right) {
        scratchLeft.copy(left);
        scratchRight.copy(right);
        this.separate(scratchLeft, scratchRight);
        this.#placeBone(this.#targets[0], scratchLeft);
        this.#placeBone(this.#targets[1], scratchRight);
        this.#solver.update();
        this.#reapplyLegGrants();
    }

    // A D-bone's own rotation is its rest rotation (they are not keyed), plus
    // its share of the leg bone it follows.
    #reapplyLegGrants() {
        const bones = this.#mesh.skeleton.bones;
        for (const grant of this.#legGrants) {
            const bone = bones[grant.index];
            bone.quaternion.fromArray(this.#restPose, grant.index * FLOATS_PER_BONE + 3);
            bone.quaternion.multiply(scratchGrant.identity().slerp(bones[grant.parentIndex].quaternion, grant.ratio));
        }
    }

    #readMeshPosition(bone, out) {
        bone.getWorldPosition(out);
        return this.#mesh.worldToLocal(out);
    }

    // Puts `bone` at `point` (mesh space) and refreshes its world matrix.
    #placeBone(bone, point) {
        scratchVector.copy(point);
        this.#mesh.localToWorld(scratchVector);
        bone.parent.worldToLocal(scratchVector);
        bone.position.copy(scratchVector);
        bone.updateMatrixWorld(true);
    }
}
