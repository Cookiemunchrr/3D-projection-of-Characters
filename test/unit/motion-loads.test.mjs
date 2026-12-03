// Overlapping .vmd loads (review-fix P2.5): an older, slower load must never
// replace a newer one, at the avatar (where the slot is filled) and through
// the MotionDirector. Uses a synthetic MMD mesh and synthetic .vmd files
// served from a local HTTP server with a chosen delay per file.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createSyntheticMMDMesh, createSyntheticVmd } from '../support/synthetic-mmd.mjs';

// three's FileLoader reports progress with the DOM's ProgressEvent, which Node lacks.
globalThis.ProgressEvent ??= class extends Event {
    constructor(type, init = {}) {
        super(type);
        Object.assign(this, init);
    }
};
const { MMDAvatar } = await import('../../src/renderer/avatars/mmd/mmd-avatar.js');
const { MotionDirector } = await import('../../src/renderer/app/motion-director.js');

const FPS = 30; // .vmd frames per second
const SLOW_MS = 300;
const FAST_MS = 10;
// path → [seconds long, response delay]
const MOTIONS = {
    '/old-slow.vmd': [1, SLOW_MS],
    '/new-fast.vmd': [3, FAST_MS],
    '/clip-slow.vmd': [2, SLOW_MS],
};

let server;
let baseUrl;

before(async () => {
    server = http.createServer((request, response) => {
        const entry = MOTIONS[request.url];
        if (!entry) {
            response.writeHead(404);
            response.end();
            return;
        }
        const [seconds, delay] = entry;
        setTimeout(() => {
            response.writeHead(200, { 'content-type': 'application/octet-stream' });
            response.end(Buffer.from(createSyntheticVmd({ frames: seconds * FPS })));
        }, delay);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

const quietly = (promise) => promise.then((value) => ({ value }), (error) => ({ error }));

describe('MMDAvatar.loadMotion', () => {
    it('loadMotion_olderLoadFinishesLast_newerMotionStays', async () => {
        const avatar = new MMDAvatar(createSyntheticMMDMesh(), false);
        const older = quietly(avatar.loadMotion(`${baseUrl}/old-slow.vmd`));
        const newer = await avatar.loadMotion(`${baseUrl}/new-fast.vmd`);
        const olderResult = await older;
        assert.equal(newer.duration, 3);
        assert.equal(avatar.motions.dance.duration, 3, 'the slot must keep the newer motion');
        assert.ok(olderResult.error && olderResult.error.isSuperseded, 'the older load reports it was superseded');
        avatar.dispose();
    });

    it('clearMotion_whileLoading_slotStaysEmpty', async () => {
        const avatar = new MMDAvatar(createSyntheticMMDMesh(), false);
        const loading = quietly(avatar.loadMotion(`${baseUrl}/old-slow.vmd`));
        avatar.clearMotion('dance');
        const result = await loading;
        assert.ok(result.error && result.error.isSuperseded);
        assert.equal(avatar.hasMotion('dance'), false);
        avatar.dispose();
    });

    it('loadMotion_otherSlot_doesNotCancel', async () => {
        const avatar = new MMDAvatar(createSyntheticMMDMesh(), false);
        const clip = avatar.loadMotion(`${baseUrl}/clip-slow.vmd`, 'clip');
        await avatar.loadMotion(`${baseUrl}/new-fast.vmd`, 'dance');
        assert.equal((await clip).duration, 2);
        assert.equal(avatar.motions.clip.duration, 2);
        assert.equal(avatar.motions.dance.duration, 3);
        avatar.dispose();
    });
});

describe('MotionDirector.setDance', () => {
    const createDirector = (avatar) => {
        const brain = { state: 'idle', danceDuration: 0, clipDuration: 0 };
        const toast = { show: () => {}, hide: () => {} };
        const director = new MotionDirector({
            brain,
            toast,
            getAvatar: () => avatar,
            getSettings: () => ({}),
            onExtentChanged: () => {},
        });
        return { director, brain };
    };

    it('setDance_overlappingLoads_infoMatchesWhatTheAvatarPlays', async () => {
        const avatar = new MMDAvatar(createSyntheticMMDMesh(), false);
        const { director, brain } = createDirector(avatar);
        const older = director.setDance({ url: `${baseUrl}/old-slow.vmd`, name: 'old' }, false);
        await director.setDance({ url: `${baseUrl}/new-fast.vmd`, name: 'new' }, false);
        await older;
        assert.equal(director.danceInfo.duration, 3);
        assert.equal(brain.danceDuration, 3);
        assert.equal(avatar.motions.dance.duration, 3, 'the avatar must play what the director reports');
        avatar.dispose();
    });

    it('setDance_nullWhileLoading_noDanceLeft', async () => {
        const avatar = new MMDAvatar(createSyntheticMMDMesh(), false);
        const { director, brain } = createDirector(avatar);
        await director.setDance({ url: `${baseUrl}/new-fast.vmd`, name: 'first' }, false);
        const loading = director.setDance({ url: `${baseUrl}/old-slow.vmd`, name: 'second' }, false);
        await director.setDance(null, false);
        await loading;
        assert.equal(director.danceInfo, null);
        assert.equal(brain.danceDuration, 0);
        assert.equal(avatar.hasMotion('dance'), false, 'forgetting the dance empties the slot');
        avatar.dispose();
    });
});
