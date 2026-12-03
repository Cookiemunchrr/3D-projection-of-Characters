// The model and motion library: where files are looked for, how they are
// listed in the menu, and the specs the renderer loads them from. Every folder
// a spec points into is remembered so the pet:// protocol serves only those,
// and from them only model assets (models, textures, motions, audio).
const fs = require('node:fs');
const path = require('node:path');
const {
    AUDIO_EXTENSIONS, MODEL_DATA_EXTENSIONS, MODEL_EXTENSIONS, MOTION_EXTENSIONS, TEXTURE_EXTENSIONS,
} = require('../shared/pet-config.cjs');

/** File types pet:// may serve: a model folder can sit next to unrelated personal files. */
const SERVABLE_EXTENSIONS = new Set([...MODEL_EXTENSIONS, ...MODEL_DATA_EXTENSIONS, ...TEXTURE_EXTENSIONS,
    ...MOTION_EXTENSIONS, ...AUDIO_EXTENSIONS]);

const MAX_SCAN_DEPTH = 3;

/**
 * Returns the lower-case extension of `file`, without the dot.
 *
 * @param {string} file File path or name.
 * @return {string} Extension.
 */
function extensionOf(file) {
    return path.extname(file).slice(1).toLowerCase();
}

/**
 * Returns whether `file` is a model the pet can load.
 *
 * @param {string} file File path.
 * @return {boolean} True for .pmx / .pmd / .vrm / .glb / .gltf.
 */
function isModelFile(file) {
    return MODEL_EXTENSIONS.includes(extensionOf(file));
}

/**
 * Returns whether `file` is a motion the pet can play.
 *
 * @param {string} file File path.
 * @return {boolean} True for .vmd.
 */
function isMotionFile(file) {
    return MOTION_EXTENSIONS.includes(extensionOf(file));
}

/**
 * Returns whether a motion is an idle clip: kept in a folder called "idle", or
 * named like one. Those are played on her own between other things rather
 * than picked as dances.
 *
 * @param {string} file Motion path.
 * @return {boolean} True for idle clips.
 */
function isIdleMotion(file) {
    const parts = path.resolve(file).split(path.sep).map((part) => part.toLowerCase());
    const name = parts.pop();
    return parts.includes('idle') || /idle|待機|待机|standby/.test(name);
}

/**
 * Returns whether `file` is inside (or is) `dir`.
 *
 * @param {string} file Absolute path.
 * @param {string} dir Absolute folder.
 * @return {boolean} True when inside.
 */
function isInsideDir(file, dir) {
    const relative = path.relative(dir, file);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Returns the canonical form of `file` (symlinks followed, the real case of
 * every name), or null when it does not exist.
 *
 * @param {string} file Absolute path.
 * @return {string | null} Canonical path.
 */
function canonicalPath(file) {
    try {
        return fs.realpathSync.native(file);
    } catch {
        return null;
    }
}

/**
 * Returns every file under `dirs` (a few levels deep) accepted by `accept`,
 * sorted by file name.
 *
 * @param {string[]} dirs Folders to scan.
 * @param {(name: string) => boolean} accept File-name filter.
 * @return {string[]} Absolute paths.
 */
function scanFiles(dirs, accept) {
    const found = [];
    const walk = (dir, depth) => {
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory() && depth < MAX_SCAN_DEPTH) {
                walk(full, depth + 1);
            } else if (entry.isFile() && accept(entry.name)) {
                found.push(full);
            }
        }
    };
    for (const dir of dirs) {
        walk(dir, 0);
    }
    return found.sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
}

/**
 * Model and motion discovery for one app install.
 */
class Library {
    /**
     * Creates the library.
     *
     * @param {{userDataDir: string, appDir: string, isPackaged: boolean}} where The app's user-data folder,
     *         its source folder, and whether it runs packaged (then the source folders are not scanned).
     */
    constructor({ userDataDir, appDir, isPackaged }) {
        this.#modelDirs = [path.join(userDataDir, 'models')];
        this.#motionDirs = [path.join(userDataDir, 'motions')];
        if (!isPackaged) {
            this.#modelDirs.unshift(path.join(appDir, 'models'));
            this.#motionDirs.unshift(path.join(appDir, 'motions'));
        }
        /** Folders the pet:// protocol may serve files from. */
        this.allowedRoots = new Set([...this.#modelDirs, ...this.#motionDirs]);
    }

    #modelDirs;
    #motionDirs;

    /** The folder "Open models folder" opens. */
    get userModelDir() {
        return this.#modelDirs[0];
    }

    /** The folder "Open motions folder" opens. */
    get userMotionDir() {
        return this.#motionDirs[0];
    }

    /** Creates the library folders where possible (a read-only install skips it). */
    ensureDirs() {
        for (const dir of [...this.#modelDirs, ...this.#motionDirs]) {
            try {
                fs.mkdirSync(dir, { recursive: true });
            } catch {
                // read-only install
            }
        }
    }

    /**
     * Returns every model in the model folders.
     *
     * @return {string[]} Paths.
     */
    findModels() {
        return scanFiles(this.#modelDirs, isModelFile);
    }

    /**
     * Returns every motion in the motion folders and next to the models.
     *
     * @return {string[]} Paths.
     */
    findMotions() {
        return scanFiles([...this.#motionDirs, ...this.#modelDirs], isMotionFile);
    }

    /**
     * Returns the idle clips of the library as specs.
     *
     * @return {object[]} Motion specs without soundtracks.
     */
    findIdleMotionSpecs() {
        return this.findMotions().filter(isIdleMotion).map((file) => ({ ...this.motionSpec(file), audio: null }));
    }

    /**
     * Returns "Folder/model.pmx": downloads tend to name the folder after the
     * character and the file something generic, so the folder tells them apart.
     *
     * @param {string} file Model path.
     * @return {string} Menu label.
     */
    modelLabel(file) {
        return this.#labelWithin(file, this.#modelDirs);
    }

    /**
     * Returns the menu label of a motion ("Folder/motion.vmd").
     *
     * @param {string} file Motion path.
     * @return {string} Menu label.
     */
    motionLabel(file) {
        return this.#labelWithin(file, [...this.#motionDirs, ...this.#modelDirs]);
    }

    #labelWithin(file, dirs) {
        for (const dir of dirs) {
            const relative = path.relative(dir, file);
            if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
                return relative.split(path.sep).slice(-2).join('/');
            }
        }
        return path.basename(file);
    }

    /**
     * Returns the pet:// URL of a local file.
     *
     * @param {string} file Absolute path.
     * @return {string} URL the renderer can fetch.
     */
    fileUrl(file) {
        const posix = path.resolve(file).split(path.sep).join('/').replace(/^\/+/, '');
        return `pet://model/_/${posix.split('/').map(encodeURIComponent).join('/')}`;
    }

    /**
     * Returns the spec the renderer loads a model from, and allows its folder.
     *
     * @param {string | null} file Model path; null for the built-in model.
     * @return {{url: string, ext: string, name: string} | null} The spec.
     */
    modelSpec(file) {
        if (!file) {
            return null;
        }
        this.allowedRoots.add(path.dirname(path.resolve(file)));
        return { url: this.fileUrl(file), ext: extensionOf(file), name: path.basename(file) };
    }

    /**
     * Returns the spec of a motion (with its soundtrack), and allows its folder.
     *
     * @param {string | null} file Motion path.
     * @return {{url: string, ext: string, name: string, audio: string | null} | null} The spec.
     */
    motionSpec(file) {
        if (!file) {
            return null;
        }
        this.allowedRoots.add(path.dirname(path.resolve(file)));
        const audio = this.#findSoundtrack(file);
        return { url: this.fileUrl(file), ext: 'vmd', name: path.basename(file),
            audio: audio ? this.fileUrl(audio) : null };
    }

    // The soundtrack is whatever audio file sits next to the motion (same name wins).
    #findSoundtrack(file) {
        let names;
        try {
            names = fs.readdirSync(path.dirname(file));
        } catch {
            return null;
        }
        const audioNames = names.filter((name) => AUDIO_EXTENSIONS.includes(extensionOf(name)));
        if (!audioNames.length) {
            return null;
        }
        const stem = path.basename(file, path.extname(file)).toLowerCase();
        const sameName = audioNames.find((name) => path.basename(name, path.extname(name)).toLowerCase() === stem);
        return path.join(path.dirname(file), sameName || audioNames.sort()[0]);
    }

    /**
     * Returns the file pet:// may serve for `file`: its canonical path when
     * that is a model asset inside an allowed folder (both compared after
     * following symlinks), else null. A symlink out of an allowed folder, or
     * a renamed non-asset, is refused.
     *
     * @param {string} file Absolute path of an existing file.
     * @return {string | null} The canonical path to serve.
     */
    resolveServable(file) {
        const real = canonicalPath(file);
        if (!real || !SERVABLE_EXTENSIONS.has(extensionOf(file)) || !SERVABLE_EXTENSIONS.has(extensionOf(real))) {
            return null;
        }
        let isFile = false;
        try {
            isFile = fs.statSync(real).isFile();
        } catch {
            return null;
        }
        const roots = [...this.allowedRoots].map(canonicalPath).filter(Boolean);
        return isFile && roots.some((root) => isInsideDir(real, root)) ? real : null;
    }
}

module.exports = { Library, canonicalPath, isIdleMotion, isInsideDir, isModelFile, isMotionFile };
