// Model loading. Each supported format has a loader here, imported lazily so
// the MMD / glTF code (and ammo.js) only loads when such a model is used.
// To support a new format, add an entry to AVATAR_LOADERS whose `load`
// resolves with an Avatar subclass (see avatars/base.js for the contract).
import { ChibiAvatar } from './chibi.js';

/**
 * @typedef {object} ModelSpec
 * @property {string} url Where to load the model from.
 * @property {string} ext File extension, lower case, no dot.
 * @property {string} [name] File name to show.
 */

const AVATAR_LOADERS = [
    {
        extensions: ['pmx', 'pmd'],
        async load(spec) {
            const { loadMMDAvatar } = await import('./mmd/mmd-avatar.js');
            return loadMMDAvatar(spec.url, spec.name);
        },
    },
    {
        extensions: ['vrm', 'glb', 'gltf'],
        async load(spec) {
            const { loadGLTFAvatar } = await import('./gltf.js');
            return loadGLTFAvatar(spec.url, spec.name);
        },
    },
];

/** Every model file extension that can be loaded. */
export const MODEL_EXTENSIONS = AVATAR_LOADERS.flatMap((loader) => loader.extensions);

/**
 * Loads the model described by `spec`, or the built-in stand-in.
 *
 * @param {ModelSpec | null} spec The model; null loads the built-in stand-in.
 * @return {Promise<Avatar>} The avatar.
 * @throws {Error} If the format is not supported (the promise rejects).
 */
export async function loadAvatar(spec) {
    if (!spec) {
        return new ChibiAvatar();
    }
    const extension = (spec.ext || '').toLowerCase();
    const loader = AVATAR_LOADERS.find((candidate) => candidate.extensions.includes(extension));
    if (!loader) {
        throw new Error(`Unsupported model type ".${extension}" (use ${MODEL_EXTENSIONS.join(', ')})`);
    }
    return loader.load(spec);
}
