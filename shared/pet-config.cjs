// Configuration shared by the Electron main process and the renderer, so the
// two sides can never disagree about window sizes, settings or file types.
// CommonJS so Electron can require() it; esbuild bundles it into the renderer.

/** Window height in pixels for each size setting (one body height is a fixed share of it). */
const SIZES = Object.freeze({ small: 190, medium: 270, large: 370, huge: 500 });

/** Window height in body heights: the visible slice of the scene (see scene/stage.js). */
const VIEW_HEIGHT = 1.5;

/** [menu label, frames per second] — 0 draws every display frame. */
const FRAME_RATES = Object.freeze([
    ['30 fps (low power)', 30],
    ['60 fps', 60],
    ['Display refresh rate (smoothest)', 0],
]);

/** Default global shortcut for the chat box (an Electron accelerator; the browser preview matches it too). */
const CHAT_SHORTCUT = 'CommandOrControl+Alt+Shift+T';

/** Every user setting and its default. */
const DEFAULT_SETTINGS = Object.freeze({
    size: 'medium',
    wander: true,
    chatter: true,
    alwaysOnTop: true,
    ghost: false,
    outline: true,
    physics: true,
    hologram: false,
    fps: 60,
    zoom: 1,
    modelPath: null,
    motionPath: null, // .vmd played by "Dance"
    motionSound: true,
    autoDance: false,
    modelHalfWidth: 0, // half the model's width at rest, in body heights
    position: null,
    chatShortcut: CHAT_SHORTCUT, // global key that opens / closes the chat box; '' turns it off
    companionMind: 'scripted', // who writes her replies: a key of COMPANION_MINDS
    ollamaUrl: 'http://127.0.0.1:11434', // Ollama server (needs consent like any provider: it may forward chats)
    ollamaModel: 'llama3.2',
    anthropicModel: 'claude-opus-5-5',
    // destinations ("ollama http://127.0.0.1:11434") the user agreed to send chats to, set only from the menu;
    // replaces the old single `cloudConsent` switch, which is dropped on load (see companion-consent.cjs)
    remoteConsents: [],
});

/** Who can write her replies: offline rules, a model through an Ollama server, or Claude in the cloud. */
const COMPANION_MINDS = Object.freeze({
    scripted: 'Offline (built-in rules)',
    ollama: 'Ollama server (asks before sending)',
    anthropic: 'Claude (Anthropic, cloud)',
});

/** Settings that stay in the main process (paths, window position, provider details, consent). */
const PRIVATE_SETTING_KEYS = Object.freeze(['modelPath', 'modelHalfWidth', 'motionPath', 'position', 'chatShortcut',
    'ollamaUrl', 'ollamaModel', 'anthropicModel', 'remoteConsents']);

const MODEL_EXTENSIONS = Object.freeze(['pmx', 'pmd', 'vrm', 'glb', 'gltf']);
const MOTION_EXTENSIONS = Object.freeze(['vmd']);
const AUDIO_EXTENSIONS = Object.freeze(['wav', 'mp3', 'ogg', 'm4a', 'flac']);
/** Images a model may use as textures (MMD sphere maps: spa / sph). */
const TEXTURE_EXTENSIONS = Object.freeze(['png', 'jpg', 'jpeg', 'bmp', 'tga', 'dds', 'gif', 'webp', 'ktx2', 'tif',
    'tiff', 'spa', 'sph']);
/** Model data files that are not models themselves (glTF buffers). */
const MODEL_DATA_EXTENSIONS = Object.freeze(['bin']);

/** Bounds on what the agent remembers; the renderer and the main process (agent.json) both enforce them. */
const MEMORY_LIMITS = Object.freeze({ episodes: 200, facts: 100, textLength: 500, keyLength: 40 });
/**
 * Who wrote a remembered fact: the offline rules (copied from the user's own
 * words), a language model (its reading of the conversation), or unknown
 * (saved before facts carried their source). Sent along with each fact so a
 * model knows which notes it wrote itself.
 */
const FACT_SOURCES = Object.freeze(['rules', 'model', 'unknown']);
/** agent.json format version. */
const AGENT_SAVE_VERSION = 1;

/** Move ids travel through the menu and the command line; they must match this. */
const MOVE_NAME_PATTERN = /^[a-z]{1,20}$/;

const MIN_WIDTH_FACTOR = 1.3;
const MAX_WIDTH_FACTOR = 3.4;

/**
 * Returns the window size for a size setting, wide enough for the model at
 * rest (wings, big hair, props) and never narrower than the classic 1.3 body
 * heights.
 *
 * @param {string} sizeName A key of SIZES; unknown names use 'medium'.
 * @param {number} halfWidth Half the model's width, in body heights.
 * @param {number} zoom User zoom.
 * @return {{width: number, height: number}} Window size in pixels.
 */
function computeWindowSize(sizeName, halfWidth = 0, zoom = 1) {
    const heightPx = SIZES[sizeName] || SIZES.medium;
    const widthFactor = Math.min(MAX_WIDTH_FACTOR,
            Math.max(MIN_WIDTH_FACTOR, 2 * (Number(halfWidth) || 0) * (zoom || 1) * 1.06 + 0.12));
    return { width: Math.round(heightPx * widthFactor), height: Math.round(heightPx * VIEW_HEIGHT) };
}

module.exports = {
    SIZES,
    VIEW_HEIGHT,
    FRAME_RATES,
    CHAT_SHORTCUT,
    DEFAULT_SETTINGS,
    COMPANION_MINDS,
    PRIVATE_SETTING_KEYS,
    MODEL_EXTENSIONS,
    MOTION_EXTENSIONS,
    AUDIO_EXTENSIONS,
    TEXTURE_EXTENSIONS,
    MODEL_DATA_EXTENSIONS,
    MOVE_NAME_PATTERN,
    MEMORY_LIMITS,
    FACT_SOURCES,
    AGENT_SAVE_VERSION,
    computeWindowSize,
};
