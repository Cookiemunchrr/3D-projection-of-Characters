// Browser preview host: the page stands in for the desktop and a <div> for the
// pet's window, so the renderer runs (and is tested) without Electron.
//
// URL parameters: size, zoom, fps, wander / chatter / outline / physics /
// hologram / lowPower (0 turns off), model=<url>, motion=<url> (+ audio=<url>)
// and idle=<url> (repeatable). The chat shortcut (CHAT_SHORTCUT) works while
// the page has the keyboard.
import petConfig from '../../../shared/pet-config.cjs';

const { SIZES, CHAT_SHORTCUT, DEFAULT_SETTINGS, PRIVATE_SETTING_KEYS, computeWindowSize } = petConfig;
const STORAGE_KEY = 'pet-settings';
const AGENT_STORAGE_KEY = 'pet-agent';
const TICK_MS = 50;
const BOOLEAN_PARAMS = ['wander', 'chatter', 'outline', 'physics', 'hologram', 'lowPower'];
const MENU_STYLE = 'z-index:10;background:#1b1830;border:1px solid #7d5cff;border-radius:8px;padding:6px;'
        + 'font-size:12px;color:#e8eaff;display:grid;gap:2px;min-width:170px;max-height:90vh;overflow:auto;';
const MENU_ITEM_STYLE = 'all:unset;padding:5px 9px;border-radius:5px;cursor:pointer;';

/**
 * Returns whether a key press is the Electron accelerator `accelerator`
 * (modifiers plus one letter, digit or named key).
 *
 * @param {KeyboardEvent} event The key press.
 * @param {string} accelerator Such as 'CommandOrControl+Alt+Shift+T'.
 * @return {boolean} True when the keys match exactly.
 */
function matchesAccelerator(event, accelerator) {
    const parts = accelerator.split('+');
    const key = parts.pop();
    const wanted = new Set(parts.map((part) => part.toLowerCase()));
    const isCommandOrControl = wanted.has('commandorcontrol') || wanted.has('cmdorctrl');
    const hasControl = wanted.has('control') || wanted.has('ctrl');
    const hasCommand = wanted.has('command') || wanted.has('cmd');
    const modifiersMatch = event.altKey === wanted.has('alt') && event.shiftKey === wanted.has('shift')
            && (isCommandOrControl ? event.ctrlKey !== event.metaKey
                : event.ctrlKey === hasControl && event.metaKey === hasCommand);
    return modifiersMatch && matchesKey(event, key);
}

/**
 * Returns whether a key press is the key part of an accelerator.
 *
 * @param {KeyboardEvent} event The key press.
 * @param {string} key A letter, a digit or a key name ('Space', 'F2').
 * @return {boolean} True on a match.
 */
function matchesKey(event, key) {
    // event.code, not event.key, for letters and digits: Alt changes the character they type on macOS
    if (/^[A-Z]$/i.test(key)) {
        return event.code === `Key${key.toUpperCase()}`;
    }
    if (/^\d$/.test(key)) {
        return event.code === `Digit${key}`;
    }
    return event.code.toLowerCase() === key.toLowerCase() || event.key.toLowerCase() === key.toLowerCase();
}

/**
 * Returns the settings to start with: defaults, then what this browser
 * remembered, then URL parameters.
 *
 * @param {URLSearchParams} params Page URL parameters.
 * @return {object} Public settings.
 */
function readSettings(params) {
    const settings = { ...DEFAULT_SETTINGS };
    for (const key of PRIVATE_SETTING_KEYS) {
        delete settings[key];
    }
    try {
        Object.assign(settings, JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'));
    } catch {
        // storage unavailable (private window, blocked site data)
    }
    if (params.get('size')) {
        settings.size = params.get('size');
    }
    for (const key of BOOLEAN_PARAMS) {
        if (params.has(key)) {
            settings[key] = params.get(key) !== '0';
        }
    }
    if (params.get('zoom')) {
        settings.zoom = Number(params.get('zoom')) || 1;
    }
    if (params.has('fps')) {
        settings.fps = Number(params.get('fps')) || 0;
    }
    return settings;
}

/**
 * Returns a model / motion spec for a URL.
 *
 * @param {string} url Where the file is.
 * @param {string} [name] File name, when the URL does not carry it (blob URLs).
 * @return {{url: string, ext: string, name: string}} The spec.
 */
function specFromUrl(url, name) {
    const clean = (name || url).split(/[?#]/)[0];
    return { url, ext: clean.split('.').pop().toLowerCase(), name: clean.split('/').pop() };
}

/**
 * Simulated desktop for the browser preview.
 */
class WebHost {
    /**
     * Creates the host on the current page.
     */
    constructor() {
        document.body.classList.add('web');
        this.#petElement = document.getElementById('pet');
        this.#params = new URLSearchParams(location.search);
        this.#settings = readSettings(this.#params);
        this.#bounds = { x: 0, y: 0, ...computeWindowSize(this.#settings.size) };
        window.addEventListener('keydown', (event) => {
            if (matchesAccelerator(event, CHAT_SHORTCUT)) {
                event.preventDefault();
                this.#send({ type: 'chat', toggle: true });
            }
        });
        window.addEventListener('pointermove', (event) => {
            this.#cursor.x = event.clientX;
            this.#cursor.y = event.clientY;
        });
        setInterval(() => {
            const tick = { cursor: { ...this.#cursor }, workArea: this.#workArea(), bounds: { ...this.#bounds } };
            this.#tickHandlers.forEach((handler) => handler(tick));
        }, TICK_MS);
    }

    isElectron = false;
    #petElement;
    #params;
    #settings;
    #bounds;
    #halfWidth = 0;
    #moveMenu = [];
    #feelings = null;
    #cursor = { x: -9999, y: -9999 };
    #tickHandlers = [];
    #commandHandlers = [];

    #workArea() {
        return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
    }

    #send(command) {
        this.#commandHandlers.forEach((handler) => handler(command));
    }

    #applyBounds() {
        const style = this.#petElement.style;
        style.width = `${this.#bounds.width}px`;
        style.height = `${this.#bounds.height}px`;
        style.transform = `translate(${this.#bounds.x}px, ${this.#bounds.y}px)`;
    }

    #save() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(this.#settings));
        } catch {
            // storage unavailable
        }
    }

    /**
     * Returns what the renderer needs to start (see the Electron 'pet:init' handler).
     *
     * @return {Promise<object>} Settings, work area, window bounds and the first model / motions.
     */
    async init() {
        const workArea = this.#workArea();
        this.#bounds.x = Math.round(workArea.width * 0.5 - this.#bounds.width / 2);
        this.#bounds.y = workArea.height - this.#bounds.height;
        this.#applyBounds();
        const params = this.#params;
        const modelUrl = params.get('model');
        const motionUrl = params.get('motion');
        return {
            settings: { ...this.#settings },
            workArea,
            bounds: { ...this.#bounds },
            model: modelUrl ? specFromUrl(modelUrl) : null,
            motion: motionUrl ? { ...specFromUrl(motionUrl), audio: params.get('audio') || null } : null,
            idleMotions: params.getAll('idle').map((url) => ({ ...specFromUrl(url), audio: null })),
            platform: 'web',
        };
    }

    /**
     * Moves the stand-in window.
     *
     * @param {number} x Left edge in page pixels.
     * @param {number} y Top edge in page pixels.
     */
    setPosition(x, y) {
        this.#bounds.x = x;
        this.#bounds.y = y;
        this.#applyBounds();
    }

    /**
     * Does nothing: a page has no click-through to switch.
     *
     * @param {boolean} isInteractive Ignored.
     */
    setInteractive(isInteractive) {}

    /**
     * Stores settings the renderer changed.
     *
     * @param {object} patch Changed settings.
     */
    saveSettings(patch) {
        Object.assign(this.#settings, patch);
        this.#save();
    }

    /**
     * Takes the renderer's report on the model: widens the stand-in window for
     * wide models (feet planted) and remembers the move menu.
     *
     * @param {{ok: boolean, halfWidth?: number, moveMenu?: object[]}} status The report.
     */
    modelStatus(status) {
        if (status && Array.isArray(status.moveMenu)) {
            this.#moveMenu = status.moveMenu;
        }
        this.#halfWidth = status && status.ok && status.halfWidth > 0 ? Math.min(status.halfWidth, 2) : 0;
        const next = computeWindowSize(this.#settings.size, this.#halfWidth, this.#settings.zoom);
        if (next.width === this.#bounds.width && next.height === this.#bounds.height) {
            return;
        }
        this.#bounds.x = Math.round(this.#bounds.x + this.#bounds.width / 2 - next.width / 2);
        Object.assign(this.#bounds, next);
        this.#applyBounds();
        this.#send({ type: 'settings', settings: { ...this.#settings }, bounds: { ...this.#bounds } });
    }

    /** Does nothing: in a page the keyboard stays where the user puts it. */
    chatClosed() {}

    /**
     * Remembers how she feels, for the top of the stand-in menu.
     *
     * @param {{mood: string, energy: string}} feelings Her feelings in words.
     */
    reportFeelings(feelings) {
        this.#feelings = feelings;
    }

    /** How she feels, as last reported (null before the first report). */
    get feelings() {
        return this.#feelings;
    }

    /**
     * Loads a file dropped on the pet: a .vmd dances, anything else is a model.
     *
     * @param {File} file The dropped file.
     */
    dropFile(file) {
        const spec = specFromUrl(URL.createObjectURL(file), file.name);
        if (spec.ext === 'vmd') {
            this.#send({ type: 'motion', motion: { ...spec, audio: null }, play: true });
        } else {
            this.#send({ type: 'model', model: spec });
        }
    }

    /**
     * Registers a handler for the periodic cursor / work-area tick.
     *
     * @param {(tick: object) => void} handler Called every TICK_MS.
     */
    onTick(handler) {
        this.#tickHandlers.push(handler);
    }

    /**
     * Registers a handler for commands (menu picks, settings changes).
     *
     * @param {(command: object) => void} handler Called per command.
     */
    onCommand(handler) {
        this.#commandHandlers.push(handler);
    }

    /**
     * Returns the pointer position in "screen" (page) pixels.
     *
     * @param {PointerEvent} event Pointer event.
     * @return {{x: number, y: number}} Position.
     */
    pointerToScreen(event) {
        return { x: event.clientX, y: event.clientY };
    }

    /**
     * Returns the agent's saved memory from this browser, or null.
     *
     * @return {Promise<object | null>} Saved agent data.
     */
    async loadAgentState() {
        try {
            return JSON.parse(localStorage.getItem(AGENT_STORAGE_KEY) || 'null');
        } catch {
            return null;
        }
    }

    /**
     * Saves the agent's memory in this browser.
     *
     * @param {object} data Agent data.
     */
    saveAgentState(data) {
        try {
            localStorage.setItem(AGENT_STORAGE_KEY, JSON.stringify(data));
        } catch {
            // storage unavailable or full: she simply forgets on reload
        }
    }

    /** Shows a small DOM menu standing in for the native tray / context menu. */
    showMenu() {
        document.getElementById('web-menu')?.remove();
        const menu = document.createElement('div');
        menu.id = 'web-menu';
        const left = Math.min(this.#cursor.x, innerWidth - 190);
        const top = Math.max(4, Math.min(this.#cursor.y, innerHeight - 400));
        menu.style.cssText = `position:fixed;left:${left}px;top:${top}px;${MENU_STYLE}`;
        const addItem = (label, onPick) => {
            const button = document.createElement('button');
            button.textContent = label;
            button.style.cssText = MENU_ITEM_STYLE;
            button.onmouseenter = () => {
                button.style.background = '#35306a';
            };
            button.onmouseleave = () => {
                button.style.background = '';
            };
            button.onclick = () => {
                menu.remove();
                onPick();
            };
            menu.appendChild(button);
        };
        if (this.#feelings) {
            const header = document.createElement('div');
            header.className = 'web-menu-feelings';
            header.textContent = `Feeling ${this.#feelings.mood} and ${this.#feelings.energy}`;
            header.style.cssText = `${MENU_ITEM_STYLE}cursor:default;opacity:0.7;`;
            menu.appendChild(header);
        }
        this.#addMenuItems(addItem);
        document.body.appendChild(menu);
        setTimeout(() => window.addEventListener('pointerdown', (event) => {
            if (!menu.contains(event.target)) {
                menu.remove();
            }
        }, { once: true }));
    }

    #addMenuItems(addItem) {
        addItem(`Talk to her…  (${CHAT_SHORTCUT.replace('CommandOrControl', 'Ctrl')})`,
                () => this.#send({ type: 'chat' }));
        addItem('Forget everything she remembers', () => this.#send({ type: 'agent-reset' }));
        for (const group of this.#moveMenu) {
            for (const [name, label] of group.moves) {
                addItem(`${group.title}: ${label}`, () => this.#send({ type: 'action', name }));
            }
        }
        addItem('Dance', () => this.#send({ type: 'action', name: 'dance' }));
        for (const sizeName of Object.keys(SIZES)) {
            addItem(`Size: ${sizeName}`, () => this.#setSize(sizeName));
        }
        addItem(`Hologram look: ${this.#settings.hologram ? 'on' : 'off'}`, () => {
            this.#settings.hologram = !this.#settings.hologram;
            this.#save();
            this.#send({ type: 'settings', settings: { ...this.#settings } });
        });
        addItem('Built-in model', () => this.#send({ type: 'model', model: null }));
        addItem('Load .vrm / .glb…', () => this.#pickModelFile());
    }

    #setSize(sizeName) {
        this.#settings.size = sizeName;
        this.#save();
        Object.assign(this.#bounds, computeWindowSize(sizeName, this.#halfWidth, this.#settings.zoom));
        this.#applyBounds();
        this.#send({ type: 'settings', settings: { ...this.#settings }, bounds: { ...this.#bounds } });
    }

    #pickModelFile() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.vrm,.glb';
        input.onchange = () => {
            const file = input.files[0];
            if (file) {
                this.#send({ type: 'model', model: specFromUrl(URL.createObjectURL(file), file.name) });
            }
        };
        input.click();
    }
}

/**
 * Returns a host that simulates the desktop inside the page.
 *
 * @return {WebHost} The host.
 */
export function createWebHost() {
    return new WebHost();
}
