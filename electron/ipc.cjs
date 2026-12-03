// IPC between the renderer (through electron/preload.cjs) and the controller.
// Only the pet's own page may talk to the main process: every message from any
// other window, frame or page is refused before it reaches a handler. What the
// pet page sends is still checked before use.
const path = require('node:path');
const { ipcMain } = require('electron');
const { MODEL_EXTENSIONS, MOTION_EXTENSIONS } = require('../shared/pet-config.cjs');

const MAX_COORDINATE = 100000; // far beyond any desktop; also what the settings file accepts
const MAX_PATH_LENGTH = 4096;
const DROPPABLE_EXTENSIONS = new Set([...MODEL_EXTENSIONS, ...MOTION_EXTENSIONS]);

/**
 * Returns whether `value` is a window coordinate the pet could really have.
 *
 * @param {unknown} value Any value.
 * @return {boolean} True for finite numbers within ±MAX_COORDINATE.
 */
function isCoordinate(value) {
    return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;
}

/**
 * Returns whether `file` looks like a dropped model or motion: an absolute path
 * of bounded length with a model or motion extension.
 *
 * @param {unknown} file Any value.
 * @return {boolean} True when it may be opened.
 */
function isDroppableFile(file) {
    return typeof file === 'string' && file.length > 0 && file.length <= MAX_PATH_LENGTH && path.isAbsolute(file)
            && DROPPABLE_EXTENSIONS.has(path.extname(file).slice(1).toLowerCase());
}

/**
 * Registers the pet's IPC handlers.
 *
 * @param {PetController} controller The app controller.
 */
function registerIpc(controller) {
    const refuse = (channel) => console.warn(`[pet] refused ${channel} from a page that is not the pet`);
    const on = (channel, listener) => ipcMain.on(channel, (event, ...args) => {
        if (controller.petWindow.isPetPage(event)) {
            listener(...args);
        } else {
            refuse(channel);
        }
    });
    const handle = (channel, listener) => ipcMain.handle(channel, (event, ...args) => {
        if (!controller.petWindow.isPetPage(event)) {
            refuse(channel);
            throw new Error('not allowed');
        }
        return listener(...args);
    });

    handle('pet:init', () => controller.buildInitPayload());

    on('pet:set-position', (x, y) => {
        if (isCoordinate(x) && isCoordinate(y)) {
            controller.rememberPosition(x, y);
        }
    });

    on('pet:set-interactive', (isInteractive) => controller.petWindow.applyMouseMode(isInteractive === true));

    on('pet:menu', () => controller.showContextMenu());

    on('pet:save-settings', (patch) => controller.saveRendererSettings(patch));

    on('pet:model-path', (file) => {
        if (isDroppableFile(file)) {
            controller.openDroppedFile(file);
        }
    });

    on('pet:model-status', (status) => controller.handleModelStatus(status));

    on('pet:chat-closed', () => controller.releaseChatFocus());

    on('pet:feelings', (feelings) => controller.handleFeelings(feelings));

    handle('pet:agent-load', () => controller.agentStore.load());

    on('pet:agent-save', (data) => controller.agentStore.save(data));

    // her language-model mind: the service checks the request, consent and keys
    handle('pet:companion-ask', (request) => controller.companion.ask(request));

    on('pet:companion-cancel', (requestId) => {
        if (typeof requestId === 'string') {
            controller.companion.cancel(requestId);
        }
    });
}

module.exports = { registerIpc, isCoordinate, isDroppableFile };
