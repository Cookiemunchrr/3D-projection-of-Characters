// The tray / right-click menu. Built fresh each time from the controller's
// state; every item calls back into the controller.
const fs = require('node:fs');
const path = require('node:path');
const { Menu } = require('electron');
const { COMPANION_MINDS, FRAME_RATES, SIZES } = require('../shared/pet-config.cjs');
const { isIdleMotion } = require('./library.cjs');

const ZOOM_STEPS = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.5, 1.75, 2];

/**
 * Returns whether two paths name the same file.
 *
 * @param {string | null} a Path.
 * @param {string | null} b Path.
 * @return {boolean} True when equal once resolved.
 */
function isSamePath(a, b) {
    return Boolean(a) && Boolean(b) && path.resolve(a) === path.resolve(b);
}

/**
 * Returns the "Model" submenu.
 *
 * @param {PetController} controller The app controller.
 * @return {object[]} Menu items.
 */
function buildModelItems(controller) {
    const { settings, library } = controller;
    const models = library.findModels();
    const modelPath = settings.values.modelPath;
    const isBuiltin = !modelPath || !fs.existsSync(modelPath);
    const isListed = models.some((file) => isSamePath(file, modelPath));
    return [
        { label: 'Built-in Silver Wolf', type: 'radio', checked: isBuiltin, click: () => controller.setModel(null) },
        ...models.map((file) => ({
            label: library.modelLabel(file),
            type: 'radio',
            checked: !isBuiltin && isSamePath(file, modelPath),
            click: () => controller.setModel(file),
        })),
        ...(!isBuiltin && !isListed ? [{ label: path.basename(modelPath), type: 'radio', checked: true }] : []),
        { type: 'separator' },
        { label: 'Load model file… (.pmx .vrm .glb)', click: () => controller.pickModel() },
        { label: 'Open models folder', click: () => controller.openFolder(library.userModelDir) },
    ];
}

/**
 * Returns the "Her mind" submenu: who writes her replies, the API key and the
 * agreement to send chats to the chosen provider's address.
 *
 * @param {PetController} controller The app controller.
 * @return {object[]} Menu items.
 */
function buildMindItems(controller) {
    const values = controller.settings.values;
    const hasKey = controller.credentials.hasKey('anthropic');
    const destination = controller.companion.describeDestination();
    return [
        ...Object.entries(COMPANION_MINDS).map(([mind, label]) => ({
            label,
            type: 'radio',
            checked: values.companionMind === mind,
            click: () => controller.setCompanionMind(mind),
        })),
        { type: 'separator' },
        { label: hasKey ? 'Replace Anthropic API key…' : 'Set Anthropic API key…',
            click: () => controller.openKeyEntry() },
        { label: 'Remove Anthropic API key', enabled: hasKey, click: () => controller.removeKey() },
        ...(destination ? [{
            label: `Allow sending chats to ${destination.url}`,
            type: 'checkbox',
            checked: controller.hasCompanionConsent(),
            click: (item) => (item.checked ? controller.askCompanionConsent().then(() => controller.refreshMenu())
                : controller.revokeCompanionConsent()),
        }] : []),
    ];
}

/**
 * Returns the "Do" submenu from the move groups the renderer reported.
 *
 * @param {PetController} controller The app controller.
 * @return {object[]} Menu items.
 */
function buildMoveItems(controller) {
    const items = [];
    controller.moveMenu.forEach((group, index) => {
        if (index > 0) {
            items.push({ type: 'separator' });
        }
        items.push({ label: group.title, enabled: false });
        for (const [name, label] of group.moves) {
            items.push({ label, click: () => controller.send({ type: 'action', name }) });
        }
    });
    if (!items.length) {
        items.push({ label: 'Loading…', enabled: false });
    }
    return items;
}

/**
 * Returns the "Dance" submenu.
 *
 * @param {PetController} controller The app controller.
 * @return {object[]} Menu items.
 */
function buildDanceItems(controller) {
    const { settings, library } = controller;
    const motions = library.findMotions();
    const motionPath = settings.values.motionPath;
    const hasUnlistedMotion = Boolean(motionPath) && fs.existsSync(motionPath)
            && !motions.some((file) => isSamePath(file, motionPath));
    return [
        {
            label: 'Dance now',
            enabled: Boolean(motionPath),
            click: () => controller.send({ type: 'action', name: 'dance' }),
        },
        { type: 'separator' },
        ...motions.map((file) => ({
            label: library.motionLabel(file) + (isIdleMotion(file) ? '  (idle clip)' : ''),
            type: 'radio',
            checked: isSamePath(file, motionPath),
            click: () => controller.playMotion(file),
        })),
        ...(hasUnlistedMotion ? [{
            label: path.basename(motionPath),
            type: 'radio',
            checked: true,
            click: () => controller.playMotion(motionPath),
        }] : []),
        ...(motions.length || motionPath ? [{ type: 'separator' }] : []),
        { label: 'Load motion file… (.vmd)', click: () => controller.pickMotion() },
        { label: 'Open motions folder', click: () => controller.openFolder(library.userMotionDir, 'idle') },
        { label: 'Rescan idle clips', click: () => controller.rescanIdleClips() },
        { type: 'separator' },
        {
            label: 'Play the motion\'s music',
            type: 'checkbox',
            checked: settings.values.motionSound !== false,
            click: controller.toggler('motionSound'),
        },
        {
            label: 'Dance on her own sometimes (silent)',
            type: 'checkbox',
            checked: Boolean(settings.values.autoDance),
            click: controller.toggler('autoDance'),
        },
    ];
}

/**
 * Returns the on/off settings, frame rate and window items.
 *
 * @param {PetController} controller The app controller.
 * @return {object[]} Menu items.
 */
function buildOptionItems(controller) {
    const values = controller.settings.values;
    const checkbox = (label, key, after) => ({
        label,
        type: 'checkbox',
        checked: Boolean(values[key]),
        click: controller.toggler(key, after),
    });
    return [
        checkbox('Wander around', 'wander'),
        checkbox('Speech bubbles', 'chatter'),
        checkbox('Always on top', 'alwaysOnTop', () => controller.petWindow.applyTopmost()),
        checkbox('Click-through (ignore mouse)', 'ghost', () => controller.petWindow.applyMouseMode(false)),
        checkbox('Toon outline', 'outline'),
        checkbox('Hair / cloth physics', 'physics'),
        checkbox('Hologram projection look', 'hologram'),
        {
            label: 'Frame rate',
            submenu: FRAME_RATES.map(([label, fps]) => ({
                label,
                type: 'radio',
                checked: values.fps === fps,
                click: () => controller.setFrameRate(fps),
            })),
        },
    ];
}

/**
 * Returns the whole tray / context menu.
 *
 * @param {PetController} controller The app controller.
 * @return {Electron.Menu} The menu.
 */
function buildPetMenu(controller) {
    const values = controller.settings.values;
    return Menu.buildFromTemplate([
        { label: controller.modelLabel, enabled: false },
        ...(controller.feelings ? [{ label: `Feeling ${controller.feelings}`, enabled: false }] : []),
        { type: 'separator' },
        {
            label: 'Talk to her…',
            // shown for reference only: the global shortcut is registered by the controller
            ...(controller.chatShortcut ? { accelerator: controller.chatShortcut, registerAccelerator: false } : {}),
            click: () => controller.openChat(),
        },
        { label: 'Her mind', submenu: buildMindItems(controller) },
        {
            label: 'Memory',
            submenu: [
                { label: 'Show memory file', click: () => controller.revealMemory() },
                { label: 'Forget everything…', click: () => controller.forgetEverything() },
            ],
        },
        { type: 'separator' },
        { label: 'Model', submenu: buildModelItems(controller) },
        {
            label: 'Size',
            submenu: Object.keys(SIZES).map((name) => ({
                label: name[0].toUpperCase() + name.slice(1),
                type: 'radio',
                checked: values.size === name,
                click: () => controller.setSize(name),
            })),
        },
        {
            label: 'Model zoom',
            submenu: ZOOM_STEPS.map((zoom) => ({
                label: `${Math.round(zoom * 100)}%`,
                type: 'radio',
                checked: Math.abs((values.zoom || 1) - zoom) < 0.01,
                click: () => controller.setZoom(zoom),
            })),
        },
        { label: 'Do', submenu: buildMoveItems(controller) },
        { label: 'Dance (.vmd motion)', submenu: buildDanceItems(controller) },
        { type: 'separator' },
        ...buildOptionItems(controller),
        ...controller.loginItems(),
        { type: 'separator' },
        { label: 'Bring back to this screen', click: () => controller.send({ type: 'reset-position' }) },
        { label: controller.petWindow.isVisible ? 'Hide' : 'Show', click: () => controller.toggleVisible() },
        { label: 'Quit', click: () => controller.quit() },
    ]);
}

module.exports = { buildPetMenu };
