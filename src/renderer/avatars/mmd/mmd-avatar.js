// MMD (PMX / PMD) avatars — the format HoYoverse publishes its official
// character models in. Uses three's MMDLoader for the mesh and toon materials,
// our RetargetRig for procedural poses, MMDMotion for .vmd motions and
// MMDPhysicsDriver (ammo.js) for hair and cloth.
import * as THREE from 'three';
import { MMDLoader } from 'three/examples/jsm/loaders/MMDLoader.js';
import { Avatar, fitToUnitHeight, visibleBounds } from '../base.js';
import { REQUIRED_BONES, RetargetRig, mapGenericBones, mapMMDBones } from '../rig.js';
import { GrantSolver } from './grant-solver.js';
import { MMDLegs } from './mmd-legs.js';
import { loadMMDMotion } from './mmd-motion.js';
import { MMDPhysicsDriver, ensureAmmo } from './mmd-physics.js';
import { applyMMDShading } from './mmd-shading.js';

const BLEND_SECONDS = 0.4; // cross-fade between procedural animation and a motion
const EYE_BONE_NAMES = [['左目', '右目'], ['両目']]; // per-eye bones first; the shared one if that is all
const EYE_MAX_YAW = 0.32; // radians the eyes turn at most sideways
const EYE_MAX_PITCH = 0.18; // …and up / down
const EYE_EASE_RATE = 14; // 1 / s: eyes are quick
const HIDDEN_OPACITY = 0.01;
const FLOATS_PER_BONE = 7; // position xyz + quaternion xyzw

// Standard MMD morph names for the expressions we drive.
const MORPH_NAMES = {
    blink: ['まばたき'],
    joy: ['笑い', 'にこり', 'ウィンク'],
    surprised: ['びっくり', '驚き', 'びっくり2'],
    mouth: ['あ', 'あ２', 'あ2'],
    smug: ['にやり', 'にやり２', 'にこり'],
};

const scratchFrom = new THREE.Quaternion();
const scratchTo = new THREE.Quaternion();
const scratchLeftGoal = new THREE.Vector3();
const scratchEyeTurn = new THREE.Quaternion();
const scratchEyeEuler = new THREE.Euler();
const scratchRightGoal = new THREE.Vector3();

/**
 * Loads a PMX / PMD file as an avatar.
 *
 * @param {string} url Model URL (textures are resolved next to it).
 * @param {string} [label] Name to show for it.
 * @return {Promise<MMDAvatar>} The avatar; `missingFiles` resolves with textures that failed to load.
 */
export async function loadMMDAvatar(url, label) {
    // Textures keep loading after the mesh is ready. Collect the ones that are
    // not there (usually renamed by an unzip tool) so the user can be told why
    // the model looks white instead of guessing.
    const missingFiles = [];
    const manager = new THREE.LoadingManager();
    manager.onError = (failedUrl) => {
        if (failedUrl === url) {
            return;
        }
        let name = String(failedUrl).split(/[?#]/)[0].split('/').pop();
        try {
            name = decodeURIComponent(name);
        } catch {
            // keep the raw name
        }
        if (!missingFiles.includes(name)) {
            missingFiles.push(name);
        }
    };
    const texturesDone = new Promise((resolve) => {
        manager.onLoad = () => resolve(missingFiles);
    });

    const loader = new MMDLoader(manager);
    const [mesh, ammo] = await Promise.all([loader.loadAsync(url), ensureAmmo()]);
    const avatar = new MMDAvatar(mesh, Boolean(ammo));
    avatar.label = label || mesh.name || 'MMD model';
    avatar.missingFiles = texturesDone;
    return avatar;
}

/**
 * An MMD model posed by procedural moves or by .vmd motions, with physics.
 */
export class MMDAvatar extends Avatar {
    /**
     * Wraps a loaded MMD mesh.
     *
     * @param {THREE.SkinnedMesh} mesh Mesh from MMDLoader.
     * @param {boolean} hasAmmo Whether ammo.js loaded (physics needs it).
     */
    constructor(mesh, hasAmmo) {
        super();
        this.kind = 'mmd';
        this.lighting = 'mmd';
        this.mesh = mesh;
        mesh.frustumCulled = false;

        // Measure only what is drawn: hidden morph-toggled parts must not set the height...
        const { fit, scale, halfWidth } = fitToUnitHeight(mesh, { x: 0, z: 0 }, true, visibleBounds(mesh));
        this.halfWidth = halfWidth;
        this.unitsPerHeight = 1 / scale;
        this.root.add(fit);
        this.root.updateMatrixWorld(true);
        // ...and do not draw (or outline) them either: nothing here switches them on.
        for (const material of [].concat(mesh.material)) {
            if (material.opacity <= HIDDEN_OPACITY) {
                material.visible = false;
            }
            applyMMDShading(material);
        }

        this.rig = new RetargetRig(this.root, this.#mapBones());
        this.humanoid = this.rig.complete;
        this.metrics = this.rig.metrics;
        this.restPose = this.#recordRestPose();
        this.#posed = this.restPose.slice();
        this.#blendFrom = this.restPose.slice();

        const mmdData = mesh.geometry.userData.MMD || {};
        this.#grants = new GrantSolver(mesh, mmdData.grants);
        this.#legs = MMDLegs.create(mesh, this.restPose);
        this.#physicsDriver = this.#createPhysics(hasAmmo, mmdData);
        this.#morphIndices = this.#findMorphs();
        this.#eyeBones = this.#findEyeBones();
    }

    /** Loaded motions by slot: 'dance', and 'clip' (an idle clip). */
    motions = {};
    #loadRequests = new Map(); // slot → number of the latest load (or clear) asked for
    #grants;
    #legs; // leg IK chains, or null (see mmd-legs.js)
    #fadeFromAnkles = [new THREE.Vector3(), new THREE.Vector3()]; // mesh space, when the fade began
    #fadeToAnkles = [new THREE.Vector3(), new THREE.Vector3()];
    #physicsDriver;
    #isPhysicsEnabled = true;
    #morphIndices;
    #selectedMotion = null; // chosen for playback by setMotionTime
    #playingMotion = null; // what applyPose last played
    #motionTime = -1; // < 0: not playing
    #isMotionPlaying = false;
    #posed; // last finished pose (before physics), the start of the next fade
    #blendFrom;
    // Seconds into the current cross-fade, counted in frame time (update's dt)
    // rather than wall-clock time, so a stall (hidden window, debugger) slows a
    // fade down instead of skipping it.
    #blendSeconds = Infinity;
    #isDisposed = false;
    #eyeBones = [];
    #eyeYaw = 0;
    #eyePitch = 0;
    #lastLookAt = 0;

    /** The MMDPhysics instance, or null without physics (for tests and diagnostics). */
    get physics() {
        return this.#physicsDriver ? this.#physicsDriver.physics : null;
    }

    /** Whether a .vmd motion is posing the model now. */
    get isMotionPlaying() {
        return this.#isMotionPlaying;
    }

    #mapBones() {
        const bones = this.mesh.skeleton.bones;
        let boneMap = mapMMDBones(bones);
        if (!REQUIRED_BONES.every((name) => boneMap[name])) {
            // not MMD naming at all (some converted models keep Mixamo / Unity names)
            boneMap = { ...mapGenericBones(this.mesh), ...boneMap };
        }
        return boneMap;
    }

    #recordRestPose() {
        const bones = this.mesh.skeleton.bones;
        const restPose = new Float32Array(bones.length * FLOATS_PER_BONE);
        bones.forEach((bone, i) => {
            bone.position.toArray(restPose, i * FLOATS_PER_BONE);
            bone.quaternion.toArray(restPose, i * FLOATS_PER_BONE + 3);
        });
        return restPose;
    }

    #createPhysics(hasAmmo, mmdData) {
        if (!hasAmmo || !mmdData.rigidBodies || !mmdData.rigidBodies.length) {
            return null;
        }
        try {
            return new MMDPhysicsDriver(this.mesh, mmdData, this.unitsPerHeight);
        } catch (error) {
            console.warn('[pet] MMD physics disabled:', error);
            return null;
        }
    }

    #findMorphs() {
        const indices = {};
        const dictionary = this.mesh.morphTargetDictionary || {};
        for (const [expression, names] of Object.entries(MORPH_NAMES)) {
            const found = names.find((name) => dictionary[name] !== undefined);
            if (found !== undefined) {
                indices[expression] = dictionary[found];
            }
        }
        return indices;
    }

    #findEyeBones() {
        const bones = this.mesh.skeleton.bones;
        for (const names of EYE_BONE_NAMES) {
            const found = names.map((name) => bones.find((bone) => bone.name === name)).filter(Boolean);
            if (found.length === names.length) {
                return found;
            }
        }
        return [];
    }

    /**
     * Turns the eyes toward `point` (the head already turns part of the way),
     * eased and within what eyes can do. Call after applyPose.
     *
     * @param {THREE.Vector3} point Look target in the avatar's space (x sideways, y up, z toward the viewer).
     */
    setLookTarget(point) {
        if (!this.#eyeBones.length || !point) {
            return;
        }
        const now = performance.now();
        const dt = this.#lastLookAt ? Math.min(0.1, (now - this.#lastLookAt) / 1000) : 0;
        this.#lastLookAt = now;
        const distance = Math.max(0.5, point.z);
        const yawGoal = THREE.MathUtils.clamp(Math.atan2(point.x, distance) - this.yaw, -EYE_MAX_YAW, EYE_MAX_YAW);
        const headHeight = this.metrics.headY;
        const pitchGoal = THREE.MathUtils.clamp(-Math.atan2(point.y - headHeight, distance), -EYE_MAX_PITCH,
                EYE_MAX_PITCH);
        const ease = 1 - Math.exp(-dt * EYE_EASE_RATE);
        this.#eyeYaw += (yawGoal - this.#eyeYaw) * ease;
        this.#eyePitch += (pitchGoal - this.#eyePitch) * ease;
        scratchEyeTurn.setFromEuler(scratchEyeEuler.set(this.#eyePitch, this.#eyeYaw, 0, 'YXZ'));
        for (const bone of this.#eyeBones) {
            bone.quaternion.premultiply(scratchEyeTurn);
        }
    }

    /**
     * Turns the mesh itself (not the wrapper) so the physics feels the spin.
     *
     * @param {number} yaw Radians.
     */
    setYaw(yaw) {
        this.yaw = yaw;
        this.mesh.rotation.y = yaw;
    }

    /**
     * Applies user options.
     *
     * @param {{physics?: boolean}} options Whether hair / cloth physics runs.
     */
    setOptions(options) {
        if (options.physics === undefined || options.physics === this.#isPhysicsEnabled) {
            return;
        }
        this.#isPhysicsEnabled = options.physics;
        if (this.#physicsDriver && this.#isPhysicsEnabled) {
            this.#physicsDriver.requestReset();
        }
    }

    /**
     * Loads a .vmd for this model into `slot`, replacing what was there.
     *
     * @param {string} url Motion URL.
     * @param {string} slot 'dance' or 'clip'.
     * @return {Promise<{duration: number, reach: number, ik: boolean, baked: boolean, bones: number}>} What the
     *         caller needs to stage it: length in seconds, sideways travel in body heights, whether it drives
     *         IK / is a baked motion, and how many of its bones this model has.
     */
    async loadMotion(url, slot = 'dance') {
        // Loads finish in any order; only the latest request for a slot may fill it,
        // or a slow, older file would replace the one asked for since.
        const request = this.#nextLoadRequest(slot);
        const motion = await loadMMDMotion(url, this.mesh, {
            restPose: this.restPose,
            applyGrants: () => this.#grants.update(),
            legs: this.#legs,
        }, { isWanted: () => !this.#isDisposed && request === this.#loadRequests.get(slot) });
        if (this.#isDisposed) {
            motion.dispose();
            throw new Error('the model was replaced while the motion was loading');
        }
        if (request !== this.#loadRequests.get(slot)) {
            motion.dispose();
            const error = new Error(`a newer ${slot} motion was asked for while this one was loading`);
            error.isSuperseded = true;
            throw error;
        }
        this.#replaceMotion(slot, motion);
        return {
            duration: motion.duration,
            reach: motion.reach / this.unitsPerHeight,
            ik: Boolean(motion.ik),
            baked: Boolean(motion.root),
            bones: motion.keyedBones,
        };
    }

    /**
     * Empties `slot` and cancels any load into it that is still running.
     *
     * @param {string} slot 'dance' or 'clip'.
     */
    clearMotion(slot = 'dance') {
        this.#nextLoadRequest(slot);
        this.#replaceMotion(slot, null);
    }

    #nextLoadRequest(slot) {
        const request = (this.#loadRequests.get(slot) || 0) + 1;
        this.#loadRequests.set(slot, request);
        return request;
    }

    #replaceMotion(slot, motion) {
        const previous = this.motions[slot];
        if (motion) {
            this.motions[slot] = motion;
        } else {
            delete this.motions[slot];
        }
        if (previous && this.#selectedMotion === previous) {
            this.#selectedMotion = null;
            this.#motionTime = -1;
        }
        if (previous) {
            previous.dispose();
        }
    }

    /**
     * Returns whether a motion is loaded in `slot`.
     *
     * @param {string} slot 'dance' or 'clip'.
     * @return {boolean} True when loaded.
     */
    hasMotion(slot = 'dance') {
        return Boolean(this.motions[slot]);
    }

    /**
     * Selects the motion to play and where in it.
     *
     * @param {number} time Seconds into the motion; negative plays none.
     * @param {string} slot 'dance' or 'clip'.
     */
    setMotionTime(time, slot = 'dance') {
        const motion = time >= 0 ? this.motions[slot] : null;
        this.#selectedMotion = motion || null;
        this.#motionTime = motion ? time : -1;
    }

    /**
     * Poses the skeleton: the selected motion if one is playing, otherwise the
     * procedural `pose`, cross-faded whenever the source changes.
     *
     * @param {Pose} pose The procedural pose of this frame.
     */
    applyPose(pose) {
        const isPlaying = Boolean(this.#selectedMotion) && this.#motionTime >= 0;
        const source = isPlaying ? this.#selectedMotion : null;
        if (source !== this.#playingMotion) {
            this.#startFade(source);
        }
        this.#resetToRest();
        // Build each source's finished pose (IK solved, append rotations applied)
        // and only then blend. Blending the keys before IK let the solver snap the
        // legs to the motion's foot targets on the very first frame, and a fade
        // out started from legs that had never been through IK.
        if (isPlaying) {
            this.#selectedMotion.apply(this.#motionTime);
        } else {
            if (this.humanoid) {
                this.rig.apply(pose);
            } else if (this.rig.entries.hips) {
                this.rig.entries.hips.node.position.add(pose.hips);
            }
            this.#grants.update(false);
        }
        this.#blendAndRecordPose();
        this.#applyExpressions(pose.expr);
    }

    // Cross-fade between the procedural pose and a motion (or two motions),
    // starting from the pose shown last frame.
    #startFade(source) {
        if (this.#playingMotion) {
            this.#playingMotion.stop();
        }
        this.#playingMotion = source;
        this.#isMotionPlaying = Boolean(source);
        this.#blendFrom.set(this.#posed);
        this.#blendSeconds = 0;
        if (this.#legs) {
            // the bones still hold last frame's pose: remember where the feet were
            this.mesh.updateMatrixWorld(true);
            this.#legs.readAnkles(this.#fadeFromAnkles[0], this.#fadeFromAnkles[1]);
        }
    }

    #resetToRest() {
        const bones = this.mesh.skeleton.bones;
        const rest = this.restPose;
        for (let i = 0; i < bones.length; i += 1) {
            bones[i].position.fromArray(rest, i * FLOATS_PER_BONE);
            bones[i].quaternion.fromArray(rest, i * FLOATS_PER_BONE + 3);
        }
    }

    // Fade the finished pose in from the previous animation source, and
    // remember the result for the next fade.
    #blendAndRecordPose() {
        const bones = this.mesh.skeleton.bones;
        const progress = this.#blendSeconds / BLEND_SECONDS;
        if (progress < 1) {
            const weight = progress * progress * (3 - 2 * progress);
            if (this.#legs) {
                this.mesh.updateMatrixWorld(true);
                this.#legs.readAnkles(this.#fadeToAnkles[0], this.#fadeToAnkles[1]);
            }
            this.#blendBones(weight);
            if (this.#legs) {
                this.#blendFeet(weight);
            }
        }
        for (let i = 0; i < bones.length; i += 1) {
            bones[i].position.toArray(this.#posed, i * FLOATS_PER_BONE);
            bones[i].quaternion.toArray(this.#posed, i * FLOATS_PER_BONE + 3);
        }
    }

    #blendBones(weight) {
        const bones = this.mesh.skeleton.bones;
        const from = this.#blendFrom;
        for (let i = 0; i < bones.length; i += 1) {
            const bone = bones[i];
            const offset = i * FLOATS_PER_BONE;
            bone.position.set(
                    from[offset] + (bone.position.x - from[offset]) * weight,
                    from[offset + 1] + (bone.position.y - from[offset + 1]) * weight,
                    from[offset + 2] + (bone.position.z - from[offset + 2]) * weight);
            scratchTo.copy(bone.quaternion);
            bone.quaternion.slerpQuaternions(scratchFrom.fromArray(from, offset + 3), scratchTo, weight);
        }
    }

    // Blending each leg bone's rotation separately can swing the feet through
    // each other even when both end poses are fine. Instead the feet travel in a
    // straight line from where they were to where the new pose puts them (kept
    // apart), and the legs are bent to follow.
    #blendFeet(weight) {
        const [fromLeft, fromRight] = this.#fadeFromAnkles;
        const [toLeft, toRight] = this.#fadeToAnkles;
        scratchLeftGoal.lerpVectors(fromLeft, toLeft, weight);
        scratchRightGoal.lerpVectors(fromRight, toRight, weight);
        this.mesh.updateMatrixWorld(true);
        this.#legs.solveTo(scratchLeftGoal, scratchRightGoal);
    }

    #applyExpressions(expression) {
        const hasJoy = this.#morphIndices.joy !== undefined;
        const joy = hasJoy ? expression.joy : 0;
        this.#setMorph('joy', joy);
        // without a smile morph, joy closes the eyes happily instead
        const blink = joy > 0.5 ? 0 : Math.max(expression.blink, expression.sleepy, hasJoy ? 0 : expression.joy * 0.9);
        this.#setMorph('blink', blink);
        this.#setMorph('surprised', expression.surprised);
        this.#setMorph('mouth', Math.max(expression.mouth, expression.surprised * 0.3));
        if (this.#morphIndices.smug !== this.#morphIndices.joy) {
            this.#setMorph('smug', joy > 0.5 ? 0 : expression.smug * 0.7);
        }
    }

    #setMorph(expression, value) {
        const index = this.#morphIndices[expression];
        if (index === undefined) {
            return;
        }
        // a playing motion owns the morphs it animates
        if (this.#isMotionPlaying && this.#selectedMotion && this.#selectedMotion.morphs.has(index)) {
            return;
        }
        this.mesh.morphTargetInfluences[index] = this.#isMotionPlaying && expression !== 'blink' ? 0 : value;
    }

    /**
     * Writes the world position of a humanoid bone.
     *
     * @param {string} name Humanoid bone name.
     * @param {THREE.Vector3} out Receives the position.
     * @return {boolean} False when the model has no such bone.
     */
    boneWorldPosition(name, out) {
        return this.rig.boneWorldPosition(name, out);
    }

    /**
     * Sets how fast the window moves, so hair and cloth trail behind.
     *
     * @param {number} vx Body heights / s, +x right.
     * @param {number} vy Body heights / s, +y up.
     */
    setWindowVelocity(vx, vy) {
        if (this.#physicsDriver) {
            this.#physicsDriver.setWindowVelocity(vx, vy);
        }
    }

    /**
     * Steps the physics on the pose set by applyPose, and advances any
     * cross-fade by the same frame time.
     *
     * @param {number} dt Seconds since the last frame.
     */
    update(dt) {
        this.#blendSeconds += Math.max(0, dt);
        const driver = this.#physicsDriver;
        if (driver && driver.isAlive && this.#isPhysicsEnabled && dt > 0) {
            driver.step(dt);
        } else {
            this.mesh.updateMatrixWorld(true);
        }
    }

    /** Frees motions, physics and GPU resources. */
    dispose() {
        this.#isDisposed = true;
        for (const motion of Object.values(this.motions)) {
            motion.dispose();
        }
        this.motions = {};
        this.#selectedMotion = null;
        if (this.#physicsDriver) {
            this.#physicsDriver.dispose();
        }
        super.dispose();
    }
}
