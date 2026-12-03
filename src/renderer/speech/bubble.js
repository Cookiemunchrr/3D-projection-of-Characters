// Speech bubble: plain DOM over the canvas, anchored above her head.

const FADE_OUT_MS = 220;
const MIN_SHOW_MS = 1800;
const MAX_SHOW_MS = 6500;
const MS_PER_CHARACTER = 55;
const SPEECH_MS_PER_CHARACTER = 62; // how long her mouth moves: about a syllable per two letters
const MAX_SPEECH_MS = 4500;
const SPOKEN_PATTERN = /[\p{L}\p{N}]/u; // "…" is a pause, not speech

/**
 * Speech bubble drawn as plain DOM over the canvas.
 */
export class Bubble {
    /**
     * Creates a bubble in `element`.
     *
     * @param {HTMLElement} element The bubble element (hidden when idle).
     * @param {{now?: () => number}} [options] The clock in ms (injectable for tests).
     */
    constructor(element, { now = () => performance.now() } = {}) {
        this.#element = element;
        this.#now = now;
    }

    /** Whether lines are shown at all (the "Speech bubbles" setting). */
    enabled = true;
    #element;
    #now;
    #timer = null;
    #speechEndsAt = 0;
    #heldUntil = 0; // a reply line stays up, uncovered, until then
    #shownKind = null; // what kind of line is up ('thinking', …), or null

    /**
     * Returns whether a held line (part of a reply) is still up for reading.
     *
     * @return {boolean} True until the held line's time is over, it is released or hidden.
     */
    isHolding() {
        return this.#now() < this.#heldUntil;
    }

    /** Lets the next line replace a held one at once (a new message interrupts the old reply). */
    release() {
        this.#heldUntil = 0;
    }

    /**
     * Returns whether she is saying something right now (for the talking mouth).
     *
     * @param {number} now Time in ms (performance.now()).
     * @return {boolean} True while the line is being spoken.
     */
    isSpeaking(now = this.#now()) {
        return now < this.#speechEndsAt;
    }

    /**
     * Shows `text` for a time that suits its length. A held line is not covered
     * by lines that are not held themselves until its time is over.
     *
     * @param {string} text What she says.
     * @param {{tag?: string, ms?: number, force?: boolean, hold?: boolean, kind?: string}} options A tag chip
     *         before the text, how long to show it, whether to show it even when bubbles are turned off, whether
     *         to hold it, and what kind of line it is (so it can be taken down by kind, see hideIfShowing).
     * @return {boolean} Whether the line was shown.
     */
    say(text, options = {}) {
        if ((!this.enabled && !options.force) || (!options.hold && this.isHolding())) {
            return false;
        }
        const element = this.#element;
        clearTimeout(this.#timer);
        element.textContent = '';
        if (options.tag) {
            const tag = document.createElement('span');
            tag.className = 'tag';
            tag.textContent = options.tag;
            element.appendChild(tag);
        }
        element.appendChild(document.createTextNode(text));
        element.hidden = false;
        // next frame so the transition runs
        requestAnimationFrame(() => element.classList.add('show'));
        const ms = options.ms || Math.min(MAX_SHOW_MS, MIN_SHOW_MS + text.length * MS_PER_CHARACTER);
        const now = this.#now();
        this.#speechEndsAt = SPOKEN_PATTERN.test(text)
            ? now + Math.min(MAX_SPEECH_MS, text.length * SPEECH_MS_PER_CHARACTER)
            : 0;
        this.#heldUntil = options.hold ? now + ms : 0;
        this.#shownKind = options.kind || null;
        this.#timer = setTimeout(() => this.hide(), ms);
        return true;
    }

    /**
     * Hides the bubble if the line up is of `kind`; any other line stays.
     *
     * @param {string} kind A line kind given to say().
     * @return {boolean} Whether a line was taken down.
     */
    hideIfShowing(kind) {
        if (this.#shownKind !== kind) {
            return false;
        }
        this.hide();
        return true;
    }

    /** Hides the bubble (with its fade-out). */
    hide() {
        clearTimeout(this.#timer);
        this.#speechEndsAt = 0;
        this.#heldUntil = 0;
        this.#shownKind = null;
        this.#element.classList.remove('show');
        this.#timer = setTimeout(() => {
            this.#element.hidden = true;
        }, FADE_OUT_MS);
    }

    /**
     * Keeps the bubble just above a point in the window (the top of the head).
     *
     * @param {number} x Point x, client pixels.
     * @param {number} y Point y, client pixels.
     * @param {number} width Window width.
     * @param {number} height Window height.
     */
    anchor(x, y, width, height) {
        const style = this.#element.style;
        const centerX = Math.max(width * 0.3, Math.min(width * 0.7, x));
        style.left = `${centerX}px`;
        style.top = 'auto';
        style.bottom = `${Math.max(8, Math.min(height - 30, height - y + 10))}px`;
    }
}
