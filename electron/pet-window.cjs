// The pet's window: transparent, frameless, always on top, click-through
// except over the pet's own pixels, sized for the model and kept on screen.
const path = require('node:path');
const { BrowserWindow, screen } = require('electron');
const { computeWindowSize } = require('../shared/pet-config.cjs');

const TICK_MS = 50;
const PET_PAGE_ORIGIN = 'pet://app/'; // the bundled renderer; only it may talk to the main process
const IS_LINUX = process.platform === 'linux';

/**
 * Returns the work area of the display nearest the middle of `bounds`.
 *
 * @param {{x: number, y: number, width: number, height: number}} bounds Window bounds.
 * @return {Electron.Rectangle} The work area.
 */
function workAreaFor(bounds) {
    const display = screen.getDisplayNearestPoint({
        x: Math.round(bounds.x + bounds.width / 2),
        y: Math.round(bounds.y + bounds.height / 2),
    });
    return display.workArea;
}

/**
 * Owns the BrowserWindow and everything about its placement and input mode.
 */
class PetWindow {
    /**
     * Creates the controller (the window itself is made by create()).
     *
     * @param {{settings: SettingsStore, isHidden: boolean, onClosed: () => void}} options Settings, whether to
     *         keep the window off screen (automated runs), and what to do when it is closed.
     */
    constructor({ settings, isHidden, onClosed }) {
        this.#settings = settings;
        this.#isHidden = isHidden;
        this.#onClosed = onClosed;
    }

    #settings;
    #isHidden;
    #onClosed;
    #window = null;
    #tickTimer = null;
    /** True when no saved position was usable (the renderer then drops her onto the ground). */
    isFresh = true;

    /** Whether the window exists. */
    get exists() {
        return Boolean(this.#window) && !this.#window.isDestroyed();
    }

    /**
     * Returns whether an IPC message came from the pet's own page: this
     * window's main frame, showing the bundled renderer (pet://app/).
     *
     * @param {Electron.IpcMainEvent | Electron.IpcMainInvokeEvent} event The IPC event.
     * @return {boolean} True for the pet page.
     */
    isPetPage(event) {
        if (!this.exists || !event || event.sender !== this.#window.webContents) {
            return false;
        }
        const frame = event.senderFrame;
        return Boolean(frame) && frame === this.#window.webContents.mainFrame && frame.url.startsWith(PET_PAGE_ORIGIN);
    }

    /** Whether the window is shown. */
    get isVisible() {
        return this.exists && this.#window.isVisible();
    }

    /**
     * Returns the window size the current settings ask for.
     *
     * @return {{width: number, height: number}} Pixels.
     */
    computeSize() {
        const values = this.#settings.values;
        return computeWindowSize(values.size, values.modelHalfWidth, values.zoom);
    }

    /**
     * Returns the window bounds.
     *
     * @return {Electron.Rectangle} Bounds.
     */
    getBounds() {
        return this.#window.getBounds();
    }

    /**
     * Returns the work area of the display the window is on.
     *
     * @return {Electron.Rectangle} Work area.
     */
    getWorkArea() {
        return workAreaFor(this.getBounds());
    }

    /** Creates and loads the window, at its saved position when still on screen. */
    create() {
        const size = this.computeSize();
        const position = this.#initialPosition(size);
        this.#window = new BrowserWindow({
            ...position,
            ...size,
            transparent: true,
            backgroundColor: '#00000000',
            frame: false,
            resizable: false,
            maximizable: false,
            minimizable: false,
            fullscreenable: false,
            hasShadow: false,
            skipTaskbar: true,
            show: false,
            title: 'Desktop Pet',
            webPreferences: {
                preload: path.join(__dirname, 'preload.cjs'),
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
                backgroundThrottling: false,
            },
        });
        const window = this.#window;
        this.applyTopmost();
        this.applyMouseMode(false);
        window.setMenuBarVisibility(false);
        window.once('ready-to-show', () => {
            if (!this.#isHidden) {
                window.showInactive();
            }
        });
        window.on('closed', () => {
            this.#window = null;
            this.#onClosed();
        });
        // never navigate away from the bundled page or open new windows
        window.webContents.on('will-navigate', (event) => event.preventDefault());
        window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        window.loadURL(`${PET_PAGE_ORIGIN}index.html`);
        this.#startTicking();
    }

    #initialPosition(size) {
        const primary = screen.getPrimaryDisplay().workArea;
        const saved = this.#settings.values.position;
        this.isFresh = true;
        if (saved) {
            const isOnScreen = screen.getAllDisplays().some(({ workArea: area }) => {
                return saved.x + size.width > area.x && saved.x < area.x + area.width
                        && saved.y + size.height > area.y && saved.y < area.y + area.height + size.height;
            });
            if (isOnScreen) {
                this.isFresh = false;
                return { x: saved.x, y: saved.y };
            }
        }
        return {
            x: Math.round(primary.x + primary.width * 0.75 - size.width / 2),
            y: primary.y + primary.height - size.height,
        };
    }

    // The renderer follows the cursor and the work area through this tick.
    #startTicking() {
        clearInterval(this.#tickTimer);
        this.#tickTimer = setInterval(() => {
            if (!this.exists || (!this.#window.isVisible() && !this.#isHidden)) {
                return;
            }
            const bounds = this.#window.getBounds();
            this.#window.webContents.send('pet:tick', {
                cursor: screen.getCursorScreenPoint(),
                workArea: workAreaFor(bounds),
                bounds,
            });
        }, TICK_MS);
    }

    /** Stops the tick (on quit). */
    stopTicking() {
        clearInterval(this.#tickTimer);
    }

    /**
     * Sends a command to the renderer.
     *
     * @param {object} command The command ({type, …}).
     */
    send(command) {
        if (this.exists) {
            this.#window.webContents.send('pet:command', command);
        }
    }

    /**
     * Moves the window (setBounds, not setPosition, so fractional display
     * scaling can't make it creep in size).
     *
     * @param {number} x Left edge, screen pixels.
     * @param {number} y Top edge, screen pixels.
     */
    moveTo(x, y) {
        if (this.exists) {
            this.#window.setBounds({ x: Math.round(x), y: Math.round(y), ...this.computeSize() });
        }
    }

    /**
     * Applies the current size / zoom / model width to the window, feet planted.
     *
     * @return {Electron.Rectangle | null} The new bounds, or null when nothing changed.
     */
    resizeToSettings() {
        if (!this.exists) {
            return null;
        }
        const old = this.#window.getBounds();
        const size = this.computeSize();
        if (old.width === size.width && old.height === size.height) {
            return null;
        }
        const bounds = {
            x: Math.round(old.x + old.width / 2 - size.width / 2),
            y: old.y + old.height - size.height,
            ...size,
        };
        this.#window.setBounds(bounds);
        return bounds;
    }

    /** Applies the always-on-top setting. */
    applyTopmost() {
        if (!this.exists) {
            return;
        }
        const window = this.#window;
        if (this.#settings.values.alwaysOnTop && !this.#isHidden) {
            window.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'screen-saver');
            window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        } else {
            window.setAlwaysOnTop(false);
            window.setVisibleOnAllWorkspaces(false);
        }
    }

    /**
     * Lets the mouse through, or not.
     *
     * @param {boolean} isInteractive Whether the pointer is over the pet's own pixels.
     */
    applyMouseMode(isInteractive) {
        if (!this.exists) {
            return;
        }
        const window = this.#window;
        if (this.#settings.values.ghost) {
            window.setIgnoreMouseEvents(true, { forward: false });
        } else if (IS_LINUX) {
            // no event forwarding on Linux: the pet's window always takes the mouse
            window.setIgnoreMouseEvents(false);
        } else {
            window.setIgnoreMouseEvents(!isInteractive, { forward: true });
        }
    }

    /**
     * Shows a context menu over the window.
     *
     * @param {Electron.Menu} menu The menu.
     */
    popUp(menu) {
        if (this.exists) {
            menu.popup({ window: this.#window });
        }
    }

    /** Shows the window without focusing it (unless running hidden). */
    show() {
        if (this.exists && !this.#isHidden) {
            this.#window.showInactive();
        }
    }

    /**
     * Gives the window keyboard focus (for typing to her).
     *
     * @param {Electron.App} app The app (a menu-bar app must take focus first on macOS).
     */
    focus(app) {
        if (!this.exists) {
            return;
        }
        if (process.platform === 'darwin') {
            app.focus({ steal: true });
        }
        this.#window.focus();
    }

    /**
     * Gives the keyboard back to the app the user was in before the chat box
     * took it. Does nothing when the pet window does not have the focus.
     *
     * @param {Electron.App} app The app (on macOS the whole app must step back).
     */
    releaseFocus(app) {
        if (!this.exists || this.#isHidden || !this.#window.isFocused()) {
            return;
        }
        if (process.platform === 'darwin') {
            // a menu-bar app has to deactivate for macOS to refocus the previous
            // app: hide the app, then show the pet again without activating it
            app.hide();
            this.#window.showInactive();
        } else {
            this.#window.blur();
        }
    }

    /** Hides the window. */
    hide() {
        if (this.exists) {
            this.#window.hide();
        }
    }
}

module.exports = { PetWindow };
