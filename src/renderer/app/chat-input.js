// The text box for talking to her: opens below her feet from the menu ("Talk
// to her…") or the chat shortcut, sends on Enter, closes on Escape, the
// shortcut or after a while unused.

const IDLE_CLOSE_MS = 90000;
const MAX_LENGTH = 500;

/**
 * A small chat input form over the pet window.
 */
export class ChatInput {
    /**
     * Wires the form.
     *
     * @param {{form: HTMLFormElement, input: HTMLInputElement, onSubmit: (text: string) => void,
     *         onClose?: () => void}} parts The form, its text field, what to do with a message, and what to do
     *         once the box has closed.
     */
    constructor({ form, input, onSubmit, onClose = () => {} }) {
        this.#form = form;
        this.#input = input;
        this.#onSubmit = onSubmit;
        this.#onClose = onClose;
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
    #onClose;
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

    /** Closes the box (and tells the owner, if it was open). */
    close() {
        clearTimeout(this.#idleTimer);
        const wasOpen = this.isOpen;
        this.#form.hidden = true;
        this.#input.blur();
        if (wasOpen) {
            this.#onClose();
        }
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
