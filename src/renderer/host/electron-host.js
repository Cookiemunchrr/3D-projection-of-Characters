// Host bridge to the Electron main process, over the preload's narrow API.

/**
 * Returns a host that forwards to the Electron preload bridge.
 *
 * @param {object} api `window.petHost` from electron/preload.cjs.
 * @return {object} The host (see host.js for its methods).
 */
export function createElectronHost(api) {
    return {
        isElectron: true,
        init: () => api.init(),
        setPosition: (x, y) => api.setPosition(Math.round(x), Math.round(y)),
        setInteractive: (isInteractive) => api.setInteractive(isInteractive),
        showMenu: () => api.showMenu(),
        saveSettings: (patch) => api.saveSettings(patch),
        modelStatus: (status) => api.modelStatus(status),
        reportFeelings: (feelings) => api.reportFeelings(feelings),
        chatClosed: () => api.chatClosed(),
        dropFile: (file) => api.dropFile(file),
        onTick: (callback) => api.onTick(callback),
        onCommand: (callback) => api.onCommand(callback),
        loadAgentState: () => api.loadAgentState(),
        saveAgentState: (data) => api.saveAgentState(data),
        askCompanion: (request) => api.askCompanion(request),
        cancelCompanion: (requestId) => api.cancelCompanion(requestId),
        pointerToScreen: (event) => ({ x: event.screenX, y: event.screenY }),
    };
}
