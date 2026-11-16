// VMD motion playback for MMD avatars ("Dance" and the motion library).
//
// A .vmd keys the model's own bones by name, so unlike the procedural clips in
// animator.js it is not retargeted through the normalized humanoid: three's
// MMDLoader turns it into keyframe tracks for this mesh and we evaluate those
// straight onto the skeleton, then run leg IK (when the motion uses it) and
// the PMX append-rotation links, the same order MMD does.
//
// Two kinds of motion show up in practice:
//   * classic MMD motions — feet are driven by keyed IK targets; played as is.
//   * "baked" motions exported from another rig (game rips) — every bone is
//     keyed FK, IK is off, and the whole body's travel *and rotation* sit on
//     グルーブ. Their ReadMe asks you to edit the model so that bone sits at
//     the waist; we do the equivalent maths instead of touching the model.
//     The steps were also recorded on someone else's legs, so the travel is
//     rescaled to this model's leg length and the feet are kept on the floor.
import * as THREE from 'three';
import { MMDLoader } from 'three/examples/jsm/loaders/MMDLoader.js';
import { CCDIKSolver } from 'three/examples/jsm/animation/CCDIKSolver.js';

const SAMPLE_STEP = 1 / 10; // seconds, for measuring a motion when it is loaded
// Motions are keyed at 30 fps. Drawn at 60 fps or more with straight
// interpolation, every joint's speed changes abruptly at each key — visible as
// jitter, and worse for the hair physics hanging off those joints. Averaging
// the pose over one key interval turns the polyline into a smooth curve.
const SMOOTH_WINDOW = 1 / 30;
const GROUND_EASE = 0.045; // seconds; softens the switch from one foot to the other
const _v = new THREE.Vector3();
const _first = [0, 0, 0, 0];

function varies(track, size, tolerance = 1e-4) {
  const v = track.values;
  for (let i = size; i < v.length; i += 1) {
    if (Math.abs(v[i] - v[i % size]) > tolerance) return true;
  }
  return false;
}

// Least squares y ≈ slope·x + offset, ignoring the samples flagged in `skip`.
function fitLine(xs, ys, skip) {
  let n = 0; let sx = 0; let sy = 0; let sxx = 0; let sxy = 0;
  for (let i = 0; i < xs.length; i += 1) {
    if (skip && skip[i]) continue;
    n += 1; sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i];
  }
  const spread = sxx - (sx * sx) / Math.max(1, n);
  if (n < 8 || spread < 1e-6) return null;
  const slope = (sxy - (sx * sy) / n) / spread;
  return { slope, offset: (sy - slope * sx) / n, spread: Math.sqrt(spread / n), n };
}

/**
 * @param {string} url
 * @param {THREE.SkinnedMesh} mesh
 * @param {{ restPose: Float32Array, applyGrants: () => void, unitsPerHeight: number }} rig
 * @returns {Promise<MMDMotion>}
 */
export function loadMMDMotion(url, mesh, rig) {
  return new Promise((resolve, reject) => {
    new MMDLoader().loadAnimation(url, mesh, (clip) => {
      try {
        resolve(new MMDMotion(clip, mesh, rig));
      } catch (err) {
        reject(err);
      }
    }, undefined, (err) => reject(err instanceof Error ? err : new Error('could not read the motion file')));
  });
}

export class MMDMotion {
  constructor(clip, mesh, { restPose, applyGrants, unitsPerHeight = 20 }) {
    this.mesh = mesh;
    this.applyGrants = applyGrants;
    this.unit = unitsPerHeight; // model units in one body height
    const bones = mesh.skeleton.bones;
    const byName = new Map();
    bones.forEach((b, i) => { if (!byName.has(b.name)) byName.set(b.name, i); });

    const tracks = new Map(clip.tracks.map((t) => [t.name, t]));
    const keyed = new Set();
    for (const name of tracks.keys()) {
      if (name.startsWith('.bones[')) keyed.add(name.slice(7, name.lastIndexOf(']')));
    }
    if (!keyed.size) throw new Error('none of the bones in this motion exist on this model');
    this.keyedBones = keyed.size;
    this.morphs = new Set();
    for (const name of tracks.keys()) {
      if (name.startsWith('.morphTargetInfluences[')) this.morphs.add(Number(name.slice(23, -1)));
    }

    clip.resetDuration();
    this.duration = clip.duration;
    // Evaluate the tracks ourselves rather than through an AnimationMixer: the
    // mixer only writes a property when its value changed since the last
    // update, and the avatar puts every bone back to rest each frame.
    this.channels = [];
    for (const track of clip.tracks) {
      const sample = track.createInterpolant(); // allocates its own result buffer
      if (track.name.startsWith('.bones[')) {
        const bone = bones[byName.get(track.name.slice(7, track.name.lastIndexOf(']')))];
        const property = track.name.slice(track.name.lastIndexOf('.') + 1);
        if (!bone) continue;
        if (property === 'position') this.channels.push({ sample, position: bone.position });
        else if (property === 'quaternion') this.channels.push({ sample, quaternion: bone.quaternion });
      } else if (track.name.startsWith('.morphTargetInfluences[')) {
        this.channels.push({ sample, morph: Number(track.name.slice(23, -1)) });
      }
    }

    // Rest position of a bone in model space (rest rotations are identity in MMD).
    const restPosition = (index, out) => {
      out.set(0, 0, 0);
      for (let b = bones[index]; b && b.isBone; b = b.parent) {
        const i = bones.indexOf(b);
        out.x += restPose[i * 7];
        out.y += restPose[i * 7 + 1];
        out.z += restPose[i * 7 + 2];
      }
      return out;
    };

    // Leg (and other) IK chains whose target bone the motion actually animates.
    const mmd = mesh.geometry.userData.MMD || {};
    const iks = (mmd.iks || []).filter((ik) => {
      const target = bones[ik.target];
      if (!target || !keyed.has(target.name)) return false;
      const position = tracks.get(`.bones[${target.name}].position`);
      const rotation = tracks.get(`.bones[${target.name}].quaternion`);
      if ((position && varies(position, 3)) || (rotation && varies(rotation, 4))) return true;
      // a single resting key: only meaningful if nothing poses the chain directly
      return !ik.links.some((link) => bones[link.index] && keyed.has(bones[link.index].name));
    });
    this.ik = iks.length ? new CCDIKSolver(mesh, iks) : null;

    // ---- baked motion: body rotation on グルーブ, no IK ---------------------------
    this.root = null; // the bone carrying the whole body
    this.rootRest = new THREE.Vector3(); // its rest position (parent frame)
    this.pivot = new THREE.Vector3(); // from that bone to the waist
    this.centre = new THREE.Vector3(); // middle of the floor area the motion covers
    this.scale = 1; // this model's legs / the legs the motion was recorded on
    this.lift = { slope: 1, offset: 0, slack: Infinity }; // when the source is airborne
    this.contacts = [];
    this.ground = null; // eased floor correction
    this.fit = null; // what the loader worked out, for diagnostics
    const groove = byName.get('グルーブ');
    const waist = byName.get('上半身');
    const grooveRotation = tracks.get('.bones[グルーブ].quaternion');
    if (!this.ik && groove !== undefined && waist !== undefined && grooveRotation && varies(grooveRotation, 4, 1e-3)) {
      this.root = bones[groove];
      this.rootRest.fromArray(restPose, groove * 7);
      // from where this model's groove bone is to where the motion pivots (the waist)
      restPosition(waist, this.pivot).sub(restPosition(groove, _v));
      const contact = (name, clearance) => {
        const index = byName.get(name);
        if (index === undefined) return;
        const rest = restPosition(index, _v).y;
        this.contacts.push({ bone: bones[index], clearance: clearance === undefined ? Math.max(0, rest) : clearance });
      };
      for (const side of ['左', '右']) {
        contact(`${side}足首`); // flat foot: ankle at its rest height
        contact(`${side}つま先`); // on tiptoe
        contact(`${side}ひざ`, 0.4); // kneeling
      }
    }

    // ---- measure the motion once ------------------------------------------------
    this.reach = 0; // how far the body travels sideways, model units
    const tracker = bones[waist !== undefined ? waist : 0];
    const parent = mesh.parent;
    const yaw = mesh.rotation.y;
    mesh.parent = null;
    mesh.rotation.y = 0;
    const travel = []; // waist x, z
    const recorded = []; // root height the motion asks for
    const needed = []; // root height that puts this model's lowest foot on the floor
    for (let t = 0; t <= this.duration; t += SAMPLE_STEP) {
      for (let i = 0; i < bones.length; i += 1) {
        bones[i].position.fromArray(restPose, i * 7);
        bones[i].quaternion.fromArray(restPose, i * 7 + 3);
      }
      this.#evaluate(t);
      if (this.root) {
        this.applyGrants();
        const shift = this.#pivotShift();
        const asked = this.root.position.y - this.rootRest.y - shift.y;
        travel.push([this.root.position.x - this.rootRest.x - shift.x, this.root.position.z - this.rootRest.z - shift.z]);
        recorded.push(asked);
        needed.push(asked - this.#lowestContact());
      } else {
        tracker.updateWorldMatrix(true, false);
        travel.push([tracker.matrixWorld.elements[12], tracker.matrixWorld.elements[14]]);
      }
    }
    mesh.parent = parent;
    mesh.rotation.y = yaw;
    this.#clearMorphs();

    const xs = travel.map((p) => p[0]);
    const zs = travel.map((p) => p[1]);
    const minX = Math.min(...xs); const maxX = Math.max(...xs);
    if (this.root) {
      // How this model's legs compare with the ones the motion was made on:
      // the same crouch lowers the hips in proportion to leg length. Samples
      // where the source is clearly off the ground (a jump) are left out.
      let line = fitLine(recorded, needed, null);
      if (line) {
        const residual = (i, l) => l.slope * recorded[i] + l.offset - needed[i];
        let sigma = Math.sqrt(recorded.reduce((sum, _x, i) => sum + residual(i, line) ** 2, 0) / recorded.length);
        const skip = recorded.map((_x, i) => residual(i, line) > 1.5 * sigma);
        const refined = fitLine(recorded, needed, skip);
        if (refined) {
          line = refined;
          let count = 0; let sum = 0;
          recorded.forEach((_x, i) => { if (!skip[i]) { sum += residual(i, line) ** 2; count += 1; } });
          sigma = Math.sqrt(sum / Math.max(1, count));
        }
        // only trust it when the motion really moves up and down and the fit is sane
        const trusted = line.spread > 0.15 && line.slope > 0.55 && line.slope < 1.8;
        if (trusted) {
          this.scale = line.slope;
          this.lift = { slope: line.slope, offset: line.offset, slack: Math.max(0.08, 2.5 * sigma) };
        }
        this.fit = { scale: +line.slope.toFixed(3), trusted, residual: +sigma.toFixed(3), spread: +line.spread.toFixed(3) };
      }
      // the root is ours to move: play the motion around the middle of its floor area
      this.centre.set((minX + maxX) / 2, 0, (Math.min(...zs) + Math.max(...zs)) / 2);
      this.reach = ((maxX - minX) / 2) * this.scale;
    } else {
      this.reach = Math.max(Math.abs(minX), Math.abs(maxX));
    }
  }

  // Offset that makes the root bone rotate about the waist instead of about itself.
  #pivotShift() {
    return _v.copy(this.pivot).applyQuaternion(this.root.quaternion).negate().add(this.pivot);
  }

  // Height of the lowest foot / knee above where it should rest on the floor.
  // The mesh must be detached from its (scaled) parent while this runs.
  #lowestContact() {
    let lowest = Infinity;
    for (const c of this.contacts) {
      c.bone.updateWorldMatrix(true, false);
      lowest = Math.min(lowest, c.bone.matrixWorld.elements[13] - c.clearance);
    }
    return Number.isFinite(lowest) ? lowest : 0;
  }

  // Keyed bones and morphs at `time`, smoothed over one key interval.
  #evaluate(time) {
    const a = THREE.MathUtils.clamp(time - SMOOTH_WINDOW / 2, 0, this.duration);
    const b = THREE.MathUtils.clamp(time + SMOOTH_WINDOW / 2, 0, this.duration);
    const influences = this.mesh.morphTargetInfluences;
    for (let i = 0; i < this.channels.length; i += 1) {
      const channel = this.channels[i];
      let v = channel.sample.evaluate(a);
      _first[0] = v[0]; _first[1] = v[1]; _first[2] = v[2]; _first[3] = v[3];
      v = channel.sample.evaluate(b);
      if (channel.quaternion) {
        // shortest-path average of two nearby rotations
        const sign = _first[0] * v[0] + _first[1] * v[1] + _first[2] * v[2] + _first[3] * v[3] < 0 ? -1 : 1;
        channel.quaternion.set(_first[0] + sign * v[0], _first[1] + sign * v[1], _first[2] + sign * v[2], _first[3] + sign * v[3]).normalize();
      } else if (channel.position) {
        channel.position.set((_first[0] + v[0]) / 2, (_first[1] + v[1]) / 2, (_first[2] + v[2]) / 2);
      } else if (influences) {
        influences[channel.morph] = (_first[0] + v[0]) / 2;
      }
    }
    const root = this.root;
    if (root) {
      // travel around the centre of the motion, at this model's stride, and
      // rotate about the waist rather than wherever this model's bone sits
      const p = root.position;
      p.x = this.rootRest.x + (p.x - this.rootRest.x - this.centre.x) * this.scale;
      p.z = this.rootRest.z + (p.z - this.rootRest.z - this.centre.z) * this.scale;
      p.add(this.#pivotShift());
    }
  }

  /**
   * Pose the skeleton at `time`.
   * @param {number} time seconds
   * @param {() => void} posed called once the keyed bones are set, before IK / grants
   */
  apply(time, posed) {
    const { mesh, root } = this;
    this.#evaluate(time);
    const asked = root ? root.position.y - this.rootRest.y - this.#pivotShift().y : 0;
    posed();
    if (this.ik) {
      mesh.updateMatrixWorld(true);
      this.ik.update();
    }
    this.applyGrants();
    if (root && this.contacts.length) {
      // Stand on the lowest foot rather than at the height the motion was
      // recorded at — unless the source is clearly off the ground (a jump),
      // in which case she leaves the floor by the same amount, at her scale.
      const parent = mesh.parent;
      mesh.parent = null;
      const lowest = this.#lowestContact();
      const airborne = Math.max(0, this.lift.slope * asked + this.lift.offset - (asked - lowest) - this.lift.slack);
      let correction = airborne - lowest;
      // ease it: the lowest point jumps from one foot to the other mid-step
      const g = this.ground;
      const elapsed = g ? Math.abs(time - g.time) : Infinity;
      if (elapsed < 0.25) correction = g.correction + (correction - g.correction) * (1 - Math.exp(-elapsed / GROUND_EASE));
      this.ground = { time, correction };
      root.position.y += correction;
      mesh.parent = parent;
    }
  }

  #clearMorphs() {
    const influences = this.mesh.morphTargetInfluences;
    if (influences) for (const index of this.morphs) influences[index] = 0;
  }

  /** Call when playback stops: morphs the motion drove go back to neutral. */
  stop() {
    this.ground = null;
    this.#clearMorphs();
  }

  dispose() {
    this.channels.length = 0;
    this.#clearMorphs();
  }
}
