// Untrusted .vmd files (review-fix round 2, P2.4): a tiny file must not be
// able to make loading expensive. Hostile files built byte by byte from the
// synthetic motion: a key at frame 900000 (the reported 292-byte case), a
// huge key count, non-finite numbers, a truncated file, a wrong header, an
// oversized download without a length; plus the measuring budget for the
// longest allowed motion and a superseded load that stops before parsing.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it, mock } from 'node:test';
import { MMDParser } from 'three/examples/jsm/libs/mmdparser.module.js';
import { createSyntheticMMDMesh, createSyntheticVmd } from '../support/synthetic-mmd.mjs';

const { MMDAvatar } = await import('../../src/renderer/avatars/mmd/mmd-avatar.js');
const { loadMMDMotion } = await import('../../src/renderer/avatars/mmd/mmd-motion.js');
const { VMD_LIMITS, VmdError, checkVmd } = await import('../../src/renderer/avatars/mmd/vmd-check.js');

const FPS = 30;
const HEADER_BYTES = 50;
const FIRST_KEY = HEADER_BYTES + 4; // after the bone-key count
const FRAME_OFFSET = 15; // in a bone key, after its name
const POSITION_OFFSET = 19;
const BONE_KEY_BYTES = 111;
const FAST_ENOUGH_MS = 1000;

const toBuffer = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const dataUrl = (bytes) => `data:application/octet-stream;base64,${Buffer.from(bytes).toString('base64')}`;

/**
 * Returns a synthetic two-key motion changed by `edit(view)`.
 *
 * @param {(view: DataView, bytes: Uint8Array) => void} edit Changes to make.
 * @return {Uint8Array} The file.
 */
function hostileVmd(edit) {
    const bytes = createSyntheticVmd({ frames: 30 });
    edit(new DataView(bytes.buffer), bytes);
    return bytes;
}

const LAST_KEY = FIRST_KEY + BONE_KEY_BYTES;
const HOSTILE = {
    'a key at frame 900000 (292 bytes)': hostileVmd((view) => view.setUint32(LAST_KEY + FRAME_OFFSET, 900000, true)),
    'a huge key count': hostileVmd((view) => view.setUint32(HEADER_BYTES, 0xffffffff, true)),
    'a NaN position': hostileVmd((view) => view.setFloat32(FIRST_KEY + POSITION_OFFSET, NaN, true)),
    'an infinite rotation': hostileVmd((view) => view.setFloat32(FIRST_KEY + POSITION_OFFSET + 12, Infinity, true)),
    'a truncated file': createSyntheticVmd({ frames: 30 }).slice(0, FIRST_KEY + 40),
    'a wrong header': hostileVmd((view, bytes) => bytes.set([0x50, 0x4b], 0)),
    'an empty file': new Uint8Array(0),
};

let server;
let baseUrl;
const served = { bytes: 0 };

before(async () => {
    // a download without a length that never stops growing
    server = http.createServer((request, response) => {
        response.writeHead(200, { 'content-type': 'application/octet-stream' });
        const chunk = Buffer.alloc(64 * 1024);
        const timer = setInterval(() => {
            served.bytes += chunk.length;
            if (!response.write(chunk) || served.bytes > 64 * 1024 * 1024) {
                clearInterval(timer);
                response.end();
            }
        }, 1);
        response.on('close', () => clearInterval(timer));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

describe('checkVmd', () => {
    for (const [label, bytes] of Object.entries(HOSTILE)) {
        it(`checkVmd_${label.replaceAll(' ', '_')}_isRefused`, () => {
            const started = performance.now();
            assert.throws(() => checkVmd(toBuffer(bytes)), VmdError);
            assert.ok(performance.now() - started < FAST_ENOUGH_MS);
        });
    }

    it('checkVmd_realisticMotion_isAccepted', () => {
        const info = checkVmd(toBuffer(createSyntheticVmd({ frames: 4 * 60 * FPS })));
        assert.equal(info.boneKeys, 2);
        assert.equal(info.seconds, 240);
    });

    it('checkVmd_overByteLimit_isRefused', () => {
        const bytes = createSyntheticVmd({ frames: 30 });
        assert.throws(() => checkVmd(toBuffer(bytes), { ...VMD_LIMITS, maxBytes: bytes.length - 1 }), VmdError);
    });
});

describe('loading a hostile motion', () => {
    for (const [label, bytes] of Object.entries(HOSTILE)) {
        it(`loadMotion_${label.replaceAll(' ', '_')}_failsFastAndLeavesTheSlotEmpty`, async () => {
            const avatar = new MMDAvatar(createSyntheticMMDMesh(), false);
            const started = performance.now();
            await assert.rejects(avatar.loadMotion(dataUrl(bytes)), VmdError);
            assert.ok(performance.now() - started < FAST_ENOUGH_MS, 'refused before any sampling');
            assert.equal(avatar.hasMotion('dance'), false);
        });
    }

    it('loadMotion_endlessDownload_stopsAtTheLimit', async () => {
        served.bytes = 0;
        const limits = { ...VMD_LIMITS, maxBytes: 256 * 1024 };
        const rig = { restPose: new Float32Array(0), applyGrants: () => {}, legs: null };
        await assert.rejects(loadMMDMotion(`${baseUrl}/endless.vmd`, createSyntheticMMDMesh(), rig, { limits }),
                VmdError);
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.ok(served.bytes < 8 * 1024 * 1024, `reading stopped early (${served.bytes} bytes served)`);
    });

    it('loadMotion_longestAllowedMotion_measuringStaysWithinBudget', async () => {
        const mesh = createSyntheticMMDMesh();
        const avatar = new MMDAvatar(mesh, false);
        const bone = mesh.skeleton.bones[0];
        const fromArray = mock.method(bone.position, 'fromArray');
        const info = await avatar.loadMotion(dataUrl(createSyntheticVmd({ frames: VMD_LIMITS.maxSeconds * FPS })));
        assert.equal(info.duration, VMD_LIMITS.maxSeconds);
        // the measuring pass resets every bone once per sample: 0.1 s steps would be 12000
        assert.ok(fromArray.mock.callCount() <= 3001 + 10, `${fromArray.mock.callCount()} samples`);
    });

    it('loadMotion_supersededBeforeParsing_neverParses', async () => {
        const parse = mock.method(MMDParser.Parser.prototype, 'parseVmd');
        try {
            const rig = { restPose: new Float32Array(0), applyGrants: () => {}, legs: null };
            const loading = loadMMDMotion(dataUrl(createSyntheticVmd({ frames: 30 })), createSyntheticMMDMesh(), rig,
                    { isWanted: () => false });
            await assert.rejects(loading, (error) => error.isSuperseded === true);
            assert.equal(parse.mock.callCount(), 0);
        } finally {
            parse.mock.restore();
        }
    });
});
