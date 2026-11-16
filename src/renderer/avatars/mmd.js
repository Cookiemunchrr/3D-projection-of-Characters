// MMD (PMX / PMD) avatars — the format HoYoverse publishes its official
// character models in. Uses three's MMDLoader for the mesh + toon materials,
// our RetargetRig for posing, and MMDPhysics (ammo.js) for hair and cloth.
import * as THREE from 'three';
import { MMDLoader } from 'three/examples/jsm/loaders/MMDLoader.js';
import { MMDPhysics } from 'three/examples/jsm/animation/MMDPhysics.js';
import { Avatar, fitToUnitHeight } from './base.js';
import { RetargetRig, mapMMDBones } from './rig.js';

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
  const loader = new MMDLoader();
  const [mesh, ammo] = await Promise.all([loader.loadAsync(url), ensureAmmo()]);
  const avatar = new MMDAvatar(mesh, Boolean(ammo));
  avatar.label = label || mesh.name || 'MMD model';
  return avatar;
}

const GrantlessSolver = { update() {} };

class GrantSolver {
  // Applies PMX "append rotation" links (e.g. the D-bones that actually skin
  // the legs follow the leg bones we pose).
  constructor(mesh, grants) {
    this.bones = mesh.skeleton.bones;
    this.grants = (grants || []).filter((g) => !g.isLocal && g.affectRotation);
    this.q = new THREE.Quaternion();
  }

  update() {
    for (const g of this.grants) {
      const bone = this.bones[g.index];
      const source = this.bones[g.parentIndex];
      if (!bone || !source) continue;
      this.q.identity().slerp(source.quaternion, g.ratio);
      bone.quaternion.multiply(this.q);
    }
  }
}

class MMDAvatar extends Avatar {
  constructor(mesh, hasAmmo) {
    super();
    this.kind = 'mmd';
    this.mesh = mesh;
    mesh.frustumCulled = false;

    const { fit } = fitToUnitHeight(mesh, { x: 0, z: 0 }, true);
    this.root.add(fit);
    this.root.updateMatrixWorld(true);

    const bones = mesh.skeleton.bones;
    this.rig = new RetargetRig(this.root, mapMMDBones(bones));
    this.humanoid = this.rig.complete;
    this.metrics = this.rig.metrics;

    this.restPose = new Float32Array(bones.length * 7);
    bones.forEach((b, i) => {
      b.position.toArray(this.restPose, i * 7);
      b.quaternion.toArray(this.restPose, i * 7 + 3);
    });

    const mmd = mesh.geometry.userData.MMD || {};
    this.grants = mmd.grants && mmd.grants.length ? new GrantSolver(mesh, mmd.grants) : GrantlessSolver;

    this.physicsEnabled = true;
    this.physics = null;
    if (hasAmmo && mmd.rigidBodies && mmd.rigidBodies.length) {
      try {
        this.physics = new MMDPhysics(mesh, mmd.rigidBodies, mmd.constraints || [], {});
        this.physics.warmup(30);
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
    if (index !== undefined) this.mesh.morphTargetInfluences[index] = value;
  }

  applyPose(pose) {
    const bones = this.mesh.skeleton.bones;
    const rest = this.restPose;
    for (let i = 0; i < bones.length; i += 1) {
      bones[i].position.fromArray(rest, i * 7);
      bones[i].quaternion.fromArray(rest, i * 7 + 3);
    }
    if (this.humanoid) {
      this.rig.apply(pose);
    } else if (this.rig.entries.hips) {
      this.rig.entries.hips.node.position.add(pose.hips);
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

  update(dt) {
    this.grants.update();
    this.mesh.updateMatrixWorld(true);
    if (this.physics && this.physicsEnabled) {
      if (this.needsPhysicsReset) {
        this.physics.reset();
        this.needsPhysicsReset = false;
      }
      this.physics.update(Math.min(dt, 1 / 20));
    }
  }
}
