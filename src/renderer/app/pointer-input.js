// Mouse and drag-and-drop on the pet window. Only the pet's own opaque pixels
// count as "on her"; everywhere else the window is click-through (the frame
// loop decides that, see PetApp).
import { MODEL_EXTENSIONS } from '../avatars/index.js';

const OPAQUE_ALPHA = 16; // probe alpha above which a pixel belongs to the pet

/**
 * Wires pointer, context-menu and file-drop events to the brain and the host.
 */
export class PointerInput {
    /**
     * Creates the input handler and starts listening.
     *
     * @param {{canvas: HTMLCanvasElement, dropHint: HTMLElement, brain: Brain, stage: Stage, host: object,
     *         toast: Toast, onLeave: () => void}} parts The canvas, the drop overlay, collaborators, and a
     *         callback for when the pointer leaves the window.
     */
    constructor({ canvas, dropHint, brain, stage, host, toast, onLeave }) {
        this.#canvas = canvas;
        this.#dropHint = dropHint;
        this.#brain = brain;
        this.#stage = stage;
        this.#host = host;
        this.#toast = toast;
        this.#onLeave = onLeave;
        this.#listenForPointer();
        this.#listenForDrops();
    }

    #canvas;
    #dropHint;
    #brain;
    #stage;
    #host;
    #toast;
    #onLeave;
    #lastStroke = null;

    #isOverPet() {
        return this.#stage.probe.alpha > OPAQUE_ALPHA;
    }

    #listenForPointer() {
        const canvas = this.#canvas;
        canvas.addEventListener('pointerleave', () => {
            this.#lastStroke = null;
            if (!this.#brain.drag) {
                this.#onLeave();
            }
        });
        canvas.addEventListener('pointermove', (event) => {
            this.#handleMove(event);
        });
        canvas.addEventListener('pointerdown', (event) => {
            if (event.button !== 0 || !this.#isOverPet()) {
                return;
            }
            canvas.setPointerCapture(event.pointerId);
            this.#brain.pointerDown(this.#host.pointerToScreen(event));
        });
        const release = (event) => {
            if (canvas.hasPointerCapture(event.pointerId)) {
                canvas.releasePointerCapture(event.pointerId);
            }
            this.#brain.pointerUp();
        };
        canvas.addEventListener('pointerup', release);
        canvas.addEventListener('pointercancel', release);
        canvas.addEventListener('contextmenu', (event) => {
            event.preventDefault();
            if (this.#isOverPet() || !this.#host.isElectron) {
                this.#host.showMenu();
            }
        });
    }

    // Moving over her without pressing counts as petting.
    #handleMove(event) {
        const screen = this.#host.pointerToScreen(event);
        this.#brain.pointerMove(screen);
        if (this.#brain.drag || !this.#isOverPet()) {
            this.#lastStroke = null;
            return;
        }
        if (this.#lastStroke) {
            this.#brain.stroke(Math.hypot(screen.x - this.#lastStroke.x, screen.y - this.#lastStroke.y));
        }
        this.#lastStroke = screen;
    }

    // Drop a model file onto the pet to swap it, or a .vmd to dance to it.
    #listenForDrops() {
        window.addEventListener('dragover', (event) => {
            event.preventDefault();
            this.#dropHint.hidden = false;
        });
        window.addEventListener('dragleave', () => {
            this.#dropHint.hidden = true;
        });
        window.addEventListener('drop', (event) => {
            event.preventDefault();
            this.#dropHint.hidden = true;
            const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
            if (!file) {
                return;
            }
            const extension = file.name.split('.').pop().toLowerCase();
            if (!MODEL_EXTENSIONS.includes(extension) && extension !== 'vmd') {
                this.#toast.show(`"${file.name}" is not a model (${MODEL_EXTENSIONS.join(', ')}) or a motion (vmd).`,
                        true);
                return;
            }
            this.#host.dropFile(file);
        });
    }
}
