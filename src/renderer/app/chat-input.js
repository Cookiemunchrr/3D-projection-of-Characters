// The text box for talking to her: opens below her feet from the menu ("Talk
// to her…"), sends on Enter, closes on Escape or after a while unused.

const IDLE_CLOSE_MS = 90000;
const MAX_LENGTH = 500;

/**
 * A small chat input form over the pet window.
 */
export class ChatInput {
    /**
     * Wires the form.
     *
     * @param {{form: HTMLFormElement, input: HTMLInputElement, onSubmit: (text: string) => void}} parts The form,
     *         its text field, and what to do with a message.
     */
    constructor({ form, input, onSubmit }) {
        this.#form = form;
        this.#input = input;
        this.#onSubmit = onSubmit;
        input.maxLength = MAX_LENGTH;
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            this.#submit();
        });
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                this.close();
            }
            this.#restartIdleTimer();
        });
    }

    #form;
    #input;
    #onSubmit;
    #idleTimer = null;

    /** Whether the box is open (the window then takes the mouse and keyboard). */
    get isOpen() {
        return !this.#form.hidden;
    }

    /** Opens the box and focuses it. */
    open() {
        this.#form.hidden = false;
        this.#input.focus();
        this.#restartIdleTimer();
    }

    /** Closes the box. */
    close() {
        clearTimeout(this.#idleTimer);
        this.#form.hidden = true;
        this.#input.blur();
    }

    #submit() {
        const text = this.#input.value.trim();
        this.#input.value = '';
        this.#restartIdleTimer();
        if (text) {
            this.#onSubmit(text);
        }
    }

    #restartIdleTimer() {
        clearTimeout(this.#idleTimer);
        this.#idleTimer = setTimeout(() => this.close(), IDLE_CLOSE_MS);
    }
}
