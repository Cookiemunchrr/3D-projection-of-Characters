// Checks an untrusted .vmd before anything is built from it. A motion file
// decides how much work loading it causes: three's parser loops over the
// counts in its header, and measuring a motion samples it over its whole
// length, which the last keyframe number sets. A tiny file that claims a
// keyframe at frame 900000 (8 hours) would otherwise make the page sample for
// minutes, and spread every sample into Math.min(...) until it throws. So the
// file's size, its counts, its length and every number in it are checked
// against limits first, in one pass that touches each byte once.
//
// Layout (little-endian), as three's MMDParser reads it: a 30-byte magic, a
// 20-byte model name, then sections of [uint32 count][count × record]: bone
// keys (111 bytes), morph keys (23 bytes), camera keys (61 bytes). Later
// sections (lights, shadows, IK switches) are not read by three.

const MAGIC = 'Vocaloid Motion Data 0002';
const MAGIC_BYTES = 30;
const HEADER_BYTES = 50; // magic + model name
const NAME_BYTES = 15;
const BONE_KEY_BYTES = 111; // name, frame, position xyz, rotation xyzw, 64 interpolation bytes
const MORPH_KEY_BYTES = 23; // name, frame, weight
const CAMERA_KEY_BYTES = 61; // frame, distance, position xyz, rotation xyz, 24 interpolation, fov, perspective
const FRAMES_PER_SECOND = 30;
const MAX_POSITION = 1e5; // model units; real motions stay within a few hundred
const MAX_MORPH_WEIGHT = 1e3; // weights are 0..1; a little overshoot is used for effect
const MAX_ROTATION_COMPONENT = 10; // quaternion components are within ±1 once normalized

/** Limits on a motion file, generous enough for the largest real dances (40 MB baked full-body files). */
export const VMD_LIMITS = Object.freeze({
    maxBytes: 96 * 1024 * 1024,
    maxSeconds: 20 * 60, // the longest motion played; real dances run 3–6 minutes
});

/**
 * An error for a motion file that is broken or over the limits.
 */
export class VmdError extends Error {
    /**
     * Creates the error.
     *
     * @param {string} message What is wrong with the file.
     */
    constructor(message) {
        super(`not a usable motion file: ${message}`);
        this.name = 'VmdError';
    }
}

/**
 * Checks `buffer` as a .vmd and returns its size in keys and seconds.
 *
 * @param {ArrayBuffer} buffer The file.
 * @param {{maxBytes: number, maxSeconds: number}} [limits] Limits (VMD_LIMITS by default).
 * @return {{boneKeys: number, morphKeys: number, cameraKeys: number, lastFrame: number, seconds: number}}
 *         What the file holds.
 * @throws {VmdError} When the file is not a .vmd, is truncated, or is over a limit.
 */
export function checkVmd(buffer, limits = VMD_LIMITS) {
    if (!(buffer instanceof ArrayBuffer)) {
        throw new VmdError('no data');
    }
    if (buffer.byteLength > limits.maxBytes) {
        throw new VmdError(`${buffer.byteLength} bytes is over the ${limits.maxBytes}-byte limit`);
    }
    const view = new DataView(buffer);
    if (buffer.byteLength < HEADER_BYTES || readMagic(view) !== MAGIC) {
        throw new VmdError('it does not start with the VMD header');
    }
    const maxFrame = limits.maxSeconds * FRAMES_PER_SECOND;
    const cursor = { offset: HEADER_BYTES, lastFrame: 0 };
    const readSection = (recordBytes, frameOffset, checkRecord) => {
        if (cursor.offset + 4 > view.byteLength) {
            throw new VmdError('it ends before a section count');
        }
        const count = view.getUint32(cursor.offset, true);
        cursor.offset += 4;
        // the count must fit in the bytes that are left: a huge count in a small file is refused here
        if (count > (view.byteLength - cursor.offset) / recordBytes) {
            throw new VmdError(`it claims ${count} keys but is too short for them`);
        }
        for (let i = 0; i < count; i += 1) {
            const record = cursor.offset;
            const frame = view.getUint32(record + frameOffset, true);
            if (frame > maxFrame) {
                throw new VmdError(`a key at frame ${frame} is past the ${limits.maxSeconds}-second limit`);
            }
            cursor.lastFrame = Math.max(cursor.lastFrame, frame);
            checkRecord(record);
            cursor.offset += recordBytes;
        }
        return count;
    };
    const boneKeys = readSection(BONE_KEY_BYTES, NAME_BYTES, (record) => {
        checkFloats(view, record + NAME_BYTES + 4, 3, MAX_POSITION, 'a bone position');
        checkFloats(view, record + NAME_BYTES + 16, 4, MAX_ROTATION_COMPONENT, 'a bone rotation');
    });
    const morphKeys = readSection(MORPH_KEY_BYTES, NAME_BYTES, (record) => {
        checkFloats(view, record + NAME_BYTES + 4, 1, MAX_MORPH_WEIGHT, 'a morph weight');
    });
    const cameraKeys = readSection(CAMERA_KEY_BYTES, 0, (record) => {
        checkFloats(view, record + 4, 7, MAX_POSITION, 'a camera value');
    });
    return {
        boneKeys,
        morphKeys,
        cameraKeys,
        lastFrame: cursor.lastFrame,
        seconds: cursor.lastFrame / FRAMES_PER_SECOND,
    };
}

function readMagic(view) {
    let text = '';
    for (let i = 0; i < MAGIC_BYTES; i += 1) {
        const code = view.getUint8(i);
        if (code === 0) {
            break;
        }
        text += String.fromCharCode(code);
    }
    return text;
}

function checkFloats(view, offset, count, maxMagnitude, label) {
    for (let i = 0; i < count; i += 1) {
        const value = view.getFloat32(offset + i * 4, true);
        if (!Number.isFinite(value) || Math.abs(value) > maxMagnitude) {
            throw new VmdError(`${label} is not a usable number (${value})`);
        }
    }
}

/**
 * Reads `url` into an ArrayBuffer, stopping as soon as it grows past `maxBytes`.
 *
 * @param {string} url Motion URL (pet://, http:, data:).
 * @param {number} maxBytes Largest file read.
 * @param {AbortSignal} [signal] Stops the read.
 * @return {Promise<ArrayBuffer>} The bytes.
 * @throws {VmdError} When the file is larger than `maxBytes`.
 */
export async function readBoundedFile(url, maxBytes, signal = undefined) {
    const response = await fetch(url, { signal });
    if (!response.ok) {
        throw new Error(`could not read the motion file (${response.status})`);
    }
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
        await response.body?.cancel();
        throw new VmdError(`${declared} bytes is over the ${maxBytes}-byte limit`);
    }
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) {
            break;
        }
        total += value.byteLength;
        if (total > maxBytes) {
            await reader.cancel();
            throw new VmdError(`it is over the ${maxBytes}-byte limit`);
        }
        chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return bytes.buffer;
}
