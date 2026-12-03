// Synthetic MMD test assets built in memory: a tiny skinned humanoid shaped
// like what MMDLoader returns, and .vmd files written byte by byte. No user
// models or motions are read; every bone name is plain ASCII so the Shift-JIS
// name fields need no encoder.
import * as THREE from 'three';

const VMD_MAGIC = 'Vocaloid Motion Data 0002';
const VMD_MAGIC_BYTES = 30;
const VMD_MODEL_NAME_BYTES = 20;
const VMD_BONE_NAME_BYTES = 15;
const VMD_BONE_FRAME_BYTES = 111;
const VMD_INTERPOLATION_BYTES = 64;
const VMD_LINEAR_CURVE = 20; // control point of a straight-line Bezier
const VMD_TRAILING_SECTIONS = 4; // morphs, cameras, lights, shadows: all empty

// name, parent index, rest offset from the parent
const BONES = [
    ['center', -1, [0, 8, 0]],
    ['upperbody', 0, [0, 1, 0]],
    ['neck', 1, [0, 4, 0]],
    ['head', 2, [0, 1, 0]],
    ['leftarm', 1, [1.5, 3.5, 0]],
    ['leftelbow', 4, [2, 0, 0]],
    ['rightarm', 1, [-1.5, 3.5, 0]],
    ['rightelbow', 6, [-2, 0, 0]],
    ['leftleg', 0, [0.8, -0.5, 0]],
    ['leftknee', 8, [0, -3.5, 0]],
    ['rightleg', 0, [-0.8, -0.5, 0]],
    ['rightknee', 10, [0, -3.5, 0]],
];

/**
 * Builds a small skinned humanoid with MMD-style bone names, standing on y = 0.
 *
 * @return {THREE.SkinnedMesh} The mesh, ready for `new MMDAvatar(mesh, false)`.
 */
export function createSyntheticMMDMesh() {
    const bones = BONES.map(([name, , offset]) => {
        const bone = new THREE.Bone();
        bone.name = name;
        bone.position.fromArray(offset);
        return bone;
    });
    BONES.forEach(([, parent], index) => {
        if (parent >= 0) {
            bones[parent].add(bones[index]);
        }
    });
    const geometry = new THREE.BoxGeometry(2, 14, 1);
    geometry.translate(0, 7, 0);
    const vertexCount = geometry.attributes.position.count;
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(vertexCount * 4).fill(0), 4));
    geometry.setAttribute('skinWeight',
            new THREE.Float32BufferAttribute(Array.from({ length: vertexCount * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
    geometry.userData.MMD = { bones: [], iks: [], grants: [], rigidBodies: [], constraints: [] };
    const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
    mesh.name = 'synthetic';
    mesh.add(bones[0]);
    mesh.bind(new THREE.Skeleton(bones));
    return mesh;
}

/**
 * Writes a .vmd that turns `boneName` by `angle` (radians, about z) over `frames` frames.
 *
 * @param {{boneName?: string, angle?: number, frames?: number}} [options] What the motion does.
 * @return {Uint8Array} The file's bytes.
 */
export function createSyntheticVmd({ boneName = 'leftarm', angle = 0.5, frames = 30 } = {}) {
    const keys = [[0, 0], [frames, angle]];
    const size = VMD_MAGIC_BYTES + VMD_MODEL_NAME_BYTES + 4 + keys.length * VMD_BONE_FRAME_BYTES
            + VMD_TRAILING_SECTIONS * 4;
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    let offset = 0;
    const writeChars = (text, length) => {
        for (let i = 0; i < text.length; i += 1) {
            bytes[offset + i] = text.charCodeAt(i);
        }
        offset += length;
    };
    const writeFloat = (value) => {
        view.setFloat32(offset, value, true);
        offset += 4;
    };
    const writeUint = (value) => {
        view.setUint32(offset, value, true);
        offset += 4;
    };
    writeChars(VMD_MAGIC, VMD_MAGIC_BYTES);
    writeChars('synthetic', VMD_MODEL_NAME_BYTES);
    writeUint(keys.length);
    for (const [frame, turn] of keys) {
        writeChars(boneName, VMD_BONE_NAME_BYTES);
        writeUint(frame);
        [0, 0, 0].forEach(writeFloat);
        [0, 0, Math.sin(turn / 2), Math.cos(turn / 2)].forEach(writeFloat);
        bytes.fill(VMD_LINEAR_CURVE, offset, offset + VMD_INTERPOLATION_BYTES);
        offset += VMD_INTERPOLATION_BYTES;
    }
    for (let section = 0; section < VMD_TRAILING_SECTIONS; section += 1) {
        writeUint(0);
    }
    return bytes;
}
