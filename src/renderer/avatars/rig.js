// Retargets normalized-humanoid poses onto an arbitrary skeleton.
//
// Given the model's bones in their rest pose, for every mapped bone we record
//   Wrest  – its rest world rotation (in the avatar's normalized space)
//   C      – the rotation taking the T-pose limb direction to the rest limb
//            direction (non-identity for A-pose rigs such as MMD)
// A normalized local rotation R then becomes the real bone's local rotation
//   q = WrestParent⁻¹ · C(parent) · R · C⁻¹ · Wrest
// so the same pose data drives A-pose MMD rigs, Mixamo-style glTF rigs, etc.
import * as THREE from 'three';
import { BONES, PARENT, metricsFromJoints } from './base.js';

const X_POS = new THREE.Vector3(1, 0, 0);
const X_NEG = new THREE.Vector3(-1, 0, 0);
const Y_NEG = new THREE.Vector3(0, -1, 0);

const LIMB_DIRECTIONS = {
    leftUpperArm: ['leftLowerArm', X_POS],
    leftLowerArm: ['leftHand', X_POS],
    rightUpperArm: ['rightLowerArm', X_NEG],
    rightLowerArm: ['rightHand', X_NEG],
    leftUpperLeg: ['leftLowerLeg', Y_NEG],
    leftLowerLeg: ['leftFoot', Y_NEG],
    rightUpperLeg: ['rightLowerLeg', Y_NEG],
    rightLowerLeg: ['rightFoot', Y_NEG],
};

export const REQUIRED_BONES = [
    'hips', 'head',
    'leftUpperArm', 'leftLowerArm', 'rightUpperArm', 'rightLowerArm',
    'leftUpperLeg', 'leftLowerLeg', 'rightUpperLeg', 'rightLowerLeg',
];

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

/**
 * Retargets normalized-humanoid poses onto one model's skeleton (see the
 * explanation at the top of this file).
 */
export class RetargetRig {
    /**
     * @param {THREE.Object3D} space  node whose local frame is normalized space
     * @param {Record<string, THREE.Object3D>} boneMap  humanoid name → bone
     */
    constructor(space, boneMap) {
        this.space = space;
        this.entries = {};
        space.updateWorldMatrix(true, true);
        const inv = new THREE.Matrix4().copy(space.matrixWorld).invert();

        for (const name of BONES) {
            const node = boneMap[name];
            if (!node) {
                continue;
            }
            const e = {
                node,
                restQ: node.quaternion.clone(),
                restP: node.position.clone(),
                wRest: new THREE.Quaternion(),
                wParentRestInv: new THREE.Quaternion(),
                pos: new THREE.Vector3(),
                C: new THREE.Quaternion(),
                Cinv: new THREE.Quaternion(),
                parent: null,
            };
            _m.multiplyMatrices(inv, node.matrixWorld).decompose(e.pos, e.wRest, _s);
            if (node.parent) {
                _m.multiplyMatrices(inv, node.parent.matrixWorld).decompose(_p, e.wParentRestInv, _s);
                e.wParentRestInv.invert();
            }
            let parent = PARENT[name];
            while (parent && !boneMap[parent]) {
                parent = PARENT[parent];
            }
            e.parent = parent || null;
            this.entries[name] = e;
        }

        for (const [name, [child, tDir]] of Object.entries(LIMB_DIRECTIONS)) {
            const e = this.entries[name];
            const c = this.entries[child];
            if (!e || !c) {
                continue;
            }
            _v.subVectors(c.pos, e.pos);
            if (_v.lengthSq() < 1e-10) {
                continue;
            }
            e.C.setFromUnitVectors(tDir, _v.normalize());
        }
        if (this.entries.leftHand && this.entries.leftLowerArm) {
            this.entries.leftHand.C.copy(this.entries.leftLowerArm.C);
        }
        if (this.entries.rightHand && this.entries.rightLowerArm) {
            this.entries.rightHand.C.copy(this.entries.rightLowerArm.C);
        }
        for (const e of Object.values(this.entries)) {
            e.Cinv.copy(e.C).invert();
        }

        // Converts a normalized-space offset into the hips parent's local frame.
        const hips = this.entries.hips;
        this.hipsOffsetMatrix = new THREE.Matrix3();
        if (hips && hips.node.parent) {
            _m.multiplyMatrices(inv, hips.node.parent.matrixWorld).invert();
            this.hipsOffsetMatrix.setFromMatrix4(_m);
        }

        this.metrics = metricsFromJoints((n) => (this.entries[n] ? this.entries[n].pos : null));
    }

    get complete() {
        return REQUIRED_BONES.every((b) => this.entries[b]);
    }

    /**
     * Puts every mapped bone back to its rest rotation and position.
     */
    restPose() {
        for (const e of Object.values(this.entries)) {
            e.node.quaternion.copy(e.restQ);
            e.node.position.copy(e.restP);
        }
    }

    /**
     * Poses the mapped bones from a normalized-humanoid pose.
     *
     * @param {Pose} pose The pose.
     */
    apply(pose) {
        for (const name of BONES) {
            const e = this.entries[name];
            if (!e) {
                continue;
            }
            _q.copy(e.wParentRestInv);
            if (e.parent) {
                _q.multiply(this.entries[e.parent].C);
            }
            _q.multiply(pose.q[name]).multiply(e.Cinv).multiply(e.wRest);
            e.node.quaternion.copy(_q);
        }
        const hips = this.entries.hips;
        if (hips) {
            _v.copy(pose.hips).applyMatrix3(this.hipsOffsetMatrix);
            hips.node.position.copy(hips.restP).add(_v);
        }
    }

    /**
     * Writes the world position of a humanoid bone.
     *
     * @param {string} name Humanoid bone name.
     * @param {THREE.Vector3} out Receives the position.
     * @return {boolean} False when the bone is not mapped.
     */
    boneWorldPosition(name, out) {
        const e = this.entries[name];
        if (!e) {
            return false;
        }
        e.node.getWorldPosition(out);
        return true;
    }
}

// ---- bone-name auto mapping -------------------------------------------------

// MMD (PMX / PMD) bone names: the standard Japanese ones first, then the
// Chinese and English renames that edited / re-exported models often carry.
// Earlier entries win.
const MMD_SIDED = {
    UpperArm: ['腕', '臂', '手臂', '上臂', 'arm', 'upperarm'],
    LowerArm: ['ひじ', '肘', '手肘', 'elbow', 'lowerarm', 'forearm'],
    Hand: ['手首', '手腕', 'wrist', 'hand'],
    UpperLeg: ['足', '腿', '大腿', 'leg', 'upperleg', 'thigh'],
    LowerLeg: ['ひざ', '膝', '膝盖', '小腿', 'knee', 'lowerleg'],
    Foot: ['足首', '脚踝', '脚腕', '足腕', '脚', 'ankle', 'foot'],
};
const MMD_SIDES = { left: ['左', 'left', 'l'], right: ['右', 'right', 'r'] };

const MMD_NAMES = {
    hips: ['腰', 'グルーブ', 'センター', '中心', 'waist', 'hips', 'groove', 'center'],
    spine: ['上半身', '上半身1', 'upperbody', 'spine'],
    chest: ['上半身2', '上半身3', 'upperbody2', 'chest'],
    neck: ['首', '颈', '脖子', 'neck'],
    head: ['頭', '头', 'head'],
};
for (const [side, marks] of Object.entries(MMD_SIDES)) {
    for (const [part, bases] of Object.entries(MMD_SIDED)) {
        const names = [];
        // 左腕 / leftarm / larm, then arm_L / arm.L style suffixes
        for (const base of bases) {
            for (const mark of marks) {
                names.push(mark + base);
            }
        }
        for (const base of bases) {
            for (const mark of marks) {
                names.push(base + mark);
            }
        }
        MMD_NAMES[side + part] = names;
    }
}

// Fold width variants (ｾﾝﾀｰ → センター, ２ → 2), case and separators.
function mmdCanon(name) {
    return name.normalize('NFKC').toLowerCase().replace(/[\s_.\-:]+/g, '');
}

function isAncestor(ancestor, node) {
    for (let n = node.parent; n; n = n.parent) {
        if (n === ancestor) {
            return true;
        }
    }
    return false;
}

/**
 * Returns the humanoid bone map of an MMD skeleton, matching the standard
 * Japanese bone names and common Chinese / English renames.
 *
 * @param {THREE.Bone[]} bones The skeleton's bones.
 * @return {Record<string, THREE.Bone>} Humanoid name → bone.
 */
export function mapMMDBones(bones) {
    const byName = new Map();
    for (const b of bones) {
        const key = mmdCanon(b.name);
        if (key && !byName.has(key)) {
            byName.set(key, b);
        }
    }
    const map = {};
    const taken = new Set();
    for (const [name, candidates] of Object.entries(MMD_NAMES)) {
        for (const c of candidates) {
            const bone = byName.get(c);
            if (bone && !taken.has(bone)) {
                map[name] = bone;
                taken.add(bone);
                break;
            }
        }
    }
    // 上半身 is the spine only when a second upper-body bone exists above it.
    if (map.spine && map.chest && !isAncestor(map.spine, map.chest)) {
        delete map.chest;
    }
    // The hips bone must carry both the legs and the upper body.
    if (map.leftUpperLeg && map.spine) {
        for (const c of MMD_NAMES.hips) {
            const b = byName.get(c);
            if (b && isAncestor(b, map.leftUpperLeg) && isAncestor(b, map.spine)) {
                map.hips = b;
                break;
            }
        }
    }
    return map;
}

// Generic rigs (Mixamo, VRoid glTF export, Unreal/Unity-style, Blender "Arm.L").
function canon(name) {
    return name
            .replace(/^mixamorig\d*:?/i, '')
            .replace(/^J_(Bip|Adj|Sec)_[CLR]_/i, (m) => (/_L_$/i.test(m) ? 'left' : /_R_$/i.test(m) ? 'right' : ''))
            .replace(/[\s_.\-:]+/g, '')
            .toLowerCase();
}

const sidePatterns = (side, base) => [
    `${side}${base}`, `${side[0]}${base}`, `${base}${side}`, `${base}${side[0]}`,
];

const GENERIC = {
    hips: ['hips', 'hip', 'pelvis', 'root'],
    spine: ['spine', 'spine1', 'spine01', 'waist'],
    chest: ['chest', 'spine2', 'spine02', 'upperchest', 'spine3'],
    neck: ['neck', 'neck1', 'neck01'],
    head: ['head'],
};
const SIDED = {
    UpperArm: ['upperarm', 'arm'],
    LowerArm: ['lowerarm', 'forearm', 'elbow'],
    Hand: ['hand', 'wrist'],
    UpperLeg: ['upperleg', 'upleg', 'thigh'],
    LowerLeg: ['lowerleg', 'leg', 'calf', 'shin', 'knee'],
    Foot: ['foot', 'ankle'],
};

/**
 * Returns the humanoid bone map of a generic rig (Mixamo, VRoid export,
 * Unreal / Unity style, Blender "Arm.L").
 *
 * @param {THREE.Object3D} root Model root to search.
 * @return {Record<string, THREE.Object3D>} Humanoid name → node.
 */
export function mapGenericBones(root) {
    const byCanon = new Map();
    root.traverse((o) => {
        if (!o.isBone && o.type !== 'Object3D' && o.type !== 'Group') {
            return;
        }
        const c = canon(o.name);
        if (c && !byCanon.has(c)) {
            byCanon.set(c, o);
        }
    });
    const map = {};
    for (const [name, candidates] of Object.entries(GENERIC)) {
        for (const c of candidates) {
            if (byCanon.has(c)) {
                map[name] = byCanon.get(c);
                break;
            }
        }
    }
    for (const [suffix, bases] of Object.entries(SIDED)) {
        for (const side of ['left', 'right']) {
            const key = side + suffix;
            outer:
            for (const base of bases) {
                for (const p of sidePatterns(side, base)) {
                    const node = byCanon.get(p);
                    if (node && !Object.values(map).includes(node)) {
                        map[key] = node;
                        break outer;
                    }
                }
            }
        }
    }
    return map;
}
