// Release-packaging check: plants harmless sentinel files where local assets,
// assistant settings, worktrees and secrets live in a checkout, packages the
// app for real (scripts/pack.mjs), proves no sentinel reached the package and
// the runtime files did, then launches the packaged app with a throwaway
// profile (test/electron-smoke.mjs) to show the built-in avatar loads.
//   npm run test:pack
import { extractAll } from '@electron/asar';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { root } from './harness.mjs';

const APP_NAME = 'SilverWolfPet';
const MAX_SCAN_BYTES = 8 * 1024 * 1024; // contents of bigger files (Electron's own binaries) are not scanned
const token = `PET-PACK-SENTINEL-${randomBytes(6).toString('hex')}`;
let failed = false;
const check = (ok, label) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
    if (!ok) {
        failed = true;
    }
};

// Sentinels go only where nothing exists yet, so a real file is never touched.
const firstFree = (...candidates) => candidates.find((candidate) => !existsSync(join(root, candidate)));
const sentinelPaths = [
    'models/__pet_sentinel_model/__pet_sentinel.pmx',
    'motions/__pet_sentinel_dance/__pet_sentinel.vmd',
    'motions/__pet_sentinel_dance/__pet_sentinel_song.mp3',
    firstFree('.claude/settings.local.json', '.claude/__pet_sentinel.local.json'),
    '.claude/worktrees/__pet_sentinel/package.json',
    firstFree('.env', '.env.__pet_sentinel'),
    'electron/__pet_sentinel_secret.local.json', // even inside an allowlisted folder: see the check below
].filter(Boolean);

/**
 * Returns every file under `dir`, recursively (symlinks are not followed).
 *
 * @param {string} dir Folder.
 * @return {Promise<string[]>} Absolute paths.
 */
async function listFiles(dir) {
    const files = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...await listFiles(full));
        } else if (entry.isFile()) {
            files.push(full); // symlinks (framework versions in a macOS bundle) point inside the bundle
        }
    }
    return files;
}

/**
 * Returns where the packaged app's resources folder and its executable are.
 *
 * @param {string} out The packager's output folder.
 * @return {Promise<{resourcesDir: string, executable: string}>} Paths.
 */
async function findPackagedApp(out) {
    const [bundle] = (await readdir(out)).filter((name) => name.startsWith(`${APP_NAME}-`));
    const base = join(out, bundle);
    if (process.platform === 'darwin') {
        const contents = join(base, `${APP_NAME}.app`, 'Contents');
        return { resourcesDir: join(contents, 'Resources'), executable: join(contents, 'MacOS', APP_NAME) };
    }
    const executable = join(base, process.platform === 'win32' ? `${APP_NAME}.exe` : APP_NAME);
    return { resourcesDir: join(base, 'resources'), executable };
}

/**
 * Returns a folder holding the packaged app's own files: `app/` as is, or
 * `app.asar` unpacked into `scratch` so its contents can be scanned too.
 *
 * @param {string} resourcesDir The packaged app's resources folder.
 * @param {string} scratch An empty folder to unpack into.
 * @return {string} The folder.
 */
function openAppFiles(resourcesDir, scratch) {
    const archive = join(resourcesDir, 'app.asar');
    if (!existsSync(archive)) {
        return join(resourcesDir, 'app');
    }
    extractAll(archive, scratch);
    return scratch;
}

const out = await mkdtemp(join(tmpdir(), 'pet-pack-out-'));
const unpacked = await mkdtemp(join(tmpdir(), 'pet-pack-app-'));
const planted = [];
try {
    for (const sentinel of sentinelPaths) {
        await mkdir(dirname(join(root, sentinel)), { recursive: true });
        await writeFile(join(root, sentinel), `${token} ${sentinel}\n`);
        planted.push(sentinel);
    }
    const pack = spawnSync(process.execPath, [join(root, 'scripts/pack.mjs'), '--out', out], { stdio: 'inherit' });
    check(pack.status === 0, 'scripts/pack.mjs packages the app');
    if (pack.status !== 0) {
        // nothing was packaged, so there is nothing to inspect (pack.mjs has printed why)
        throw new Error('stopped: there is no packaged app to check');
    }

    const { resourcesDir, executable } = await findPackagedApp(out);
    const appDir = openAppFiles(resourcesDir, unpacked);
    const bundleFiles = [...await listFiles(out), ...(appDir === unpacked ? await listFiles(unpacked) : [])];
    const leakedNames = bundleFiles.filter((file) => basename(file).includes('__pet_sentinel')
            || sentinelPaths.some((sentinel) => file.endsWith(sentinel)));
    const leakedContents = [];
    for (const file of bundleFiles) {
        if ((await stat(file)).size <= MAX_SCAN_BYTES && (await readFile(file)).includes(token)) {
            leakedContents.push(relative(out, file));
        }
    }
    const leaked = [...leakedNames, ...leakedContents];
    const leakNote = leaked.length ? `; leaked: ${leaked}` : '';
    check(leaked.length === 0, `no sentinel reached the package (${bundleFiles.length} files scanned${leakNote})`);

    const appFiles = (await listFiles(appDir)).map((file) => relative(appDir, file).split('\\').join('/'));
    const required = ['package.json', 'electron/main.cjs', 'electron/preload.cjs', 'shared/pet-config.cjs',
        'dist/renderer/index.html', 'dist/renderer/main.js', 'dist/renderer/libs/ammo.wasm.wasm', 'LICENSE'];
    const missing = required.filter((file) => !appFiles.includes(file));
    check(missing.length === 0, `runtime files are packaged${missing.length ? ` (missing ${missing})` : ''}`);
    const allowed = /^(package\.json|LICENSE|electron\/|shared\/|dist\/renderer\/|assets\/)/;
    const unexpected = appFiles.filter((file) => !allowed.test(file));
    check(unexpected.length === 0,
            `nothing outside the runtime allowlist${unexpected.length ? ` (${unexpected})` : ''}`);
    const manifest = JSON.parse(await readFile(join(appDir, 'package.json'), 'utf8'));
    check(!manifest.scripts && !manifest.devDependencies && !manifest.dependencies,
            'packaged package.json has no scripts or dependencies');

    const launch = spawnSync(process.execPath, [join(root, 'test/electron-smoke.mjs')], {
        stdio: 'inherit',
        env: {
            ...process.env,
            PET_EXECUTABLE: executable,
            // an unmapped window does not move on X11: Linux runs it visibly under xvfb (PROGRESS.md)
            ...(process.platform === 'linux' ? {} : { PET_HIDDEN: '1' }),
        },
    });
    check(launch.status === 0, 'the packaged app starts with a fresh profile and loads the built-in avatar');
} catch (error) {
    check(false, `packaging check crashed: ${error.message}`);
} finally {
    for (const sentinel of planted) {
        await rm(join(root, sentinel), { force: true });
    }
    const plantedDirs = ['models/__pet_sentinel_model', 'motions/__pet_sentinel_dance',
        '.claude/worktrees/__pet_sentinel'];
    for (const dir of plantedDirs) {
        await rm(join(root, dir), { recursive: true, force: true });
    }
    await rm(out, { recursive: true, force: true });
    await rm(unpacked, { recursive: true, force: true });
}
console.log(failed ? '\npackaging check failed' : '\npackaging check passed');
process.exit(failed ? 1 : 0);
