// The main-process side of the pet: owns the settings, the library, the window
// and the tray, and carries out what the menu, the renderer and the command
// line ask for.
const fs = require('node:fs');
const path = require('node:path');
const { Tray, dialog, globalShortcut, nativeImage, shell } = require('electron');
const { COMPANION_MINDS, MODEL_EXTENSIONS, MOTION_EXTENSIONS, MOVE_NAME_PATTERN } = require('../shared/pet-config.cjs');
const { INFERENCE, grantConsent, hasConsent, revokeConsent } = require('./companion-consent.cjs');
const { isIdleMotion, isModelFile, isMotionFile } = require('./library.cjs');
const { buildPetMenu } = require('./menu.cjs');

const BUILTIN_LABEL = 'Silver Wolf LV.999 (built-in)';
const MAX_LABEL_LENGTH = 60;
const MAX_MENU_TEXT = 40;
const MAX_MENU_GROUPS = 8;
const MAX_MOVES_PER_GROUP = 24;
const MAX_HALF_WIDTH = 2;
const MAX_FEELING_LENGTH = 24; // characters per word group in a feelings report

/**
 * Returns the move menu the renderer reported, keeping only well-formed entries.
 *
 * @param {unknown} groups The renderer's `moveMenu`.
 * @return {{title: string, moves: [string, string][]}[]} Safe groups.
 */
function sanitizeMoveMenu(groups) {
    if (!Array.isArray(groups)) {
        return [];
    }
    return groups
            .filter((group) => group && typeof group.title === 'string' && Array.isArray(group.moves))
            .slice(0, MAX_MENU_GROUPS)
            .map((group) => ({
                title: group.title.slice(0, MAX_MENU_TEXT),
                moves: group.moves
                        .filter((move) => Array.isArray(move) && MOVE_NAME_PATTERN.test(move[0])
                                && typeof move[1] === 'string')
                        .slice(0, MAX_MOVES_PER_GROUP)
                        .map(([name, label]) => [name, label.slice(0, MAX_MENU_TEXT)]),
            }))
            .filter((group) => group.moves.length);
}

/**
 * Coordinates the main process: settings, library, window, tray and menu.
 */
class PetController {
    /**
     * Creates the controller.
     *
     * @param {{app: Electron.App, settings: SettingsStore, library: Library, petWindow: PetWindow,
     *         agentStore: AgentStore, assetsDir: string, companion?: CompanionService,
     *         credentials?: CredentialStore, keyWindow?: KeyWindow, dialogs?: Electron.Dialog}} parts The Electron
     *         app, collaborators, the folder with tray icons, her language-model mind (the service, the key store
     *         and the key window), and the dialog module (injectable for tests).
     */
    constructor({ app, settings, library, petWindow, agentStore, assetsDir, companion = null, credentials = null,
        keyWindow = null, dialogs = dialog }) {
        this.#app = app;
        this.#dialogs = dialogs;
        this.agentStore = agentStore;
        this.companion = companion;
        this.credentials = credentials;
        this.keyWindow = keyWindow;
        this.settings = settings;
        this.library = library;
        this.petWindow = petWindow;
        this.#assetsDir = assetsDir;
    }

    #app;
    #dialogs; // Electron's dialog module (a fake in tests)
    #assetsDir;
    #tray = null;
    /** Who is on screen, as shown at the top of the menu. */
    modelLabel = BUILTIN_LABEL;
    /** The "Do" menu groups the renderer reported. */
    moveMenu = [];
    #chatShortcut = '';
    #feelings = ''; // 'cheerful and awake', as last reported by the renderer

    /** The chat box's global shortcut while it is registered, else ''. */
    get chatShortcut() {
        return this.#chatShortcut;
    }

    /** How she feels in words ('cheerful and awake'), or '' before the renderer has said. */
    get feelings() {
        return this.#feelings;
    }

    /** Whether there is a tray icon to reopen the window from. */
    get hasTray() {
        return this.#tray !== null;
    }

    /**
     * Sends a command to the renderer.
     *
     * @param {object} command The command.
     */
    send(command) {
        this.petWindow.send(command);
    }

    #sendSettings(bounds) {
        this.send({ type: 'settings', settings: this.settings.toPublic(), ...(bounds ? { bounds } : {}) });
    }

    // ---- what the renderer starts with --------------------------------------

    /**
     * Returns what the renderer needs to start.
     *
     * @return {object} Settings, work area, bounds, the model and motions to load.
     */
    buildInitPayload() {
        return {
            settings: this.settings.toPublic(),
            workArea: this.petWindow.getWorkArea(),
            bounds: this.petWindow.getBounds(),
            model: this.#currentModelSpec(),
            motion: this.#currentMotionSpec(),
            idleMotions: this.library.findIdleMotionSpecs(),
            platform: process.platform,
            fresh: this.petWindow.isFresh,
        };
    }

    #currentModelSpec() {
        const values = this.settings.values;
        if (values.modelPath && fs.existsSync(values.modelPath)) {
            return this.library.modelSpec(values.modelPath);
        }
        if (values.modelPath === null) {
            // first run: adopt a model dropped into the models folder, if there is one
            const [first] = this.library.findModels();
            if (first) {
                values.modelPath = first;
                this.settings.save();
                return this.library.modelSpec(first);
            }
        }
        return null;
    }

    #currentMotionSpec() {
        const values = this.settings.values;
        if (values.motionPath && fs.existsSync(values.motionPath)) {
            return this.library.motionSpec(values.motionPath);
        }
        if (values.motionPath === null) {
            const [first] = this.library.findMotions().filter((file) => !isIdleMotion(file));
            if (first) {
                values.motionPath = first;
                this.settings.save();
                return this.library.motionSpec(first);
            }
        }
        return null;
    }

    // ---- models and motions -------------------------------------------------

    /**
     * Switches to the model at `file` (null for the built-in one).
     *
     * @param {string | null} file Model path.
     */
    setModel(file) {
        if (file && (!isModelFile(file) || !fs.existsSync(file))) {
            const extensions = MODEL_EXTENSIONS.map((extension) => `.${extension}`).join(', ');
            this.#dialogs.showErrorBox('Desktop Pet', `Not a supported model file:\n${file}\n\nUse ${extensions}.`);
            return;
        }
        this.settings.values.modelPath = file || '';
        this.settings.save();
        this.send({ type: 'model', model: this.library.modelSpec(file) });
        this.refreshMenu();
    }

    /**
     * Makes `file` the dance and plays it now.
     *
     * @param {string} file Motion path.
     */
    playMotion(file) {
        if (!file || !isMotionFile(file) || !fs.existsSync(file)) {
            this.#dialogs.showErrorBox('Desktop Pet', `Not a motion file:\n${file}\n\nUse a .vmd (MMD motion).`);
            return;
        }
        this.settings.values.motionPath = file;
        this.settings.save();
        this.send({ type: 'motion', motion: this.library.motionSpec(file), play: true });
        this.refreshMenu();
    }

    /**
     * Opens a file dropped on the pet: a motion dances, anything else is a model.
     *
     * @param {string} file Dropped file path.
     */
    openDroppedFile(file) {
        if (isMotionFile(file)) {
            this.playMotion(file);
        } else {
            this.setModel(file);
        }
    }

    /**
     * Asks for a model file and switches to it.
     *
     * @return {Promise<void>} Settles once the dialog closes.
     */
    async pickModel() {
        const result = await this.#dialogs.showOpenDialog({
            title: 'Choose a model',
            properties: ['openFile'],
            filters: [{ name: '3D character models', extensions: [...MODEL_EXTENSIONS] }],
        });
        if (!result.canceled && result.filePaths[0]) {
            this.setModel(result.filePaths[0]);
        }
    }

    /**
     * Asks for a motion file and dances to it.
     *
     * @return {Promise<void>} Settles once the dialog closes.
     */
    async pickMotion() {
        const result = await this.#dialogs.showOpenDialog({
            title: 'Choose a motion',
            properties: ['openFile'],
            filters: [{ name: 'MMD motions', extensions: [...MOTION_EXTENSIONS] }],
        });
        if (!result.canceled && result.filePaths[0]) {
            this.playMotion(result.filePaths[0]);
        }
    }

    /** Sends the renderer a fresh list of idle clips. */
    rescanIdleClips() {
        this.send({ type: 'idle-motions', motions: this.library.findIdleMotionSpecs() });
    }

    /**
     * Opens a library folder in the file manager, creating it first.
     *
     * @param {string} dir The folder.
     * @param {string} [subfolder] A subfolder to create as well (e.g. 'idle').
     */
    openFolder(dir, subfolder) {
        fs.mkdirSync(subfolder ? path.join(dir, subfolder) : dir, { recursive: true });
        shell.openPath(dir);
    }

    /**
     * Takes the renderer's report on the model it shows: label, width, moves.
     *
     * @param {object} status {ok, label, halfWidth, moveMenu} or {ok: false, error}.
     */
    handleModelStatus(status) {
        if (!status || typeof status !== 'object') {
            return;
        }
        if (!status.ok) {
            this.modelLabel = BUILTIN_LABEL;
            console.warn('[pet] model failed to load:', status.error);
            this.refreshMenu();
            return;
        }
        this.modelLabel = String(status.label || 'Custom model').slice(0, MAX_LABEL_LENGTH);
        this.moveMenu = sanitizeMoveMenu(status.moveMenu);
        const halfWidth = Number(status.halfWidth);
        this.settings.values.modelHalfWidth = Number.isFinite(halfWidth) && halfWidth > 0
            ? Math.min(halfWidth, MAX_HALF_WIDTH)
            : 0;
        this.settings.save();
        const bounds = this.petWindow.resizeToSettings();
        if (bounds) {
            this.#sendSettings(bounds);
        }
        this.refreshMenu();
    }

    // ---- agent ---------------------------------------------------------------

    /**
     * Takes the renderer's report of her mood and energy (shown in the tray
     * tooltip and at the top of the menu). Only letters and spaces are kept.
     *
     * @param {{mood: string, energy: string}} report Her feelings in words.
     */
    handleFeelings(report) {
        if (!report || typeof report !== 'object') {
            return;
        }
        const words = [report.mood, report.energy]
                .map((value) => String(value ?? '').replace(/[^\p{L} ]/gu, '').trim().slice(0, MAX_FEELING_LENGTH))
                .filter(Boolean);
        const feelings = words.join(' and ');
        if (feelings !== this.#feelings) {
            this.#feelings = feelings;
            this.refreshMenu();
        }
    }

    /** Opens the chat box over the pet and gives the window the keyboard. */
    openChat() {
        this.#reveal();
        this.petWindow.focus(this.#app);
        this.send({ type: 'chat' });
    }

    /** Opens the chat box, or closes it when it is open (the global shortcut). */
    toggleChat() {
        if (!this.petWindow.isVisible) {
            this.openChat();
            return;
        }
        this.petWindow.focus(this.#app);
        this.send({ type: 'chat', toggle: true });
    }

    /**
     * Registers the global chat shortcut from the settings. One that another app
     * holds, or that is not a valid accelerator, is skipped with a warning.
     */
    registerChatShortcut() {
        const accelerator = this.settings.values.chatShortcut;
        this.#chatShortcut = '';
        if (!accelerator) {
            return;
        }
        try {
            if (globalShortcut.register(accelerator, () => this.toggleChat())) {
                this.#chatShortcut = accelerator;
            } else {
                console.warn(`[pet] chat shortcut ${accelerator} is taken by another app`);
            }
        } catch (error) {
            console.warn(`[pet] chat shortcut "${accelerator}" is not valid: ${error.message}`);
        }
        this.refreshMenu();
    }

    /** Returns the keyboard to the previous app once the chat box has closed. */
    releaseChatFocus() {
        this.petWindow.releaseFocus(this.#app);
    }

    /** Shows agent.json in the file manager. */
    revealMemory() {
        if (!fs.existsSync(this.agentStore.file)) {
            this.agentStore.save({});
        }
        shell.showItemInFolder(this.agentStore.file);
    }

    /**
     * Asks, then wipes everything she remembers and how she feels.
     *
     * @return {Promise<void>} Settles once answered.
     */
    async forgetEverything() {
        const { response } = await this.#dialogs.showMessageBox({
            type: 'question',
            buttons: ['Forget everything', 'Cancel'],
            defaultId: 1,
            cancelId: 1,
            message: 'Forget everything she remembers about you?',
            detail: 'Her memory of your conversations, the facts she learned and her mood are deleted. '
                    + 'This cannot be undone.',
        });
        if (response !== 0) {
            return;
        }
        // a chat on its way to a provider belongs to what is being forgotten: stop it here, not only in the page
        this.companion.cancelAll();
        this.agentStore.clear();
        this.send({ type: 'agent-reset' });
    }

    // ---- her language-model mind ------------------------------------------

    /**
     * Switches who writes her replies. Every provider needs the user's
     * agreement for its destination first; Claude also needs a key.
     *
     * @param {string} mind A key of COMPANION_MINDS.
     * @return {Promise<void>} Settles once switched (or declined).
     */
    async setCompanionMind(mind) {
        if (!Object.hasOwn(COMPANION_MINDS, mind)) {
            return;
        }
        const values = this.settings.values;
        if (mind === 'anthropic' && !this.credentials.isAvailable()) {
            this.#dialogs.showErrorBox('Desktop Pet', 'Claude needs an API key, and this computer has no system '
                    + 'credential store to keep it safe in, so it cannot be used here. (On Linux, install and '
                    + 'unlock a keyring such as GNOME Keyring or KWallet.) Ollama works without a key.');
            this.refreshMenu();
            return;
        }
        const previous = values.companionMind;
        values.companionMind = mind;
        if (!this.hasCompanionConsent() && !(await this.askCompanionConsent())) {
            values.companionMind = previous;
            this.refreshMenu();
            return;
        }
        this.companion.cancelAll();
        this.settings.save();
        this.#sendSettings();
        this.refreshMenu();
        if (mind === 'anthropic' && !this.credentials.hasKey('anthropic')) {
            this.openKeyEntry();
        }
    }

    /**
     * Returns whether chats may go to the chosen provider's destination.
     *
     * @return {boolean} True for the offline mind, or when the user agreed to this destination.
     */
    hasCompanionConsent() {
        const destination = this.companion.describeDestination();
        return !destination || !destination.needsConsent
                || hasConsent(this.settings.values, destination.destination);
    }

    /**
     * Asks whether chats may be sent to the chosen provider, naming where they go.
     *
     * @return {Promise<boolean>} Whether the user agreed (remembered for this destination only).
     */
    async askCompanionConsent() {
        const destination = this.companion.describeDestination();
        if (!destination) {
            return true;
        }
        const where = destination.inference === INFERENCE.REMOTE
            ? `${destination.label} runs the model on its own servers.`
            : `This app cannot check where ${destination.label} runs the model${destination.endpoint === 'loopback'
                ? ' even though it is on this computer' : ''}: it may answer itself or pass your chats on to a `
                    + 'cloud service (Ollama\'s cloud models do).';
        const { response } = await this.#dialogs.showMessageBox({
            type: 'question',
            buttons: ['Allow', 'Cancel'],
            defaultId: 1,
            cancelId: 1,
            message: `Send your chats with her to ${destination.label} at ${destination.url}?`,
            detail: `${where} Each time you talk to her it receives your message, her last few lines of `
                    + 'conversation, the facts she remembers about you and how she feels. Nothing is sent '
                    + 'until you agree, and this agreement covers this address only. You can take it back '
                    + 'any time under "Her mind".',
        });
        const isAllowed = response === 0;
        if (isAllowed) {
            grantConsent(this.settings.values, destination.destination);
            this.settings.save();
        }
        return isAllowed;
    }

    /** Takes back the agreement for the chosen provider's destination; her mind goes back to offline. */
    revokeCompanionConsent() {
        const destination = this.companion.describeDestination();
        this.companion.cancelAll();
        if (destination) {
            revokeConsent(this.settings.values, destination.destination);
            this.settings.values.companionMind = 'scripted';
            this.#sendSettings();
        }
        this.settings.save();
        this.refreshMenu();
    }

    /** Opens the window that asks for an Anthropic API key. */
    openKeyEntry() {
        if (!this.credentials.isAvailable()) {
            this.#dialogs.showErrorBox('Desktop Pet', 'This computer has no system credential store, so an API key '
                    + 'cannot be kept safely and is not saved.');
            return;
        }
        this.keyWindow.open();
    }

    /** Deletes the saved Anthropic API key. */
    removeKey() {
        this.credentials.removeKey('anthropic');
        this.companion.cancelAll();
        this.refreshMenu();
    }

    // ---- settings -----------------------------------------------------------

    /**
     * Returns a menu click handler that stores a checkbox's state in `key`.
     *
     * @param {string} key Setting name.
     * @param {() => void} [after] Runs after the change is stored.
     * @return {(item: Electron.MenuItem) => void} The handler.
     */
    toggler(key, after) {
        return (item) => {
            this.settings.values[key] = item.checked;
            this.settings.save();
            if (after) {
                after();
            }
            this.#sendSettings();
            this.refreshMenu();
        };
    }

    /**
     * Applies a size setting.
     *
     * @param {string} name 'small', 'medium', 'large' or 'huge'.
     */
    setSize(name) {
        if (!this.petWindow.exists) {
            return;
        }
        this.settings.values.size = name;
        this.settings.save();
        this.#sendSettings(this.petWindow.resizeToSettings() || this.petWindow.getBounds());
        this.refreshMenu();
    }

    /**
     * Applies a model zoom.
     *
     * @param {number} zoom Scale, 0.5..2.
     */
    setZoom(zoom) {
        this.settings.values.zoom = zoom;
        this.settings.save();
        this.#sendSettings(this.petWindow.resizeToSettings());
        this.refreshMenu();
    }

    /**
     * Applies a frame-rate setting.
     *
     * @param {number} fps 30, 60, or 0 for every display frame.
     */
    setFrameRate(fps) {
        this.settings.values.fps = fps;
        this.settings.save();
        this.#sendSettings();
        this.refreshMenu();
    }

    /**
     * Stores settings the renderer changed (only the ones it may change).
     *
     * @param {object} patch Changed settings.
     */
    saveRendererSettings(patch) {
        if (!patch || typeof patch !== 'object') {
            return;
        }
        for (const key of ['wander', 'chatter', 'outline', 'physics']) {
            if (typeof patch[key] === 'boolean') {
                this.settings.values[key] = patch[key];
            }
        }
        this.settings.save();
        this.refreshMenu();
    }

    /**
     * Remembers where the renderer moved the window to.
     *
     * @param {number} x Left edge.
     * @param {number} y Top edge.
     */
    rememberPosition(x, y) {
        this.petWindow.moveTo(x, y);
        this.settings.values.position = { x: Math.round(x), y: Math.round(y) };
        this.settings.save();
    }

    /** Resends settings, e.g. when displays change. */
    resendSettings() {
        this.#sendSettings();
    }

    // ---- window, tray and menu ---------------------------------------------

    /**
     * Returns the "Start at login" item where it is supported.
     *
     * @return {object[]} Zero or one menu items.
     */
    loginItems() {
        if (!this.#app.isPackaged || process.platform === 'linux') {
            return [];
        }
        return [{
            label: 'Start at login',
            type: 'checkbox',
            checked: this.#app.getLoginItemSettings().openAtLogin,
            click: (item) => this.#app.setLoginItemSettings({ openAtLogin: item.checked }),
        }];
    }

    /** Shows the context menu over the pet. */
    showContextMenu() {
        this.petWindow.popUp(buildPetMenu(this));
    }

    /** Rebuilds the tray menu after a change. */
    refreshMenu() {
        if (this.#tray) {
            this.#tray.setContextMenu(buildPetMenu(this));
            const feelings = this.#feelings ? ` · feeling ${this.#feelings}` : '';
            this.#tray.setToolTip(`Desktop Pet — ${this.modelLabel}${feelings}`);
        }
    }

    /** Creates the tray icon. Some Linux desktops have none; the right-click menu still works. */
    createTray() {
        const iconName = process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png';
        let image = nativeImage.createFromPath(path.join(this.#assetsDir, iconName));
        if (image.isEmpty()) {
            image = nativeImage.createFromPath(path.join(this.#assetsDir, 'tray.png'));
        }
        try {
            this.#tray = new Tray(image);
            this.#tray.on('click', () => this.#tray.popUpContextMenu());
            this.refreshMenu();
        } catch (error) {
            console.warn('[pet] tray unavailable:', error.message);
        }
    }

    /** Hides or shows the pet (pausing the renderer while hidden). */
    toggleVisible() {
        const petWindow = this.petWindow;
        if (!petWindow.exists) {
            petWindow.create();
        } else if (petWindow.isVisible) {
            petWindow.hide();
            this.send({ type: 'pause', paused: true });
        } else {
            this.#reveal();
        }
        this.refreshMenu();
    }

    // Shows a hidden pet. The renderer pauses while hidden, so showing must
    // always un-pause it too, or commands sent next land in a frozen page.
    #reveal() {
        const petWindow = this.petWindow;
        if (!petWindow.exists || petWindow.isVisible) {
            return;
        }
        petWindow.show();
        this.send({ type: 'pause', paused: false });
        this.refreshMenu();
    }

    /**
     * Carries out command-line arguments from a second launch:
     * --do=<move>, --model=<file>, --motion=<file>, --say=<message to her>, --chat.
     *
     * @param {string[]} argv The second instance's arguments.
     */
    handleSecondLaunch(argv) {
        this.#reveal();
        for (const argument of argv) {
            if (argument === '--chat') {
                this.openChat();
                continue;
            }
            const match = /^--(do|model|motion|say)=(.+)$/s.exec(argument);
            if (!match) {
                continue;
            }
            const [, kind, value] = match;
            if (kind === 'do' && MOVE_NAME_PATTERN.test(value)) {
                this.send({ type: 'action', name: value }); // unknown names are ignored by the pet
            } else if (kind === 'model') {
                this.setModel(path.resolve(value));
            } else if (kind === 'motion') {
                this.playMotion(path.resolve(value));
            } else if (kind === 'say') {
                this.send({ type: 'chat-message', text: value.slice(0, 500) });
            }
        }
    }

    /** Quits the app. */
    quit() {
        this.#app.quit();
    }
}

module.exports = { PetController };
