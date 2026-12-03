// Packages the app with @electron/packager from a clean staging folder that
// holds only what the app runs, never the checkout: the git-tracked files of
// an explicit allowlist (SOURCE_PATHS) plus the built renderer. Models,
// motions, music, assistant settings, worktrees, profiles and stray local
// secrets in the checkout, even inside an allowlisted folder, cannot ship.
//   node scripts/pack.mjs [--out <folder>]   (default: release/)
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP_NAME = 'SilverWolfPet';
/** Source the packaged app runs (repo paths); only files committed to git are taken. */
const SOURCE_PATHS = Object.freeze(['electron', 'shared', 'assets', 'LICENSE']);
/** Build output the packaged app runs, copied whole (made by scripts/build.mjs). */
const BUILD_PATHS = Object.freeze(['dist/renderer']);
/** package.json fields the packaged app keeps: no scripts (postinstall), no dependencies. */
const PACKAGE_FIELDS = Object.freeze(['name', 'productName', 'version', 'description', 'main', 'type', 'license']);

/**
 * Returns the value after `--name` on the command line, or `fallback`.
 *
 * @param {string} name Option name without dashes.
 * @param {string} fallback Default.
 * @return {string} The value.
 */
function readOption(name, fallback) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

/**
 * Returns the git-tracked files under `paths`.
 *
 * @param {readonly string[]} paths Repo-relative files or folders.
 * @return {string[]} Repo-relative files.
 * @throws {Error} When git is unavailable: without it tracked files cannot be told from local ones.
 */
function listTrackedFiles(paths) {
    const output = execFileSync('git', ['ls-files', '-z', '--', ...paths], { cwd: root, encoding: 'utf8' });
    return output.split('\0').filter(Boolean);
}

/**
 * Throws when a staged main-process module requires a local file that was not
 * staged (typically a new file not yet tracked by git): the packaged app would
 * stop at start-up with Electron's "App threw an error" dialog.
 *
 * @param {string} stage The staging folder.
 * @param {string[]} files Repo-relative staged files.
 * @return {Promise<void>} Settles once every local require is checked.
 * @throws {Error} Naming each missing file.
 */
async function checkLocalRequires(stage, files) {
    const missing = [];
    for (const file of files.filter((name) => name.endsWith('.cjs'))) {
        const text = await readFile(join(stage, file), 'utf8');
        for (const [, request] of text.matchAll(/require\('(\.{1,2}\/[^']+)'\)/g)) {
            const target = join(dirname(join(stage, file)), request);
            if (!existsSync(target)) {
                missing.push(`${file} needs ${relative(stage, target)}`);
            }
        }
    }
    if (missing.length) {
        throw new Error(`files the app needs are not tracked by git (commit or git add them first):\n  ${
            missing.join('\n  ')}`);
    }
}

/**
 * Copies the runtime allowlist and a trimmed package.json into `stage`.
 *
 * @param {string} stage An empty folder.
 * @return {Promise<string>} The Electron version to package with.
 */
async function stageApp(stage) {
    const sourceFiles = listTrackedFiles(SOURCE_PATHS);
    if (!sourceFiles.includes('electron/main.cjs')) {
        throw new Error('electron/main.cjs is not tracked by git; commit the app before packaging');
    }
    for (const file of sourceFiles) {
        await mkdir(dirname(join(stage, file)), { recursive: true });
        await cp(join(root, file), join(stage, file));
    }
    await checkLocalRequires(stage, sourceFiles);
    for (const relativePath of BUILD_PATHS) {
        await cp(join(root, relativePath), join(stage, relativePath), { recursive: true });
    }
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    const trimmed = Object.fromEntries(PACKAGE_FIELDS.filter((key) => key in manifest)
            .map((key) => [key, manifest[key]]));
    await writeFile(join(stage, 'package.json'), `${JSON.stringify(trimmed, null, 2)}\n`);
    const electronManifest = JSON.parse(await readFile(join(root, 'node_modules/electron/package.json'), 'utf8'));
    return electronManifest.version;
}

const out = resolve(readOption('out', join(root, 'release')));
const stage = await mkdtemp(join(tmpdir(), 'pet-pack-'));
try {
    const electronVersion = await stageApp(stage);
    const appPaths = await packager({
        dir: stage,
        name: APP_NAME,
        out,
        overwrite: true,
        icon: join(root, 'assets/icon'),
        electronVersion,
        prune: false, // the stage has no node_modules: the renderer is bundled, main uses only Electron and Node
        quiet: true,
    });
    for (const appPath of appPaths) {
        console.log(`packaged ${appPath}`);
    }
} finally {
    await rm(stage, { recursive: true, force: true });
}
