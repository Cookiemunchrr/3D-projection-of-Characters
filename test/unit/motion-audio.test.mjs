// Dance music and the pet's visibility (review-fix round 2, P2.7). Hiding the
// pet stops the page's frame loop, so the soundtrack must be stopped when the
// pet is hidden, not on the next frame. Drives the real MotionDirector with a
// fake brain, avatar and Audio element that record what they are told.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { MotionDirector } from '../../src/renderer/app/motion-director.js';

/** A stand-in for HTMLAudioElement: records play / pause and the time it was started at. */
class FakeAudio {
    static instances = [];

    constructor(src) {
        this.src = src;
        this.paused = true;
        this.currentTime = 0;
        this.duration = 200;
        this.startedAt = [];
        FakeAudio.instances.push(this);
    }

    play() {
        this.paused = false;
        this.startedAt.push(this.currentTime);
        return Promise.resolve();
    }

    pause() {
        this.paused = true;
    }

    removeAttribute(name) {
        if (name === 'src') {
            this.src = '';
        }
    }

    load() {}
}

const DANCE = { url: 'pet://model/_/dance.vmd', name: 'dance', audio: 'pet://model/_/dance.wav' };
const OTHER = { url: 'pet://model/_/other.vmd', name: 'other', audio: 'pet://model/_/other.wav' };

function createDirector() {
    const brain = {
        state: 'idle',
        stateTime: 0,
        danceDuration: 0,
        clipDuration: 0,
        enter(state) {
            this.state = state;
            this.stateTime = 0;
        },
        act(move) {
            this.enter(move);
        },
        say() {},
    };
    const loaded = new Set();
    const avatar = {
        loadMotion: async (url, slot = 'dance') => {
            loaded.add(slot);
            return { duration: 120, reach: 0, ik: false, baked: false, bones: 10 };
        },
        hasMotion: (slot) => loaded.has(slot),
        clearMotion: (slot) => loaded.delete(slot),
        setMotionTime() {},
    };
    const settings = { motionSound: true };
    const toast = { show() {}, hide() {} };
    const director = new MotionDirector({ brain, toast, getAvatar: () => avatar, getSettings: () => settings,
        onExtentChanged() {} });
    const frames = (count, dt = 0.5) => {
        for (let i = 0; i < count; i += 1) {
            brain.stateTime += dt;
            director.update();
        }
    };
    return { director, brain, settings, frames };
}

async function startDancing(parts, spec = DANCE) {
    await parts.director.setDance(spec, true);
    parts.director.update();
    return FakeAudio.instances.at(-1);
}

beforeEach(() => {
    FakeAudio.instances = [];
    globalThis.Audio = FakeAudio;
});

afterEach(() => {
    delete globalThis.Audio;
});

describe('MotionDirector soundtrack', () => {
    it('suspend_duringPlayback_pausesAtOnce_andResumePicksUpAtTheDanceTime', async () => {
        const parts = createDirector();
        const music = await startDancing(parts);
        assert.equal(music.paused, false, 'the dance starts with its music');
        parts.frames(4);
        parts.director.suspend();
        assert.equal(music.paused, true, 'hiding stops the music without waiting for a frame');
        parts.director.resume();
        assert.equal(music.paused, false);
        assert.equal(music.startedAt.at(-1), parts.brain.stateTime, 'it picks up where the dance is');
    });

    it('suspended_framesDoNotRestartTheMusic', async () => {
        const parts = createDirector();
        const music = await startDancing(parts);
        parts.director.suspend();
        parts.frames(3);
        assert.equal(music.paused, true);
        assert.equal(music.startedAt.length, 1);
    });

    it('trackReplacedWhileHidden_newTrackWaitsAndOldOneIsReleased', async () => {
        const parts = createDirector();
        const first = await startDancing(parts);
        parts.director.suspend();
        await parts.director.setDance(OTHER, true);
        parts.frames(2);
        const second = FakeAudio.instances.at(-1);
        assert.notEqual(second, first);
        assert.equal(first.paused, true);
        assert.equal(first.src, '', 'the old track is let go');
        assert.equal(second.paused, true, 'nothing plays while hidden');
        parts.director.resume();
        parts.frames(1);
        assert.equal(second.paused, false);
        assert.equal(first.paused, true);
    });

    it('soundSwitchedOffAndOn_followsTheSetting', async () => {
        const parts = createDirector();
        const music = await startDancing(parts);
        parts.settings.motionSound = false;
        parts.frames(1);
        assert.equal(music.paused, true);
        parts.frames(2);
        parts.settings.motionSound = true;
        parts.frames(1);
        assert.equal(music.paused, false, 'switching sound back on mid-dance brings the music back');
        assert.equal(music.startedAt.at(-1), parts.brain.stateTime);
    });

    it('modelReplaced_stopsAndReleasesTheMusic', async () => {
        const parts = createDirector();
        const music = await startDancing(parts);
        parts.director.resetForNewAvatar();
        assert.equal(music.paused, true);
        assert.equal(music.src, '');
    });

    it('danceForgottenOrDisposed_stopsTheMusic', async () => {
        const parts = createDirector();
        const music = await startDancing(parts);
        await parts.director.setDance(null, false);
        assert.equal(music.paused, true);
        const again = await startDancing(parts);
        parts.director.dispose();
        assert.equal(again.paused, true);
    });

    it('danceEnds_musicStops', async () => {
        const parts = createDirector();
        const music = await startDancing(parts);
        parts.brain.enter('idle');
        parts.director.update();
        assert.equal(music.paused, true);
    });
});
