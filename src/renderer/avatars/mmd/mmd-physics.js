// Hair and cloth physics for MMD models: three's MMDPhysics (ammo.js) driven at
// a fixed rate, fed with the window's own movement, and torn down properly.
import * as THREE from 'three';
import { MMDPhysics } from 'three/examples/jsm/animation/MMDPhysics.js';

// Physics runs at a fixed rate whatever the display refresh is. (MMDPhysics'
// own update() advances a whole 1/65 s step per frame, so on a 120 Hz screen
// hair and cloth moved almost twice as fast as they should.)
const PHYSICS_RATE = 60; // simulation steps per second (at least one per frame)
const MAX_SUBSTEPS = 6;
const SETTLE_STEPS = 48; // run after a reset, before the result is shown
const MAX_STEP_SECONDS = 1 / 20;
const MAX_FAULTS = 5;
// The window moving across the desktop carries the model through physics
// space, so hair and cloth trail behind a walk, a drag or a fall. Speeds are
// in model units / s and soft-limited: a flick of the mouse is far faster than
// anything a model's springs were tuned for.
const TRAVEL_LIMIT = 42;
const TRAVEL_HOME = 0.4; // units / s the frame drifts back to the origin
const BODY_TYPE_KINEMATIC = 0;
const BODY_TYPE_DYNAMIC = 1;
const BODY_TYPE_DYNAMIC_WITH_BONE = 2;

const scratchStep = new THREE.Vector3();
const scratchInverse = new THREE.Matrix4();

let ammoPromise = null;

/**
 * Loads ammo.js (once). Resolves with the library, or null when it cannot load
 * — models then simply have no hair / cloth physics.
 *
 * @return {Promise<object | null>} The Ammo namespace.
 */
export function ensureAmmo() {
    if (ammoPromise) {
        return ammoPromise;
    }
    ammoPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = new URL('libs/ammo.wasm.js', document.baseURI).href;
        script.onload = () => {
            window.Ammo().then((library) => {
                window.Ammo = library;
                resolve(library);
            }, reject);
        };
        script.onerror = () => reject(new Error('could not load ammo.js'));
        document.head.appendChild(script);
    }).catch((error) => {
        console.warn('[pet] physics unavailable:', error);
        return null;
    });
    return ammoPromise;
}

/**
 * Returns the order in which simulated bones are written back, parents first.
 *
 * RigidBody.updateBone() refreshes the bone's whole subtree every time, which
 * is quadratic along hair and cloth chains and cost about as much as the solver
 * itself. Visiting the bones parents-first, each one only needs its own world
 * matrix recomputed.
 *
 * @param {MMDPhysics} physics The physics instance.
 * @return {{body: object, between: THREE.Bone[], depth: number}[]} Write-back plan.
 */
function planWriteback(physics) {
    const dynamicBodies = physics.bodies.filter((body) => {
        return body.params.type !== BODY_TYPE_KINEMATIC && body.params.boneIndex !== -1;
    });
    const simulatedBones = new Set(dynamicBodies.map((body) => body.bone));
    const depthOf = (bone) => {
        let depth = 0;
        for (let node = bone.parent; node; node = node.parent) {
            depth += 1;
        }
        return depth;
    };
    return dynamicBodies.map((body) => {
        // posed-only bones between this one and its nearest simulated ancestor go
        // stale once that ancestor has been written; they are refreshed on the way
        const between = [];
        let node = body.bone.parent;
        while (node && node.isBone && !simulatedBones.has(node)) {
            between.unshift(node);
            node = node.parent;
        }
        if (!node || !node.isBone) {
            between.length = 0; // nothing simulated above: still fresh
        }
        return { body, between, depth: depthOf(body.bone) };
    }).sort((a, b) => a.depth - b.depth);
}

/**
 * Writes one simulated rigid body back onto its bone.
 *
 * @param {{body: object, between: THREE.Bone[]}} entry A write-back plan entry.
 */
function writeBone({ body, between }) {
    const { bone } = body;
    const parent = bone.parent;
    if (!parent) {
        body.updateBone();
        return;
    }
    for (let i = 0; i < between.length; i += 1) {
        const node = between[i];
        node.matrixWorld.multiplyMatrices(node.parent.matrixWorld, node.matrix);
    }
    bone.matrixWorld.multiplyMatrices(parent.matrixWorld, bone.matrix);
    body._updateBoneRotation();
    if (body.params.type === BODY_TYPE_DYNAMIC) {
        const transform = body._getWorldTransformForBone();
        const origin = transform.getOrigin();
        bone.position.set(origin.x(), origin.y(), origin.z())
                .applyMatrix4(scratchInverse.copy(parent.matrixWorld).invert());
        body.manager.freeTransform(transform);
    }
    bone.updateMatrix();
    bone.matrixWorld.multiplyMatrices(parent.matrixWorld, bone.matrix);
    if (body.params.type === BODY_TYPE_DYNAMIC_WITH_BONE) {
        body._setPositionFromBone();
    }
}

/**
 * Frees an ammo.js object, ignoring objects that are not ours to free.
 *
 * @param {object | null} object Ammo object.
 */
function destroyQuietly(object) {
    try {
        if (object) {
            window.Ammo.destroy(object);
        }
    } catch {
        // not ours to free
    }
}

/**
 * Steps a model's rigid bodies at a fixed rate and writes them back onto the
 * skeleton.
 */
export class MMDPhysicsDriver {
    /**
     * Creates the physics world for `mesh`. Throws if ammo.js rejects the model.
     *
     * @param {THREE.SkinnedMesh} mesh The MMD mesh.
     * @param {{rigidBodies: object[], constraints?: object[]}} data PMX physics data (userData.MMD).
     * @param {number} unitsPerHeight Model units in one body height.
     */
    constructor(mesh, data, unitsPerHeight) {
        this.#mesh = mesh;
        this.#unitsPerHeight = unitsPerHeight;
        this.#physics = new MMDPhysics(mesh, data.rigidBodies, data.constraints || [], {});
        this.#writeback = planWriteback(this.#physics);
    }

    #mesh;
    #unitsPerHeight;
    #physics;
    #writeback;
    #windowVelocity = new THREE.Vector2(); // body heights / s
    #travel = new THREE.Vector3(); // where the model is in physics space
    #needsReset = true; // settle on the first frame, in whatever pose she is first shown in
    #faultCount = 0;

    /** Whether the simulation is still alive (it gives up on models that keep exploding). */
    get isAlive() {
        return this.#physics !== null;
    }

    /** The underlying MMDPhysics (for tests and diagnostics). */
    get physics() {
        return this.#physics;
    }

    /** Makes the next step snap every body back onto its bone and settle first. */
    requestReset() {
        this.#needsReset = true;
    }

    /**
     * Sets how fast the window is moving across the desktop.
     *
     * @param {number} vx Body heights / s, +x right.
     * @param {number} vy Body heights / s, +y up.
     */
    setWindowVelocity(vx, vy) {
        this.#windowVelocity.set(Number.isFinite(vx) ? vx : 0, Number.isFinite(vy) ? vy : 0);
    }

    /**
     * Advances the simulation by `dt` seconds on the current pose.
     *
     * @param {number} dt Seconds since the last frame.
     */
    step(dt) {
        if (!this.#physics) {
            return;
        }
        const seconds = Math.min(dt, MAX_STEP_SECONDS);
        const mesh = this.#mesh;
        const physics = this.#physics;
        this.#advanceTravel(seconds);

        // Rigid bodies live in the mesh's own unscaled space: take the mesh out of
        // the scaled avatar hierarchy for the step and put it where it has travelled.
        const parent = mesh.parent;
        mesh.parent = null;
        mesh.position.copy(this.#travel);
        mesh.updateMatrixWorld(true);

        if (this.#needsReset) {
            this.#resetBodies();
            this.#needsReset = false;
            // let hair and cloth drop into the current pose before anyone sees them
            for (let i = 0; i < SETTLE_STEPS; i += 1) {
                physics.world.stepSimulation(1 / PHYSICS_RATE, 0);
            }
        }
        const bodies = physics.bodies;
        for (let i = 0; i < bodies.length; i += 1) {
            bodies[i].updateFromBone();
        }
        const steps = THREE.MathUtils.clamp(Math.round(seconds * PHYSICS_RATE), 1, MAX_SUBSTEPS);
        // a hair under seconds / steps so rounding can never drop a substep
        physics.world.stepSimulation(seconds, steps, (seconds / steps) * 0.999);
        for (let i = 0; i < this.#writeback.length; i += 1) {
            writeBone(this.#writeback[i]);
        }

        mesh.parent = parent;
        mesh.position.set(0, 0, 0);
        mesh.updateMatrixWorld(true);
        this.#recoverFromDivergence();
    }

    // How far the window carried the model this frame, soft-limited, creeping
    // back to the origin (too slowly to see) so precision never degrades.
    #advanceTravel(seconds) {
        const travel = this.#travel;
        scratchStep.set(this.#windowVelocity.x, this.#windowVelocity.y, 0).multiplyScalar(this.#unitsPerHeight);
        const speed = scratchStep.length();
        if (speed > 1e-4) {
            scratchStep.multiplyScalar((TRAVEL_LIMIT * Math.tanh(speed / TRAVEL_LIMIT)) / speed);
        }
        travel.addScaledVector(scratchStep, seconds);
        const distance = travel.length();
        if (distance > 1) {
            travel.multiplyScalar(Math.max(0, distance - TRAVEL_HOME * seconds) / distance);
        }
    }

    // A model whose springs blew up: put everything back and start over, and
    // give up on it if that keeps happening.
    #recoverFromDivergence() {
        if (!this.#hasExploded()) {
            return;
        }
        this.#needsReset = true;
        this.#faultCount += 1;
        if (this.#faultCount > MAX_FAULTS) {
            console.warn('[pet] MMD physics keeps diverging for this model — disabled');
            this.dispose();
        }
    }

    #hasExploded() {
        const bodies = this.#physics.bodies;
        for (let i = 0; i < bodies.length; i += 1) {
            const body = bodies[i];
            if (body.params.type === BODY_TYPE_KINEMATIC || body.params.boneIndex === -1) {
                continue;
            }
            const { quaternion: q, position: p } = body.bone;
            if (!Number.isFinite(q.x + q.y + q.z + q.w + p.x + p.y + p.z)) {
                return true;
            }
        }
        return false;
    }

    // Snap every rigid body back onto its bone, at rest.
    #resetBodies() {
        const { Ammo } = window;
        this.#physics.reset();
        const zero = new Ammo.btVector3(0, 0, 0);
        for (const body of this.#physics.bodies) {
            body.body.setLinearVelocity(zero);
            body.body.setAngularVelocity(zero);
            body.body.clearForces();
        }
        Ammo.destroy(zero);
    }

    /**
     * Frees the ammo.js world. MMDPhysics has no teardown of its own; without
     * this every model swap would leave a few hundred rigid bodies behind in
     * the wasm heap.
     */
    dispose() {
        const physics = this.#physics;
        if (!physics) {
            return;
        }
        this.#physics = null;
        const world = physics.world;
        try {
            for (const constraint of physics.constraints) {
                world.removeConstraint(constraint.constraint);
                destroyQuietly(constraint.constraint);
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
        } catch (error) {
            console.warn('[pet] physics teardown failed:', error);
        }
    }
}
