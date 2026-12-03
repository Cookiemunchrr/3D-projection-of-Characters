// .vmd motion playback at the app level: which dance is loaded for the current
// model, the idle clip lined up next, the soundtrack, and telling the avatar
// which motion to pose each frame. The avatar does the posing itself (see
// avatars/mmd/mmd-motion.js); the brain decides when a dance or a clip starts.
import { pickLine } from '../speech/lines.js';

const SOUNDTRACK_VOLUME = 0.7;
const SOUNDTRACK_DRIFT_SECONDS = 0.15;

/**
 * Returns a readable message for an error-like value.
 *
 * @param {unknown} error What was thrown.
 * @return {string} Its message.
 */
function describeError(error) {
    return error && error.message ? error.message : String(error);
}

/**
 * Loads motions for the current avatar and keeps playback, music and window
 * size in step with the brain's dance / clip states.
 */
export class MotionDirector {
    /**
     * Creates a director.
     *
     * @param {{brain: Brain, toast: Toast, getAvatar: () => Avatar | null, getSettings: () => object,
     *         onExtentChanged: () => void}} parts Collaborators: the brain, notices, the current avatar and settings,
     *         and a callback for when the space she needs sideways changes.
     */
    constructor({ brain, toast, getAvatar, getSettings, onExtentChanged }) {
        this.#brain = brain;
        this.#toast = toast;
        this.#getAvatar = getAvatar;
        this.#getSettings = getSettings;
        this.#onExtentChanged = onExtentChanged;
    }

    #brain;
    #toast;
    #getAvatar;
    #getSettings;
    #onExtentChanged;
    #danceSpec = null; // what to load for each new model
    #danceInfo = null;
    #danceToken = 0;
    #soundtrack = null;
    #isSoundtrackOn = false; // whether this director last told the soundtrack to play
    #isSuspended = false; // the window is hidden: no music, whatever the dance is doing
    #isPlaying = false;
    #playingSlot = null; // 'dance' | 'clip' | null
    #isDanceWithSound = false;
    #idleSpecs = []; // idle clips from the motion library
    #clipInfo = null;
    #clipToken = 0;

    /** What the loaded dance needs ({duration, reach, ik, baked, bones}), or null. */
    get danceInfo() {
        return this.#danceInfo;
    }

    /** What the idle clip lined up next needs, or null. */
    get clipInfo() {
        return this.#clipInfo;
    }

    /** Whether the director is suspended (the pet is hidden): the soundtrack stays silent until resumed. */
    get isSuspended() {
        return this.#isSuspended;
    }

    /** Whether a dance or an idle clip is playing now. */
    get isPlaying() {
        return this.#isPlaying;
    }

    /** Sideways travel of whatever is playing, in body heights (0 when standing still). */
    get reach() {
        const info = this.#playingSlot === 'clip' ? this.#clipInfo : this.#danceInfo;
        return this.#isPlaying && info ? info.reach : 0;
    }

    /**
     * Sets the motions used from startup on.
     *
     * @param {object | null} danceSpec The dance to load for each model.
     * @param {object[]} idleSpecs The idle clip library.
     */
    configure(danceSpec, idleSpecs) {
        this.#danceSpec = danceSpec || null;
        this.#idleSpecs = Array.isArray(idleSpecs) ? idleSpecs : [];
    }

    /**
     * Silences the soundtrack while the pet is hidden. The page stops drawing
     * frames then, so the music cannot wait for the next update() to stop.
     */
    suspend() {
        this.#isSuspended = true;
        this.#syncSoundtrack();
    }

    /** Lets the soundtrack play again once the pet is shown; it picks up where the dance is. */
    resume() {
        this.#isSuspended = false;
        this.#syncSoundtrack();
    }

    /** Stops the soundtrack for good and lets go of it (the app is closing). */
    dispose() {
        this.#releaseSoundtrack();
    }

    /** Forgets motions loaded for the previous model; call when the avatar changes. */
    resetForNewAvatar() {
        this.#releaseSoundtrack(); // the old model's dance music must not play over the next one
        this.#danceInfo = null;
        this.#clipInfo = null;
        this.#brain.danceDuration = 0;
        this.#brain.clipDuration = 0;
    }

    /** Loads the current dance and an idle clip for a freshly loaded avatar. */
    loadForAvatar() {
        if (this.#danceSpec) {
            this.setDance(this.#danceSpec, false);
        }
        this.queueIdleClip();
    }

    /**
     * Asks for a dance with music from the menu ("Dance now").
     */
    requestDanceWithSound() {
        const avatar = this.#getAvatar();
        if (!this.#danceInfo) {
            const hint = avatar && avatar.loadMotion
                ? 'No motion yet — pick a .vmd under Dance in the menu, or drop one on her.'
                : 'Dancing needs an MMD (.pmx / .pmd) model and a .vmd motion.';
            this.#toast.show(hint, false, 6000);
        }
        this.#isDanceWithSound = true;
    }

    /**
     * Loads `spec` as the dance for the current model, and plays it at once if `shouldPlay`.
     *
     * @param {{url: string, name?: string, audio?: string | null} | null} spec The motion; null forgets it.
     * @param {boolean} shouldPlay Start dancing as soon as it is loaded.
     * @return {Promise<void>} Settles once loaded (or failed).
     */
    async setDance(spec, shouldPlay) {
        const token = ++this.#danceToken;
        this.#danceSpec = spec;
        this.#releaseSoundtrack();
        const avatar = this.#getAvatar();
        if (!spec) {
            this.#danceInfo = null;
            this.#brain.danceDuration = 0;
            if (avatar && avatar.clearMotion) {
                avatar.clearMotion('dance'); // also cancels a dance still loading
            }
            return;
        }
        if (!avatar || !avatar.loadMotion) {
            if (shouldPlay) {
                this.#toast.show('Motions (.vmd) are made for MMD skeletons — load a .pmx / .pmd model to dance.',
                        true, 7000);
            }
            return;
        }
        if (shouldPlay) {
            this.#toast.show(`Loading ${spec.name || 'motion'}…`, false, 60000);
        }
        try {
            const info = await avatar.loadMotion(spec.url);
            if (token !== this.#danceToken || avatar !== this.#getAvatar()) {
                return;
            }
            this.#danceInfo = info;
            this.#brain.danceDuration = info.duration;
            if (spec.audio) {
                this.#soundtrack = new Audio(spec.audio);
                this.#soundtrack.preload = 'auto';
                this.#soundtrack.volume = SOUNDTRACK_VOLUME;
                this.#isSoundtrackOn = false;
            }
            if (shouldPlay) {
                this.#startDance();
            }
        } catch (error) {
            if (token !== this.#danceToken || avatar !== this.#getAvatar() || error.isSuperseded) {
                return; // superseded: nothing to report
            }
            console.error('[pet] motion failed to load', error);
            this.#danceInfo = null;
            this.#brain.danceDuration = 0;
            if (shouldPlay) {
                this.#toast.show(`Could not use ${spec.name || 'the motion'}: ${describeError(error)}`, true, 8000);
            }
        }
    }

    #startDance() {
        const brain = this.#brain;
        this.#toast.hide();
        this.#isDanceWithSound = true;
        if (brain.state === 'dance') {
            brain.enter('idle', { fade: 0 });
        }
        this.#isPlaying = false; // so the new soundtrack starts with the new dance
        brain.act('dance');
        if (brain.state !== 'dance') {
            this.#toast.show('She is busy — try again once she is back on her feet.', false, 4000);
        } else if (Math.random() < 0.5) {
            brain.say(pickLine('dance'));
        }
    }

    /**
     * Replaces the idle clip library and lines up a clip from it.
     *
     * @param {object[]} specs Idle clip motions.
     * @return {Promise<void>} Settles once a clip is loaded (or failed).
     */
    setIdleClips(specs) {
        this.#idleSpecs = Array.isArray(specs) ? specs : [];
        return this.queueIdleClip();
    }

    /**
     * Loads a random idle clip for the current model, ready for the brain to use.
     *
     * @return {Promise<void>} Settles once loaded (or failed).
     */
    async queueIdleClip() {
        const token = ++this.#clipToken;
        this.#clipInfo = null;
        this.#brain.clipDuration = 0;
        const avatar = this.#getAvatar();
        if (!this.#idleSpecs.length || !avatar || !avatar.loadMotion) {
            return;
        }
        const spec = this.#idleSpecs[Math.floor(Math.random() * this.#idleSpecs.length)];
        try {
            const info = await avatar.loadMotion(spec.url, 'clip');
            if (token !== this.#clipToken || avatar !== this.#getAvatar()) {
                return;
            }
            this.#clipInfo = info;
            this.#brain.clipDuration = info.duration;
        } catch (error) {
            if (token === this.#clipToken && avatar === this.#getAvatar() && !error.isSuperseded) {
                console.warn(`[pet] idle clip ${spec.name} skipped:`, describeError(error));
            }
        }
    }

    /**
     * Runs once per frame: starts / stops the soundtrack, reports size changes
     * and tells the avatar which motion time to pose.
     */
    update() {
        const brain = this.#brain;
        const avatar = this.#getAvatar();
        const slot = brain.state === 'dance' || brain.state === 'clip' ? brain.state : null;
        const hasMotion = Boolean(slot && avatar.hasMotion && avatar.hasMotion(slot));
        if (slot && !hasMotion) {
            brain.enter('idle'); // nothing to play
        }
        const hasFinishedClip = this.#playingSlot === 'clip' && (!hasMotion || slot !== 'clip');
        if (hasMotion !== this.#isPlaying || (hasMotion && slot !== this.#playingSlot)) {
            this.#isPlaying = hasMotion;
            this.#playingSlot = hasMotion ? slot : null;
            this.#onExtentChanged();
            if (!this.#isPlaying || this.#playingSlot !== 'dance') {
                this.#isDanceWithSound = false;
            }
            if (hasFinishedClip && this.#idleSpecs.length > 1) {
                this.queueIdleClip();
            }
        }
        this.#syncSoundtrack();
        if (avatar.setMotionTime) {
            avatar.setMotionTime(this.#isPlaying ? brain.stateTime : -1, this.#playingSlot || 'dance');
        }
    }

    // One rule decides the music every frame (and on suspend / resume): it plays
    // while a dance asked for with sound is playing, sound is on and the pet is
    // shown. It starts and stops only when that answer changes, at the dance's
    // own time, and the animation clock stays the master if the two drift.
    #syncSoundtrack() {
        const soundtrack = this.#soundtrack;
        if (!soundtrack) {
            return;
        }
        const shouldPlay = !this.#isSuspended && this.#isPlaying && this.#playingSlot === 'dance'
                && this.#isDanceWithSound && this.#getSettings().motionSound !== false;
        const time = this.#brain.stateTime;
        const isWithinTrack = !(time >= soundtrack.duration); // duration is NaN until the file is read
        if (shouldPlay !== this.#isSoundtrackOn) {
            this.#isSoundtrackOn = shouldPlay;
            if (shouldPlay && isWithinTrack) {
                soundtrack.currentTime = time;
                soundtrack.play().catch(() => {});
            } else {
                soundtrack.pause();
            }
            return;
        }
        if (shouldPlay && !soundtrack.paused && isWithinTrack
            && Math.abs(soundtrack.currentTime - time) > SOUNDTRACK_DRIFT_SECONDS) {
            soundtrack.currentTime = time;
        }
    }

    #releaseSoundtrack() {
        if (this.#soundtrack) {
            this.#soundtrack.pause();
            this.#soundtrack.removeAttribute('src'); // let the media element drop the file
            this.#soundtrack.load();
            this.#soundtrack = null;
        }
        this.#isSoundtrackOn = false;
    }
}
