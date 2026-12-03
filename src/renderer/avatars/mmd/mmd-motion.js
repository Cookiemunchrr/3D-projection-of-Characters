// VMD motion playback for MMD avatars ("Dance" and the motion library).
//
// A .vmd keys the model's own bones by name, so unlike the procedural moves it
// is not retargeted through the normalized humanoid: three's MMDLoader turns
// it into keyframe tracks for this mesh and we evaluate those straight onto
// the skeleton, then run leg IK (when the motion uses it) and the PMX
// append-rotation links, the same order MMD does.
//
// Two kinds of motion show up in practice:
//   * classic MMD motions — feet are driven by keyed IK targets; played as is,
//     except that the two feet are never allowed to meet (see mmd-legs.js).
//   * "baked" motions exported from another rig (game rips) — every bone is
//     keyed FK, IK is off, and the whole body's travel *and rotation* sit on
//     グルーブ. Their ReadMe asks you to edit the model so that bone sits at
//     the waist; we do the equivalent maths instead of touching the model.
//     The steps were also recorded on someone else's legs, so the travel is
//     rescaled to this model's leg length and the feet are kept on the floor.
import * as THREE from 'three';
import { CCDIKSolver } from 'three/examples/jsm/animation/CCDIKSolver.js';
import { MMDParser } from 'three/examples/jsm/libs/mmdparser.module.js';
import { MMDLoader } from 'three/examples/jsm/loaders/MMDLoader.js';
import { VMD_LIMITS, checkVmd, readBoundedFile } from './vmd-check.js';

const SAMPLE_STEP_SECONDS = 1 / 10; // for measuring a motion when it is loaded
// Measuring runs on the page's thread, so its cost is capped whatever the file
// says: past 5 minutes the samples spread out instead of growing in number.
const MAX_MEASURE_SAMPLES = 3000;
// Motions are keyed at 30 fps. Drawn at 60 fps or more with straight
// interpolation, every joint's speed changes abruptly at each key — visible as
// jitter, and worse for the hair physics hanging off those joints. Averaging
// the pose over one key interval turns the polyline into a smooth curve.
const SMOOTH_WINDOW_SECONDS = 1 / 30;
const GROUND_EASE_SECONDS = 0.045; // softens the switch from one foot to the other
const GROUND_MEMORY_SECONDS = 0.25;
const KNEELING_CLEARANCE = 0.4; // model units a knee stays above the floor
const FLOATS_PER_BONE = 7; // position xyz + quaternion xyzw
const BONE_TRACK_PREFIX = '.bones[';
const MORPH_TRACK_PREFIX = '.morphTargetInfluences[';
const GROOVE_BONE = 'グルーブ';
const WAIST_BONE = '上半身';

const scratchVector = new THREE.Vector3();
const scratchSample = [0, 0, 0, 0];

/**
 * Returns whether a keyframe track ever moves away from its first value.
 *
 * @param {THREE.KeyframeTrack} track The track.
 * @param {number} size Values per key (3 for positions, 4 for quaternions).
 * @param {number} tolerance Smallest change that counts.
 * @return {boolean} True when the track varies.
 */
function isVarying(track, size, tolerance = 1e-4) {
    const values = track.values;
    for (let i = size; i < values.length; i += 1) {
        if (Math.abs(values[i] - values[i % size]) > tolerance) {
            return true;
        }
    }
    return false;
}

/**
 * Returns the least-squares line y ≈ slope·x + offset, ignoring the samples
 * flagged in `skip`; null when there are too few samples or no spread.
 *
 * @param {number[]} xs Inputs.
 * @param {number[]} ys Outputs.
 * @param {boolean[] | null} skip Samples to leave out.
 * @return {{slope: number, offset: number, spread: number, count: number} | null} The fit.
 */
function fitLine(xs, ys, skip) {
    let count = 0;
    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumXY = 0;
    for (let i = 0; i < xs.length; i += 1) {
        if (skip && skip[i]) {
            continue;
        }
        count += 1;
        sumX += xs[i];
        sumY += ys[i];
        sumXX += xs[i] * xs[i];
        sumXY += xs[i] * ys[i];
    }
    const spread = sumXX - (sumX * sumX) / Math.max(1, count);
    if (count < 8 || spread < 1e-6) {
        return null;
    }
    const slope = (sumXY - (sumX * sumY) / count) / spread;
    return { slope, offset: (sumY - slope * sumX) / count, spread: Math.sqrt(spread / count), count };
}

/**
 * Loads a .vmd for `mesh`. The file is untrusted: it is read with a size
 * limit and checked (see vmd-check.js) before three parses it, and a load
 * nobody wants any more stops before the parse and the measuring.
 *
 * @param {string} url Motion URL.
 * @param {THREE.SkinnedMesh} mesh The MMD mesh it will pose.
 * @param {{restPose: Float32Array, applyGrants: () => void, legs: MMDLegs | null}} rig The model's rest
 *         pose, its append-rotation solver and its leg chains.
 * @param {{isWanted?: () => boolean, limits?: {maxBytes: number, maxSeconds: number}}} [options] Whether the
 *         motion is still wanted (checked once the file is read), and the limits (VMD_LIMITS by default).
 * @return {Promise<MMDMotion>} The motion.
 * @throws {Error} When the file cannot be read, is not a usable .vmd, or is no longer wanted (`isSuperseded`).
 */
export async function loadMMDMotion(url, mesh, rig, { isWanted = () => true, limits = VMD_LIMITS } = {}) {
    const buffer = await readBoundedFile(url, limits.maxBytes);
    if (!isWanted()) {
        const error = new Error('the motion is no longer wanted');
        error.isSuperseded = true;
        throw error;
    }
    checkVmd(buffer, limits);
    let vmd;
    try {
        vmd = new MMDParser.Parser().parseVmd(buffer, true);
    } catch (error) {
        throw error instanceof Error ? error : new Error(`could not read the motion file: ${error}`);
    }
    const clip = new MMDLoader().animationBuilder.build(vmd, mesh);
    return new MMDMotion(clip, mesh, rig);
}

/**
 * One .vmd motion bound to one MMD mesh: evaluates its keys (smoothed),
 * solves leg IK, applies append rotations and keeps the feet on the floor.
 */
export class MMDMotion {
    /**
     * Binds `clip` to `mesh` and measures it.
     *
     * @param {THREE.AnimationClip} clip Tracks from MMDLoader.loadAnimation.
     * @param {THREE.SkinnedMesh} mesh The MMD mesh.
     * @param {{restPose: Float32Array, applyGrants: () => void, legs: MMDLegs | null}} rig Rest pose,
     *         append-rotation solver and the model's leg chains.
     * @throws {Error} If none of the motion's bones exist on the model.
     */
    constructor(clip, mesh, { restPose, applyGrants, legs = null }) {
        this.mesh = mesh;
        this.#legs = legs;
        this.#applyGrants = applyGrants;
        this.#restPose = restPose;
        this.#bones = mesh.skeleton.bones;
        this.#boneIndexByName = new Map();
        this.#bones.forEach((bone, i) => {
            if (!this.#boneIndexByName.has(bone.name)) {
                this.#boneIndexByName.set(bone.name, i);
            }
        });

        clip.resetDuration();
        /** Length in seconds. */
        this.duration = clip.duration;
        const tracks = new Map(clip.tracks.map((track) => [track.name, track]));
        const keyedBones = this.#bindTracks(clip.tracks);
        /** How many of the motion's bones this model has. */
        this.keyedBones = keyedBones.size;
        /** CCD solver for the IK chains the motion drives, or null (baked motions). */
        this.ik = this.#createIkSolver(tracks, keyedBones);
        /** The bone carrying the whole body of a baked motion, or null. */
        this.root = null;
        this.#setUpBakedRoot(tracks);
        /** How far the body travels sideways, model units. */
        this.reach = 0;
        /** What the loader worked out about a baked motion, for diagnostics. */
        this.fit = null;
        this.#measure();
    }

    /** Indices of the morphs this motion animates. */
    morphs = new Set();
    #applyGrants;
    #restPose;
    #bones;
    #boneIndexByName;
    #channels = [];
    #legs; // the model's leg chains (see mmd-legs.js)
    #isDrivingFeet = false; // the motion keys both leg IK targets
    #rootRest = new THREE.Vector3(); // the root's rest position (parent frame)
    #pivot = new THREE.Vector3(); // from the root bone to the waist
    #centre = new THREE.Vector3(); // middle of the floor area the motion covers
    #strideScale = 1; // this model's legs / the legs the motion was recorded on
    #lift = { slope: 1, offset: 0, slack: Infinity }; // when the source is airborne
    #contacts = [];
    #ground = null; // eased floor correction

    // Evaluate the tracks ourselves rather than through an AnimationMixer: the
    // mixer only writes a property when its value changed since the last
    // update, and the avatar puts every bone back to rest each frame.
    #bindTracks(clipTracks) {
        const keyedBones = new Set();
        for (const track of clipTracks) {
            const sample = track.createInterpolant(); // allocates its own result buffer
            if (track.name.startsWith(BONE_TRACK_PREFIX)) {
                const boneName = track.name.slice(BONE_TRACK_PREFIX.length, track.name.lastIndexOf(']'));
                keyedBones.add(boneName);
                const bone = this.#bones[this.#boneIndexByName.get(boneName)];
                const property = track.name.slice(track.name.lastIndexOf('.') + 1);
                if (!bone) {
                    continue;
                }
                if (property === 'position') {
                    this.#channels.push({ sample, position: bone.position });
                } else if (property === 'quaternion') {
                    this.#channels.push({ sample, quaternion: bone.quaternion });
                }
            } else if (track.name.startsWith(MORPH_TRACK_PREFIX)) {
                const morph = Number(track.name.slice(MORPH_TRACK_PREFIX.length, -1));
                this.morphs.add(morph);
                this.#channels.push({ sample, morph });
            }
        }
        if (!keyedBones.size) {
            throw new Error('none of the bones in this motion exist on this model');
        }
        return keyedBones;
    }

    // Rest position of a bone in model space (rest rotations are identity in MMD).
    #restPositionOf(index, out) {
        out.set(0, 0, 0);
        for (let bone = this.#bones[index]; bone && bone.isBone; bone = bone.parent) {
            const offset = this.#bones.indexOf(bone) * FLOATS_PER_BONE;
            out.x += this.#restPose[offset];
            out.y += this.#restPose[offset + 1];
            out.z += this.#restPose[offset + 2];
        }
        return out;
    }

    // Leg (and other) IK chains whose target bone the motion actually animates.
    #createIkSolver(tracks, keyedBones) {
        const bones = this.#bones;
        const mmdData = this.mesh.geometry.userData.MMD || {};
        const chains = (mmdData.iks || []).filter((chain) => {
            const target = bones[chain.target];
            if (!target || !keyedBones.has(target.name)) {
                return false;
            }
            const position = tracks.get(`${BONE_TRACK_PREFIX}${target.name}].position`);
            const rotation = tracks.get(`${BONE_TRACK_PREFIX}${target.name}].quaternion`);
            if ((position && isVarying(position, 3)) || (rotation && isVarying(rotation, 4))) {
                return true;
            }
            // a single resting key: only meaningful if nothing poses the chain directly
            return !chain.links.some((link) => bones[link.index] && keyedBones.has(bones[link.index].name));
        });
        if (!chains.length) {
            return null;
        }
        const legTargets = this.#legs ? this.#legs.targets : [];
        this.#isDrivingFeet = legTargets.length > 0
                && legTargets.every((bone) => chains.some((chain) => bones[chain.target] === bone));
        return new CCDIKSolver(this.mesh, chains);
    }

    // Baked motion: the whole body's rotation is keyed on グルーブ and IK is off.
    #setUpBakedRoot(tracks) {
        const groove = this.#boneIndexByName.get(GROOVE_BONE);
        const waist = this.#boneIndexByName.get(WAIST_BONE);
        const grooveRotation = tracks.get(`${BONE_TRACK_PREFIX}${GROOVE_BONE}].quaternion`);
        const isBaked = !this.ik && groove !== undefined && waist !== undefined
                && grooveRotation && isVarying(grooveRotation, 4, 1e-3);
        if (!isBaked) {
            return;
        }
        this.root = this.#bones[groove];
        this.#rootRest.fromArray(this.#restPose, groove * FLOATS_PER_BONE);
        // from where this model's groove bone is to where the motion pivots (the waist)
        this.#restPositionOf(waist, this.#pivot).sub(this.#restPositionOf(groove, scratchVector));
        for (const side of ['左', '右']) {
            this.#addContact(`${side}足首`); // flat foot: ankle at its rest height
            this.#addContact(`${side}つま先`); // on tiptoe
            this.#addContact(`${side}ひざ`, KNEELING_CLEARANCE); // kneeling
        }
    }

    #addContact(name, clearance) {
        const index = this.#boneIndexByName.get(name);
        if (index === undefined) {
            return;
        }
        const restHeight = this.#restPositionOf(index, scratchVector).y;
        this.#contacts.push({
            bone: this.#bones[index],
            clearance: clearance === undefined ? Math.max(0, restHeight) : clearance,
        });
    }

    // Play the motion once, quickly, to learn how far it travels and (for a
    // baked motion) how its hip height relates to this model's legs.
    #measure() {
        const { mesh } = this;
        const bones = this.#bones;
        const waist = this.#boneIndexByName.get(WAIST_BONE);
        const tracker = bones[waist !== undefined ? waist : 0];
        const parent = mesh.parent;
        const yaw = mesh.rotation.y;
        mesh.parent = null;
        mesh.rotation.y = 0;
        const recordedHeights = []; // root height the motion asks for
        const neededHeights = []; // root height that puts this model's lowest foot on the floor
        const extent = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }; // waist travel
        const addTravel = (x, z) => {
            extent.minX = Math.min(extent.minX, x);
            extent.maxX = Math.max(extent.maxX, x);
            extent.minZ = Math.min(extent.minZ, z);
            extent.maxZ = Math.max(extent.maxZ, z);
        };
        const step = Math.max(SAMPLE_STEP_SECONDS, this.duration / MAX_MEASURE_SAMPLES);
        for (let sample = 0; sample * step <= this.duration; sample += 1) {
            const time = sample * step;
            for (let i = 0; i < bones.length; i += 1) {
                bones[i].position.fromArray(this.#restPose, i * FLOATS_PER_BONE);
                bones[i].quaternion.fromArray(this.#restPose, i * FLOATS_PER_BONE + 3);
            }
            this.#evaluate(time);
            if (this.root) {
                this.#applyGrants();
                const shift = this.#computePivotShift();
                const position = this.root.position;
                const asked = position.y - this.#rootRest.y - shift.y;
                addTravel(position.x - this.#rootRest.x - shift.x, position.z - this.#rootRest.z - shift.z);
                recordedHeights.push(asked);
                neededHeights.push(asked - this.#findLowestContact());
            } else {
                tracker.updateWorldMatrix(true, false);
                addTravel(tracker.matrixWorld.elements[12], tracker.matrixWorld.elements[14]);
            }
        }
        mesh.parent = parent;
        mesh.rotation.y = yaw;
        this.#clearMorphs();

        const { minX, maxX, minZ, maxZ } = extent;
        if (!this.root) {
            this.reach = Math.max(Math.abs(minX), Math.abs(maxX));
            return;
        }
        this.#fitToLegs(recordedHeights, neededHeights);
        // the root is ours to move: play the motion around the middle of its floor area
        this.#centre.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
        this.reach = ((maxX - minX) / 2) * this.#strideScale;
    }

    // How this model's legs compare with the ones the motion was made on: the
    // same crouch lowers the hips in proportion to leg length. Samples where the
    // source is clearly off the ground (a jump) are left out.
    #fitToLegs(recorded, needed) {
        let line = fitLine(recorded, needed, null);
        if (!line) {
            return;
        }
        const residualOf = (i, fit) => fit.slope * recorded[i] + fit.offset - needed[i];
        const squaredSum = recorded.reduce((sum, _value, i) => sum + residualOf(i, line) ** 2, 0);
        let sigma = Math.sqrt(squaredSum / recorded.length);
        const skip = recorded.map((_value, i) => residualOf(i, line) > 1.5 * sigma);
        const refined = fitLine(recorded, needed, skip);
        if (refined) {
            line = refined;
            let count = 0;
            let sum = 0;
            recorded.forEach((_value, i) => {
                if (!skip[i]) {
                    sum += residualOf(i, line) ** 2;
                    count += 1;
                }
            });
            sigma = Math.sqrt(sum / Math.max(1, count));
        }
        // only trust it when the motion really moves up and down and the fit is sane
        const isTrusted = line.spread > 0.15 && line.slope > 0.55 && line.slope < 1.8;
        if (isTrusted) {
            this.#strideScale = line.slope;
            this.#lift = { slope: line.slope, offset: line.offset, slack: Math.max(0.08, 2.5 * sigma) };
        }
        this.fit = {
            scale: +line.slope.toFixed(3),
            trusted: isTrusted,
            residual: +sigma.toFixed(3),
            spread: +line.spread.toFixed(3),
        };
    }

    // Offset that makes the root bone rotate about the waist instead of about itself.
    #computePivotShift() {
        return scratchVector.copy(this.#pivot).applyQuaternion(this.root.quaternion).negate().add(this.#pivot);
    }

    // Height of the lowest foot / knee above where it should rest on the floor.
    // The mesh must be detached from its (scaled) parent while this runs.
    #findLowestContact() {
        let lowest = Infinity;
        for (const contact of this.#contacts) {
            contact.bone.updateWorldMatrix(true, false);
            lowest = Math.min(lowest, contact.bone.matrixWorld.elements[13] - contact.clearance);
        }
        return Number.isFinite(lowest) ? lowest : 0;
    }

    // Keyed bones and morphs at `time`, smoothed over one key interval.
    #evaluate(time) {
        const start = THREE.MathUtils.clamp(time - SMOOTH_WINDOW_SECONDS / 2, 0, this.duration);
        const end = THREE.MathUtils.clamp(time + SMOOTH_WINDOW_SECONDS / 2, 0, this.duration);
        const influences = this.mesh.morphTargetInfluences;
        const first = scratchSample;
        for (let i = 0; i < this.#channels.length; i += 1) {
            const channel = this.#channels[i];
            let value = channel.sample.evaluate(start);
            first[0] = value[0];
            first[1] = value[1];
            first[2] = value[2];
            first[3] = value[3];
            value = channel.sample.evaluate(end);
            if (channel.quaternion) {
                // shortest-path average of two nearby rotations
                const dot = first[0] * value[0] + first[1] * value[1] + first[2] * value[2] + first[3] * value[3];
                const sign = dot < 0 ? -1 : 1;
                channel.quaternion.set(
                        first[0] + sign * value[0],
                        first[1] + sign * value[1],
                        first[2] + sign * value[2],
                        first[3] + sign * value[3]).normalize();
            } else if (channel.position) {
                channel.position.set((first[0] + value[0]) / 2, (first[1] + value[1]) / 2, (first[2] + value[2]) / 2);
            } else if (influences) {
                influences[channel.morph] = (first[0] + value[0]) / 2;
            }
        }
        if (this.root) {
            // travel around the centre of the motion, at this model's stride, and
            // rotate about the waist rather than wherever this model's bone sits
            const position = this.root.position;
            position.x = this.#rootRest.x + (position.x - this.#rootRest.x - this.#centre.x) * this.#strideScale;
            position.z = this.#rootRest.z + (position.z - this.#rootRest.z - this.#centre.z) * this.#strideScale;
            position.add(this.#computePivotShift());
        }
    }

    /**
     * Poses the skeleton at `time`: keyed bones, leg IK, append rotations and
     * floor contact — the motion's finished pose, ready to be blended.
     *
     * @param {number} time Seconds into the motion.
     */
    apply(time) {
        const { mesh, root } = this;
        this.#evaluate(time);
        const askedHeight = root ? root.position.y - this.#rootRest.y - this.#computePivotShift().y : 0;
        if (this.ik) {
            mesh.updateMatrixWorld(true);
            if (this.#isDrivingFeet) {
                this.#legs.separateTargets();
            }
            this.ik.update();
        }
        this.#applyGrants();
        if (root && this.#contacts.length) {
            this.#keepOnFloor(time, askedHeight);
        }
    }

    // Stand on the lowest foot rather than at the height the motion was
    // recorded at — unless the source is clearly off the ground (a jump), in
    // which case she leaves the floor by the same amount, at her scale.
    #keepOnFloor(time, askedHeight) {
        const { mesh } = this;
        const parent = mesh.parent;
        mesh.parent = null;
        const lowest = this.#findLowestContact();
        const lift = this.#lift;
        const airborne = Math.max(0, lift.slope * askedHeight + lift.offset - (askedHeight - lowest) - lift.slack);
        let correction = airborne - lowest;
        // ease it: the lowest point jumps from one foot to the other mid-step
        const previous = this.#ground;
        const elapsed = previous ? Math.abs(time - previous.time) : Infinity;
        if (elapsed < GROUND_MEMORY_SECONDS) {
            const ease = 1 - Math.exp(-elapsed / GROUND_EASE_SECONDS);
            correction = previous.correction + (correction - previous.correction) * ease;
        }
        this.#ground = { time, correction };
        this.root.position.y += correction;
        mesh.parent = parent;
    }

    #clearMorphs() {
        const influences = this.mesh.morphTargetInfluences;
        if (!influences) {
            return;
        }
        for (const index of this.morphs) {
            influences[index] = 0;
        }
    }

    /** Resets playback state when the motion stops: morphs it drove go back to neutral. */
    stop() {
        this.#ground = null;
        this.#clearMorphs();
    }

    /** Releases the motion's channels and resets the morphs it drove. */
    dispose() {
        this.#channels.length = 0;
        this.#clearMorphs();
    }
}
