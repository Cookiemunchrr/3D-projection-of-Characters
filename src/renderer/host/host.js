// Host bridge: everything the renderer asks of the window it lives in. In
// Electron, `window.petHost` (see electron/preload.cjs) moves the real desktop
// window. In a plain browser a simulated desktop stands in, so the same
// renderer can be previewed and tested without Electron.
//
// Every host has: isElectron, init(), setPosition(x, y), setInteractive(on),
// showMenu(), saveSettings(patch), modelStatus(status), reportFeelings({mood, energy}), chatClosed(),
// dropFile(file),
// onTick(callback), onCommand(callback), pointerToScreen(event), and
// loadAgentState() / saveAgentState(data) for the agent's memory. The Electron
// host also has askCompanion(request) / cancelCompanion(requestId) for her
// language-model mind; the browser preview has none and stays offline.
import { createElectronHost } from './electron-host.js';
import { createWebHost } from './web-host.js';

/**
 * Returns the host bridge for wherever the renderer is running.
 *
 * @return {object} The host.
 */
export function createHost() {
    return window.petHost ? createElectronHost(window.petHost) : createWebHost();
}
