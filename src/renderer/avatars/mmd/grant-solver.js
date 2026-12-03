// PMX "append rotation" (付与) links: a bone that copies a share of another
// bone's rotation — the D-bones that actually skin the legs follow the leg
// bones we pose, eyes follow a shared eye bone, and so on.
import * as THREE from 'three';

// "Cancel" bones (腰キャンセル) undo the waist's rotation for the legs, so a
// motion can sway the waist without moving the feet. Procedural poses are
// authored on a pelvis that carries the legs, so they skip these links.
const CANCEL_BONE_PATTERN = /キャンセル|cancel/i;

/**
 * Applies a model's append-rotation links after the skeleton has been posed.
 */
export class GrantSolver {
    /**
     * Creates a solver for `mesh`.
     *
     * @param {THREE.SkinnedMesh} mesh The MMD mesh.
     * @param {object[]} grants The PMX grant entries (from MMDLoader's userData.MMD.grants).
     */
    constructor(mesh, grants) {
        this.#bones = mesh.skeleton.bones;
        this.#grants = (grants || []).filter((grant) => {
            return !grant.isLocal && grant.affectRotation && this.#bones[grant.index] && this.#bones[grant.parentIndex];
        });
        this.#poseGrants = this.#grants.filter((grant) => !CANCEL_BONE_PATTERN.test(this.#bones[grant.index].name));
    }

    #bones;
    #grants;
    #poseGrants;
    #scratch = new THREE.Quaternion();

    /** Whether the model has any links at all. */
    get hasGrants() {
        return this.#grants.length > 0;
    }

    /**
     * Applies the links to the current local rotations.
     *
     * @param {boolean} shouldIncludeCancels False for procedural poses (see CANCEL_BONE_PATTERN).
     */
    update(shouldIncludeCancels = true) {
        const grants = shouldIncludeCancels ? this.#grants : this.#poseGrants;
        for (const grant of grants) {
            this.#scratch.identity().slerp(this.#bones[grant.parentIndex].quaternion, grant.ratio);
            this.#bones[grant.index].quaternion.multiply(this.#scratch);
        }
    }
}
