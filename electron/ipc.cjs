// IPC between the renderer (through electron/preload.cjs) and the controller.
// Everything arriving here comes from the renderer, so it is checked before use.
const { ipcMain } = require('electron');

/**
 * Registers the pet's IPC handlers.
 *
 * @param {PetController} controller The app controller.
 */
function registerIpc(controller) {
    ipcMain.handle('pet:init', () => controller.buildInitPayload());

    ipcMain.on('pet:set-position', (_event, x, y) => {
        if (controller.petWindow.exists && Number.isFinite(x) && Number.isFinite(y)) {
            controller.rememberPosition(x, y);
        }
    });

    ipcMain.on('pet:set-interactive', (_event, isInteractive) => {
        controller.petWindow.applyMouseMode(Boolean(isInteractive));
    });

    ipcMain.on('pet:menu', () => controller.showContextMenu());

    ipcMain.on('pet:save-settings', (_event, patch) => controller.saveRendererSettings(patch));

    ipcMain.on('pet:model-path', (_event, file) => {
        if (typeof file === 'string' && file) {
            controller.openDroppedFile(file);
        }
    });

    ipcMain.on('pet:model-status', (_event, status) => controller.handleModelStatus(status));

    ipcMain.on('pet:chat-closed', () => controller.releaseChatFocus());

    ipcMain.on('pet:feelings', (_event, feelings) => controller.handleFeelings(feelings));

    ipcMain.handle('pet:agent-load', () => controller.agentStore.load());

    ipcMain.on('pet:agent-save', (_event, data) => controller.agentStore.save(data));
}

module.exports = { registerIpc };
