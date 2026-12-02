// Shared avatar contract.
//
// Every model type (built-in, VRM, MMD, glTF) is wrapped in an Avatar that
// accepts the same thing: a Pose expressed on a *normalized humanoid* —
// T-pose at rest, bone axes aligned with the model (+Y up, +Z forward,
// character's left = +X), and height scaled to 1 unit with the feet at y = 0.
// The animator only ever talks to this normalized rig, which is what makes
// models swappable.
import * as THREE from 'three';

// Parent-before-child order.
export const BONES = [
    'hips', 'spine', 'chest', 'neck', 'head',
    'leftUpperArm', 'leftLowerArm', 'leftHand',
    'rightUpperArm', 'rightLowerArm', 'rightHand',
    'leftUpperLeg', 'leftLowerLeg', 'leftFoot',
    'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
];

export const PARENT = {
    spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
    leftUpperArm: 'chest', leftLowerArm: 'leftUpperArm', leftHand: 'leftLowerArm',
    rightUpperArm: 'chest', rightLowerArm: 'rightUpperArm', rightHand: 'rightLowerArm',
    leftUpperLeg: 'hips', leftLowerLeg: 'leftUpperLeg', leftFoot: 'leftLowerLeg',
    rightUpperLeg: 'hips', rightLowerLeg: 'rightUpperLeg', rightFoot: 'rightLowerLeg',
};

export const EXPRESSIONS = ['blink', 'joy', 'surprised', 'sleepy', 'smug', 'mouth'];

/**
 * A pose of the normalized humanoid: a local rotation per bone, the hips'
 * offset from rest (in body heights) and expression weights (0..1).
 */
export class Pose {
    constructor() {
        this.q = {};
        for (const b of BONES) {
            this.q[b] = new THREE.Quaternion();
        }
        this.hips = new THREE.Vector3(); // offset from rest, in body heights
        this.expr = {};
        for (const e of EXPRESSIONS) {
            this.expr[e] = 0;
        }
    }

    /**
     * Returns this pose reset to rest: identity rotations, no offset, neutral face.
     *
     * @return {Pose} This pose.
     */
    reset() {
        for (const b of BONES) {
            this.q[b].identity();
        }
        this.hips.set(0, 0, 0);
        for (const e of EXPRESSIONS) {
            this.expr[e] = 0;
        }
        return this;
    }

    /**
     * Returns this pose after copying `p` into it.
     *
     * @param {Pose} p Source pose.
     * @return {Pose} This pose.
     */
    copy(p) {
        for (const b of BONES) {
            this.q[b].copy(p.q[b]);
        }
        this.hips.copy(p.hips);
        for (const e of EXPRESSIONS) {
            this.expr[e] = p.expr[e];
        }
        return this;
    }

    /**
     * Returns this pose set to the blend of `a` and `b`.
     *
     * @param {Pose} a Pose at t = 0.
     * @param {Pose} b Pose at t = 1.
     * @param {number} t Blend weight.
     * @return {Pose} This pose.
     */
    lerpPoses(a, b, t) {
        for (const k of BONES) {
            this.q[k].slerpQuaternions(a.q[k], b.q[k], t);
        }
        this.hips.lerpVectors(a.hips, b.hips, t);
        for (const e of EXPRESSIONS) {
            this.expr[e] = a.expr[e] + (b.expr[e] - a.expr[e]) * t;
        }
        return this;
    }
}

/**
 * Returns the proportions the animator needs, in body heights (chibi-ish
 * defaults for models whose joints cannot be measured).
 *
 * @return {object} hipsY, upperLeg, lowerLeg, ankleY, headY, shoulderY, arm.
 */
export function defaultMetrics() {
    return {
        hipsY: 0.5, upperLeg: 0.23, lowerLeg: 0.23, ankleY: 0.05,
        headY: 0.85, shoulderY: 0.78, arm: 0.3,
    };
}

/**
 * Returns metrics measured from rest-pose joint positions (already in
 * normalized space).
 *
 * @param {(name: string) => THREE.Vector3 | null} get Looks up a humanoid joint's position.
 * @return {object} Metrics (see defaultMetrics), plus legTopY.
 */
export function metricsFromJoints(get) {
    const m = defaultMetrics();
    const p = (name) => get(name);
    const hips = p('hips');
    const ul = p('leftUpperLeg') || p('rightUpperLeg');
    const ll = p('leftLowerLeg') || p('rightLowerLeg');
    const ft = p('leftFoot') || p('rightFoot');
    const head = p('head');
    const ua = p('leftUpperArm') || p('rightUpperArm');
    const la = p('leftLowerArm') || p('rightLowerArm');
    const hand = p('leftHand') || p('rightHand');
    if (hips) {
        m.hipsY = hips.y;
    }
    if (ul && ll) {
        m.upperLeg = ul.distanceTo(ll);
    }
    if (ll && ft) {
        m.lowerLeg = ll.distanceTo(ft);
    }
    if (ft) {
        m.ankleY = Math.max(0.01, ft.y);
    }
    if (ul) {
        m.legTopY = ul.y;
    }
    if (head) {
        m.headY = head.y;
    }
    if (ua) {
        m.shoulderY = ua.y;
    }
    if (ua && la && hand) {
        m.arm = ua.distanceTo(la) + la.distanceTo(hand);
    }
    if (m.legTopY === undefined) {
        m.legTopY = m.hipsY;
    }
    return m;
}

/**
 * Base class of every avatar: one model on screen, posed through the
 * normalized humanoid. Subclasses override the hooks they support; the
 * defaults do nothing so the app can call every hook on every avatar.
 */
export class Avatar {
    constructor() {
        /** Scene node holding the model, scaled to one unit tall with the feet at y = 0. */
        this.root = new THREE.Group();
        /** 'builtin', 'mmd', 'vrm' or 'gltf'. */
        this.kind = 'base';
        /** Name shown in the menu. */
        this.label = '';
        /** Whether the model has a humanoid skeleton the moves can drive. */
        this.humanoid = true;
        /** Body proportions in body heights (see defaultMetrics). */
        this.metrics = defaultMetrics();
        this.wantsOutline = true;
        /** Lighting preset the stage uses for this model (see Stage.setLighting). */
        this.lighting = 'studio';
        /** Widest point from the centre line at rest, in body heights. */
        this.halfWidth = 0.5;
        /** Current facing, radians (read by the props). */
        this.yaw = 0;
    }

    /**
     * Poses the model for this frame.
     *
     * @param {Pose} pose Pose on the normalized humanoid.
     */
    applyPose(pose) {}

    /**
     * Turns the model to face `yaw`.
     *
     * @param {number} yaw Radians, 0 = facing the viewer.
     */
    setYaw(yaw) {
        this.yaw = yaw;
        this.root.rotation.y = yaw;
    }

    /**
     * Sets the world-space point the eyes should follow (optional).
     *
     * @param {THREE.Vector3} point Look target.
     */
    setLookTarget(point) {}

    /**
     * Writes the world position of a humanoid bone.
     *
     * @param {string} name Humanoid bone name.
     * @param {THREE.Vector3} out Receives the position.
     * @return {boolean} False when unavailable.
     */
    boneWorldPosition(name, out) {
        return false;
    }

    /**
     * Applies user options.
     *
     * @param {{physics?: boolean}} options Options the model may care about.
     */
    setOptions(options) {}

    /**
     * Tells the model how fast its window moves, for secondary motion.
     *
     * @param {number} vx Body heights / s, +x right.
     * @param {number} vy Body heights / s, +y up.
     */
    setWindowVelocity(vx, vy) {}

    /**
     * Advances per-frame simulation (physics, spring bones) after posing.
     *
     * @param {number} dt Seconds since the last frame.
     */
    update(dt) {}

    /** Frees GPU resources. */
    dispose() {
        disposeObject(this.root);
    }
}

/**
 * Frees the geometries, materials and textures under `root`.
 *
 * @param {THREE.Object3D} root Subtree to free.
 */
export function disposeObject(root) {
    root.traverse((o) => {
        if (o.geometry) {
            o.geometry.dispose();
        }
        const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const m of mats) {
            for (const v of Object.values(m)) {
                if (v && v.isTexture) {
                    v.dispose();
                }
            }
            if (m.uniforms) {
                for (const u of Object.values(m.uniforms)) {
                    if (u && u.value && u.value.isTexture) {
                        u.value.dispose();
                    }
                }
            }
            m.dispose();
        }
    });
}

/**
 * Returns the bounding box of the parts of a mesh that are actually drawn.
 * Models often carry geometry that starts fully transparent and is switched
 * on by a morph (wings, effects, alternate outfits); counting it would shrink
 * the character to a fraction of the window.
 *
 * @param {THREE.Mesh} mesh The mesh.
 * @return {THREE.Box3} Bounds in the mesh's own space (empty if nothing is drawn).
 */
export function visibleBounds(mesh) {
    const box = new THREE.Box3();
    const { geometry } = mesh;
    const position = geometry && geometry.attributes.position;
    if (!position || !geometry.groups.length) {
        return box;
    }
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const index = geometry.index;
    const v = new THREE.Vector3();
    for (const group of geometry.groups) {
        const material = materials[group.materialIndex];
        if (!material || material.visible === false || material.opacity <= 0.01) {
            continue;
        }
        const end = Math.min(group.start + group.count, index ? index.count : position.count);
        for (let i = group.start; i < end; i += 1) {
            box.expandByPoint(v.fromBufferAttribute(position, index ? index.getX(i) : i));
        }
    }
    return box;
}

/**
 * Returns `content` wrapped in a group scaled to one unit tall, feet on
 * y = 0, centred on x / z.
 *
 * @param {THREE.Object3D} content The model.
 * @param {{x: number, z: number} | null} centerHint Centre to use instead of the box centre.
 * @param {boolean} floorAtOrigin Trust the model's origin as the floor (MMD / VRM are authored that way)
 *         instead of the lowest vertex.
 * @param {THREE.Box3 | null} bounds Overrides the measured box when not empty (see visibleBounds).
 * @return {{fit: THREE.Group, scale: number, halfWidth: number}} The wrapping group (add it to the avatar
 *         root), the scale applied and how far the content reaches sideways, in body heights.
 */
export function fitToUnitHeight(content, centerHint = null, floorAtOrigin = false, bounds = null) {
    const fit = new THREE.Group();
    fit.add(content);
    fit.updateMatrixWorld(true);
    const box = bounds && !bounds.isEmpty() ? bounds : new THREE.Box3().setFromObject(content);
    if (box.isEmpty()) {
        return { fit, scale: 1, halfWidth: 0.5 };
    }
    const floor = floorAtOrigin && box.max.y > 0 ? 0 : box.min.y;
    const height = Math.max(1e-6, box.max.y - floor);
    const scale = 1 / height;
    const cx = centerHint ? centerHint.x : (box.min.x + box.max.x) / 2;
    const cz = centerHint ? centerHint.z : (box.min.z + box.max.z) / 2;
    fit.scale.setScalar(scale);
    fit.position.set(-cx * scale, -floor * scale, -cz * scale);
    fit.updateMatrixWorld(true);
    const halfWidth = Math.max(box.max.x - cx, cx - box.min.x) * scale;
    return { fit, scale, halfWidth };
}
