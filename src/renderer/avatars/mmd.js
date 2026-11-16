// MMD (PMX / PMD) avatars — the format HoYoverse publishes its official
// character models in. Uses three's MMDLoader for the mesh + toon materials,
// our RetargetRig for posing, and MMDPhysics (ammo.js) for hair and cloth.
import * as THREE from 'three';
import { MMDLoader } from 'three/examples/jsm/loaders/MMDLoader.js';
import { MMDPhysics } from 'three/examples/jsm/animation/MMDPhysics.js';
import { Avatar, fitToUnitHeight, visibleBounds } from './base.js';
import { REQUIRED_BONES, RetargetRig, mapGenericBones, mapMMDBones } from './rig.js';
import { loadMMDMotion } from './mmd-motion.js';

let ammoReady = null;
function ensureAmmo() {
  if (ammoReady) return ammoReady;
  ammoReady = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('libs/ammo.wasm.js', document.baseURI).href;
    script.onload = () => {
      // eslint-disable-next-line no-undef
      window.Ammo().then((lib) => { window.Ammo = lib; resolve(lib); }, reject);
    };
    script.onerror = () => reject(new Error('could not load ammo.js'));
    document.head.appendChild(script);
  }).catch((err) => {
    console.warn('[pet] physics unavailable:', err);
    return null;
  });
  return ammoReady;
}

// Standard MMD morph names for the expressions we drive.
const MORPHS = {
  blink: ['まばたき'],
  joy: ['笑い', 'にこり', 'ウィンク'],
  surprised: ['びっくり', '驚き', 'びっくり2'],
  mouth: ['あ', 'あ２', 'あ2'],
  smug: ['にやり', 'にやり２', 'にこり'],
};

export async function loadMMDAvatar(url, label) {
  // Textures keep loading after the mesh is ready. Collect the ones that are
  // not there (usually renamed by an unzip tool) so the user can be told why
  // the model looks white instead of guessing.
  const missing = [];
  const manager = new THREE.LoadingManager();
  manager.onError = (failed) => {
    if (failed === url) return;
    let name = String(failed).split(/[?#]/)[0].split('/').pop();
    try { name = decodeURIComponent(name); } catch { /* keep the raw name */ }
    if (!missing.includes(name)) missing.push(name);
  };
  const texturesDone = new Promise((resolve) => { manager.onLoad = () => resolve(missing); });

  const loader = new MMDLoader(manager);
  const [mesh, ammo] = await Promise.all([loader.loadAsync(url), ensureAmmo()]);
  const avatar = new MMDAvatar(mesh, Boolean(ammo));
  avatar.label = label || mesh.name || 'MMD model';
  avatar.missingFiles = texturesDone;
  return avatar;
}

// Physics runs at a fixed rate whatever the display refresh is. (MMDPhysics'
// own update() advances a whole 1/65 s step per frame, so on a 120 Hz screen
// hair and cloth moved almost twice as fast as they should.)
const PHYSICS_RATE = 60; // simulation steps per second (at least one per frame)
const MAX_SUBSTEPS = 6;
const SETTLE_STEPS = 48; // run after a reset, before the result is shown
// The window moving across the desktop carries the model through physics
// space, so hair and cloth trail behind a walk, a drag or a fall. Speeds are
// in model units / s and soft-limited: a flick of the mouse is far faster than
// anything a model's springs were tuned for.
const TRAVEL_LIMIT = 42;
const TRAVEL_HOME = 0.4; // units / s the frame drifts back to the origin

// MMD shades a surface as  texture x min(1, ambient + diffuse x light)  — for
// nearly every model that is just the texture. MMDLoader instead turns the
// ambient colour into an emissive glow that is *added* on top, which lifts
// blacks to grey and washes every colour out. Fold ambient back into the
// colour the texture is multiplied by (see Stage.setLighting('mmd')).
const MMD_LIGHT = 154 / 255; // MMD's default light colour
const _diffuse = { r: 0, g: 0, b: 0 };
const _ambient = { r: 0, g: 0, b: 0 };
const _colour = new THREE.Color();

function useMMDShading(material) {
  if (!material.isMMDToonMaterial || !material.emissive) return;
  // the loader stored ambient as emissive, scaled by 0.2 on textured materials
  const undo = material.map ? 5 : 1;
  const e = material.emissive;
  _colour.setRGB(Math.min(1, e.r * undo), Math.min(1, e.g * undo), Math.min(1, e.b * undo));
  _colour.getRGB(_ambient, THREE.SRGBColorSpace);
  material.color.getRGB(_diffuse, THREE.SRGBColorSpace);
  const lit = (d, a) => Math.min(1, a + d * MMD_LIGHT);
  material.color.setRGB(lit(_diffuse.r, _ambient.r), lit(_diffuse.g, _ambient.g), lit(_diffuse.b, _ambient.b), THREE.SRGBColorSpace);
  material.emissive.setRGB(0, 0, 0);
}

const _travelStep = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const BLEND_TIME = 0.4; // seconds, between procedural animation and a motion
const _inverse = new THREE.Matrix4();

// Writing simulated transforms back to the bones. RigidBody.updateBone()
// refreshes the bone's whole subtree every time, which is quadratic along hair
// and cloth chains and cost about as much as the solver itself. Visiting the
// bones parents-first, each one only needs its own world matrix recomputed.
function planWriteback(physics) {
  const dynamic = physics.bodies.filter((b) => b.params.type !== 0 && b.params.boneIndex !== -1);
  const simulated = new Set(dynamic.map((b) => b.bone));
  const depthOf = (bone) => {
    let depth = 0;
    for (let n = bone.parent; n; n = n.parent) depth += 1;
    return depth;
  };
  return dynamic.map((body) => {
    // posed-only bones between this one and its nearest simulated ancestor go
    // stale once that ancestor has been written; they are refreshed on the way
    const between = [];
    let n = body.bone.parent;
    while (n && n.isBone && !simulated.has(n)) {
      between.unshift(n);
      n = n.parent;
    }
    if (!n || !n.isBone) between.length = 0; // nothing simulated above: still fresh
    return { body, between, depth: depthOf(body.bone) };
  }).sort((a, b) => a.depth - b.depth);
}

function writeBone({ body, between }) {
  const { bone } = body;
  const parent = bone.parent;
  if (!parent) {
    body.updateBone();
    return;
  }
  for (let i = 0; i < between.length; i += 1) {
    const b = between[i];
    b.matrixWorld.multiplyMatrices(b.parent.matrixWorld, b.matrix);
  }
  bone.matrixWorld.multiplyMatrices(parent.matrixWorld, bone.matrix);
  body._updateBoneRotation();
  if (body.params.type === 1) {
    const transform = body._getWorldTransformForBone();
    const origin = transform.getOrigin();
    bone.position.set(origin.x(), origin.y(), origin.z()).applyMatrix4(_inverse.copy(parent.matrixWorld).invert());
    body.manager.freeTransform(transform);
  }
  bone.updateMatrix();
  bone.matrixWorld.multiplyMatrices(parent.matrixWorld, bone.matrix);
  if (body.params.type === 2) body._setPositionFromBone();
}

function destroyQuietly(object) {
  try { if (object) window.Ammo.destroy(object); } catch { /* not ours to free */ }
}

const GrantlessSolver = { update() {} };

class GrantSolver {
  // Applies PMX "append rotation" links (e.g. the D-bones that actually skin
  // the legs follow the leg bones we pose).
  constructor(mesh, grants) {
    this.bones = mesh.skeleton.bones;
    this.grants = (grants || []).filter((g) => !g.isLocal && g.affectRotation && this.bones[g.index] && this.bones[g.parentIndex]);
    this.q = new THREE.Quaternion();
  }

  update() {
    for (const g of this.grants) {
      this.q.identity().slerp(this.bones[g.parentIndex].quaternion, g.ratio);
      this.bones[g.index].quaternion.multiply(this.q);
    }
  }
}

class MMDAvatar extends Avatar {
  constructor(mesh, hasAmmo) {
    super();
    this.kind = 'mmd';
    this.mesh = mesh;
    mesh.frustumCulled = false;

    // Measure only what is drawn: hidden morph-toggled parts must not set the height.
    const { fit, scale, halfWidth } = fitToUnitHeight(mesh, { x: 0, z: 0 }, true, visibleBounds(mesh));
    this.halfWidth = halfWidth;
    this.unitsPerHeight = 1 / scale; // model units in one body height
    this.windowVelocity = new THREE.Vector2(); // body heights / s
    this.travel = new THREE.Vector3(); // where the model is in physics space
    this.root.add(fit);
    this.root.updateMatrixWorld(true);
    // ...and do not draw (or outline) them either: nothing here switches them on.
    for (const material of [].concat(mesh.material)) {
      if (material.opacity <= 0.01) material.visible = false;
      useMMDShading(material);
    }
    this.lighting = 'mmd';

    const bones = mesh.skeleton.bones;
    let boneMap = mapMMDBones(bones);
    if (!REQUIRED_BONES.every((b) => boneMap[b])) {
      // not MMD naming at all (some converted models keep Mixamo / Unity names)
      boneMap = { ...mapGenericBones(mesh), ...boneMap };
    }
    this.rig = new RetargetRig(this.root, boneMap);
    this.humanoid = this.rig.complete;
    this.metrics = this.rig.metrics;

    this.restPose = new Float32Array(bones.length * 7);
    bones.forEach((b, i) => {
      b.position.toArray(this.restPose, i * 7);
      b.quaternion.toArray(this.restPose, i * 7 + 3);
    });
    // .vmd motion playback (see mmd-motion.js)
    this.motions = {}; // loaded motions by slot: 'dance', 'clip' (an idle clip)
    this.motion = null; // the one selected for playback
    this.playingMotion = null;
    this.motionTime = -1; // < 0: not playing
    this.motionPlaying = false;
    this.posed = this.restPose.slice(); // last pose before IK / grants / physics
    this.blendFrom = this.restPose.slice();
    this.blendStart = -Infinity;
    this.grantsApplied = false;

    const mmd = mesh.geometry.userData.MMD || {};
    this.grants = mmd.grants && mmd.grants.length ? new GrantSolver(mesh, mmd.grants) : GrantlessSolver;

    this.physicsEnabled = true;
    this.physics = null;
    if (hasAmmo && mmd.rigidBodies && mmd.rigidBodies.length) {
      try {
        this.physics = new MMDPhysics(mesh, mmd.rigidBodies, mmd.constraints || [], {});
        this.writeback = planWriteback(this.physics);
        // settle on the first frame, in whatever pose she is first shown in
        this.needsPhysicsReset = true;
      } catch (err) {
        console.warn('[pet] MMD physics disabled:', err);
        this.physics = null;
      }
    }

    this.morphs = {};
    const dict = mesh.morphTargetDictionary || {};
    for (const [key, names] of Object.entries(MORPHS)) {
      const found = names.find((n) => dict[n] !== undefined);
      if (found !== undefined) this.morphs[key] = dict[found];
    }
  }

  setYaw(yaw) {
    // Turn the mesh itself (not the wrapper) so the physics feels the spin.
    this.mesh.rotation.y = yaw;
  }

  setOptions(options) {
    if (options.physics !== undefined && options.physics !== this.physicsEnabled) {
      this.physicsEnabled = options.physics;
      if (this.physics && this.physicsEnabled) this.needsPhysicsReset = true;
    }
  }

  #setMorph(key, value) {
    const index = this.morphs[key];
    if (index === undefined) return;
    // a playing motion owns the morphs it animates
    if (this.motionPlaying && this.motion && this.motion.morphs.has(index)) return;
    this.mesh.morphTargetInfluences[index] = this.motionPlaying && key !== 'blink' ? 0 : value;
  }

  // Finish the keyed pose: fade in from the previous animation source, and
  // remember the result for the next fade.
  #settlePose() {
    const bones = this.mesh.skeleton.bones;
    const posed = this.posed;
    const t = (performance.now() - this.blendStart) / (BLEND_TIME * 1000);
    if (t < 1) {
      const k = t * t * (3 - 2 * t);
      const from = this.blendFrom;
      for (let i = 0; i < bones.length; i += 1) {
        const bone = bones[i];
        const o = i * 7;
        bone.position.set(
          from[o] + (bone.position.x - from[o]) * k,
          from[o + 1] + (bone.position.y - from[o + 1]) * k,
          from[o + 2] + (bone.position.z - from[o + 2]) * k,
        );
        _qb.copy(bone.quaternion);
        bone.quaternion.slerpQuaternions(_qa.fromArray(from, o + 3), _qb, k);
      }
    }
    for (let i = 0; i < bones.length; i += 1) {
      bones[i].position.toArray(posed, i * 7);
      bones[i].quaternion.toArray(posed, i * 7 + 3);
    }
  }

  /**
   * Load a .vmd for this model. Resolves with what the caller needs to stage it.
   * @returns {Promise<{duration: number, reach: number, ik: boolean, baked: boolean, bones: number}>}
   */
  async loadMotion(url, slot = 'dance') {
    const motion = await loadMMDMotion(url, this.mesh, {
      restPose: this.restPose,
      applyGrants: () => this.grants.update(),
      unitsPerHeight: this.unitsPerHeight,
    });
    if (this.disposed) {
      motion.dispose();
      throw new Error('the model was replaced while the motion was loading');
    }
    const old = this.motions[slot];
    this.motions[slot] = motion;
    if (this.motion === old) {
      this.motion = null;
      this.motionTime = -1;
    }
    if (old) old.dispose();
    return {
      duration: motion.duration,
      reach: motion.reach / this.unitsPerHeight, // sideways travel, body heights
      ik: Boolean(motion.ik),
      baked: Boolean(motion.root),
      bones: motion.keyedBones,
    };
  }

  hasMotion(slot = 'dance') {
    return Boolean(this.motions[slot]);
  }

  /** Seconds into the motion in `slot`, or a negative number to play none. */
  setMotionTime(time, slot = 'dance') {
    const motion = time >= 0 ? this.motions[slot] : null;
    this.motion = motion || null;
    this.motionTime = motion ? time : -1;
  }

  applyPose(pose) {
    const bones = this.mesh.skeleton.bones;
    const rest = this.restPose;
    for (let i = 0; i < bones.length; i += 1) {
      bones[i].position.fromArray(rest, i * 7);
      bones[i].quaternion.fromArray(rest, i * 7 + 3);
    }
    const playing = Boolean(this.motion) && this.motionTime >= 0;
    const now = playing ? this.motion : null;
    if (now !== this.playingMotion) {
      // cross-fade between the procedural pose and the motion (or two motions)
      if (this.playingMotion) this.playingMotion.stop();
      this.playingMotion = now;
      this.motionPlaying = playing;
      this.blendFrom.set(this.posed);
      this.blendStart = performance.now();
    }
    if (playing) {
      this.motion.apply(this.motionTime, () => this.#settlePose());
      this.grantsApplied = true;
      // the motion may have re-seated its root on the floor after the pose was
      // recorded; a fade out of the dance has to start from there
      const root = this.motion.root;
      if (root) root.position.toArray(this.posed, bones.indexOf(root) * 7);
    } else {
      if (this.humanoid) {
        this.rig.apply(pose);
      } else if (this.rig.entries.hips) {
        this.rig.entries.hips.node.position.add(pose.hips);
      }
      this.#settlePose();
    }
    const e = pose.expr;
    const joy = this.morphs.joy !== undefined ? e.joy : 0;
    this.#setMorph('joy', joy);
    this.#setMorph('blink', joy > 0.5 ? 0 : Math.max(e.blink, e.sleepy, this.morphs.joy === undefined ? e.joy * 0.9 : 0));
    this.#setMorph('surprised', e.surprised);
    this.#setMorph('mouth', Math.max(e.mouth, e.surprised * 0.3));
    if (this.morphs.smug !== this.morphs.joy) this.#setMorph('smug', joy > 0.5 ? 0 : e.smug * 0.7);
  }

  boneWorldPosition(name, out) {
    return this.rig.boneWorldPosition(name, out);
  }

  /** Window velocity in body heights / s (+x right, +y up). */
  setMotion(vx, vy) {
    this.windowVelocity.set(Number.isFinite(vx) ? vx : 0, Number.isFinite(vy) ? vy : 0);
  }

  update(dt) {
    if (!this.grantsApplied) this.grants.update();
    this.grantsApplied = false;
    if (this.physics && this.physicsEnabled && dt > 0) this.#simulate(Math.min(dt, 1 / 20));
    else this.mesh.updateMatrixWorld(true);
  }

  #simulate(dt) {
    const { mesh, physics, travel } = this;

    // how far the window carried the model this frame, soft-limited
    _travelStep.set(this.windowVelocity.x, this.windowVelocity.y, 0).multiplyScalar(this.unitsPerHeight);
    const speed = _travelStep.length();
    if (speed > 1e-4) _travelStep.multiplyScalar((TRAVEL_LIMIT * Math.tanh(speed / TRAVEL_LIMIT)) / speed);
    travel.addScaledVector(_travelStep, dt);
    // creep back to the origin (too slowly to see) so precision never degrades
    const away = travel.length();
    if (away > 1) travel.multiplyScalar(Math.max(0, away - TRAVEL_HOME * dt) / away);

    // Rigid bodies live in the mesh's own unscaled space: take the mesh out of
    // the scaled avatar hierarchy for the step and put it where it has travelled.
    const parent = mesh.parent;
    mesh.parent = null;
    mesh.position.copy(travel);
    mesh.updateMatrixWorld(true);

    const bodies = physics.bodies;
    if (this.needsPhysicsReset) {
      this.#resetBodies();
      this.needsPhysicsReset = false;
      // let hair and cloth drop into the current pose before anyone sees them
      for (let i = 0; i < SETTLE_STEPS; i += 1) physics.world.stepSimulation(1 / PHYSICS_RATE, 0);
    }
    for (let i = 0; i < bodies.length; i += 1) bodies[i].updateFromBone();
    const steps = THREE.MathUtils.clamp(Math.round(dt * PHYSICS_RATE), 1, MAX_SUBSTEPS);
    // a hair under dt / steps so rounding can never drop a substep
    physics.world.stepSimulation(dt, steps, (dt / steps) * 0.999);
    const writeback = this.writeback;
    for (let i = 0; i < writeback.length; i += 1) writeBone(writeback[i]);

    mesh.parent = parent;
    mesh.position.set(0, 0, 0);
    mesh.updateMatrixWorld(true);

    if (this.#exploded()) {
      // a model whose springs blew up: put everything back and start over
      this.needsPhysicsReset = true;
      this.physicsFaults = (this.physicsFaults || 0) + 1;
      if (this.physicsFaults > 5) {
        console.warn('[pet] MMD physics keeps diverging for this model — disabled');
        this.#destroyPhysics();
      }
    }
  }

  dispose() {
    this.disposed = true;
    for (const motion of Object.values(this.motions)) motion.dispose();
    this.motions = {};
    this.motion = null;
    this.#destroyPhysics();
    super.dispose();
  }

  // MMDPhysics has no teardown of its own; without this every model swap
  // would leave a few hundred rigid bodies behind in the wasm heap.
  #destroyPhysics() {
    const { physics } = this;
    if (!physics) return;
    this.physics = null;
    const world = physics.world;
    try {
      for (const c of physics.constraints) {
        world.removeConstraint(c.constraint);
        destroyQuietly(c.constraint);
      }
      for (const { body } of physics.bodies) {
        world.removeRigidBody(body);
        const state = body.getMotionState();
        const shape = body.getCollisionShape();
        destroyQuietly(body);
        destroyQuietly(state);
        destroyQuietly(shape);
      }
      destroyQuietly(world);
    } catch (err) {
      console.warn('[pet] physics teardown failed:', err);
    }
  }

  // Snap every rigid body back onto its bone, at rest.
  #resetBodies() {
    const { Ammo } = window;
    this.physics.reset();
    const zero = new Ammo.btVector3(0, 0, 0);
    for (const body of this.physics.bodies) {
      body.body.setLinearVelocity(zero);
      body.body.setAngularVelocity(zero);
      body.body.clearForces();
    }
    Ammo.destroy(zero);
  }

  #exploded() {
    const bodies = this.physics.bodies;
    for (let i = 0; i < bodies.length; i += 1) {
      const body = bodies[i];
      if (body.params.type === 0 || body.params.boneIndex === -1) continue;
      const { quaternion: q, position: p } = body.bone;
      if (!Number.isFinite(q.x + q.y + q.z + q.w + p.x + p.y + p.z)) return true;
    }
    return false;
  }
}
