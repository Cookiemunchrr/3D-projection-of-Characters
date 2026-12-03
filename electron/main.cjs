// Desktop pet — Electron main process entry point.
//
// Wires the parts together and runs the app lifecycle:
//   settings-store.cjs  user settings on disk
//   library.cjs         model / motion discovery and the specs the renderer loads
//   protocol.cjs        the pet:// protocol (bundled renderer + allowed model folders)
//   pet-window.cjs      the transparent always-on-top window
//   pet-controller.cjs  carries out menu, renderer and command-line requests
//   menu.cjs            the tray / right-click menu
//   agent-store.cjs     the agent's memory on disk (agent.json)
//   companion-*.cjs     her language-model mind (providers, requests, consent)
//   credential-store.cjs, key-window.cjs   API keys, encrypted by the OS
//   ipc.cjs             messages from the renderer
//   network-guard.cjs   keeps every page off the network (WebRTC included)
const path = require('node:path');
const { app, globalShortcut, safeStorage, screen, session } = require('electron');
const { AgentStore } = require('./agent-store.cjs');
const { CompanionService } = require('./companion-service.cjs');
const { CredentialStore } = require('./credential-store.cjs');
const { KeyWindow } = require('./key-window.cjs');
const { registerIpc } = require('./ipc.cjs');
const { Library } = require('./library.cjs');
const { guardRendererNetwork } = require('./network-guard.cjs');
const { PetController } = require('./pet-controller.cjs');
const { PetWindow } = require('./pet-window.cjs');
const { registerPetScheme, servePetProtocol } = require('./protocol.cjs');
const { SettingsStore } = require('./settings-store.cjs');

const RENDERER_DIR = path.join(__dirname, '..', 'dist', 'renderer');
const ASSETS_DIR = path.join(__dirname, '..', 'assets');
// Automated runs: keep the window off the screen entirely (it still renders).
const IS_HIDDEN = Boolean(process.env.PET_HIDDEN);

registerPetScheme();
if (process.platform === 'linux') {
    app.commandLine.appendSwitch('enable-transparent-visuals');
}
if (process.env.PET_SOFTWARE_GL) {
    if (process.platform === 'linux') {
        // CI / headless boxes without a GPU: WebGL in software (SwiftShader)
        app.commandLine.appendSwitch('use-angle', 'swiftshader');
        app.commandLine.appendSwitch('enable-unsafe-swiftshader');
        app.commandLine.appendSwitch('ignore-gpu-blocklist');
    } else {
        // macOS builds of Electron (44+) ship only Metal ANGLE: forcing SwiftShader leaves no WebGL at all
        console.warn('[pet] PET_SOFTWARE_GL is only used on Linux; using the GPU');
    }
}

/**
 * Builds the app's parts and shows the pet. Runs once Electron is ready.
 *
 * @return {PetController} The controller.
 */
function startPet() {
    const settings = new SettingsStore(path.join(app.getPath('userData'), 'settings.json'));
    const library = new Library({
        userDataDir: app.getPath('userData'),
        appDir: app.getAppPath(),
        isPackaged: app.isPackaged,
    });
    library.ensureDirs();
    let controller = null;
    const petWindow = new PetWindow({
        settings,
        isHidden: IS_HIDDEN,
        onClosed: () => {
            if (!controller.hasTray) {
                app.quit(); // nothing left to reopen it from
            }
        },
    });
    const agentStore = new AgentStore(path.join(app.getPath('userData'), 'agent.json'));
    const credentials = new CredentialStore({ file: path.join(app.getPath('userData'), 'credentials.json'),
        safeStorage });
    const companion = new CompanionService({ settings, credentials });
    const keyWindow = new KeyWindow({ credentials, onSaved: () => controller.refreshMenu() });
    controller = new PetController({ app, settings, library, petWindow, agentStore, assetsDir: ASSETS_DIR,
        companion, credentials, keyWindow });

    servePetProtocol({ rendererDir: RENDERER_DIR, library });
    registerIpc(controller);
    if (process.platform === 'darwin' && app.dock) {
        app.dock.hide();
    }
    petWindow.create();
    if (!IS_HIDDEN) {
        controller.createTray();
    }
    controller.registerChatShortcut();
    screen.on('display-metrics-changed', () => controller.resendSettings());
    app.on('will-quit', () => globalShortcut.unregisterAll());
    app.on('before-quit', () => {
        companion.cancelAll();
        petWindow.stopTicking();
        settings.flush();
    });
    return controller;
}

if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    let controller = null;
    // Running the app again talks to the pet that is already up:
    //   electron . --do=dance        any move by name (wave, sit, stretch, pray, …)
    //   electron . --model=<file>    switch model      --motion=<file>   dance to a .vmd
    //   electron . --say="hello"     talk to her       --chat            open the chat box
    app.on('second-instance', (_event, argv) => {
        if (controller) {
            controller.handleSecondLaunch(argv);
        }
    });
    app.whenReady().then(async () => {
        try {
            await guardRendererNetwork({ app, session: session.defaultSession });
        } catch (error) {
            // without the guard the pages could reach the network: do not start
            console.error(`[pet] could not close the renderer's network: ${error.message}`);
            app.exit(1);
            return;
        }
        controller = startPet();
    });
    // tray app: closing the window must not quit on any platform
    app.on('window-all-closed', () => {});
}
