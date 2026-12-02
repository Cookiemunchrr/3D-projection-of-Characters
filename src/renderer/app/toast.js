// Short notices at the bottom of the pet window (loading, errors).

/**
 * Shows one notice at a time in a DOM element, hiding it after a while.
 */
export class Toast {
    /**
     * Creates a toast bound to `element`.
     *
     * @param {HTMLElement} element The notice element (hidden when idle).
     */
    constructor(element) {
        this.#element = element;
    }

    #element;
    #timer = null;

    /**
     * Shows `text` for `ms` milliseconds.
     *
     * @param {string} text The notice.
     * @param {boolean} isError Styles it as an error.
     * @param {number} ms How long it stays up.
     */
    show(text, isError = false, ms = 4200) {
        this.#element.textContent = text;
        this.#element.classList.toggle('error', isError);
        this.#element.hidden = false;
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => {
            this.hide();
        }, ms);
    }

    /** Hides the notice now. */
    hide() {
        clearTimeout(this.#timer);
        this.#element.hidden = true;
    }

    /** Whether a notice is showing. */
    get isVisible() {
        return !this.#element.hidden;
    }
}
