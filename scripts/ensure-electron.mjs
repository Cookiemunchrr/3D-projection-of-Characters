// Makes sure the Electron binary is actually unpacked.
//
// Electron's own install script unpacks its download with extract-zip, which on
// recent Node versions (seen on Node 26) exits half-way without an error and
// leaves node_modules/electron unusable ("Electron failed to install
// correctly"). Newer npm versions may also skip dependency install scripts
// altogether. This runs after `npm install` and before `npm start`: if the
// install is incomplete it fetches the archive through Electron's own
// downloader (cached, checksum-verified) and unpacks it with the operating
// system's unzip tool instead.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

let electronDir;
try {
    electronDir = path.dirname(require.resolve('electron/package.json'));
} catch {
    // not installed (e.g. `npm install --omit=dev`): nothing to repair
    process.exit(0);
}

const { version } = require('electron/package.json');
const platform = process.env.npm_config_platform || process.platform;
const arch = process.env.npm_config_arch || process.arch;
const binary = {
    darwin: 'Electron.app/Contents/MacOS/Electron',
    mas: 'Electron.app/Contents/MacOS/Electron',
    win32: 'electron.exe',
}[platform] || 'electron';
const dist = path.join(electronDir, 'dist');
const pathFile = path.join(electronDir, 'path.txt');

function installed() {
    try {
        return fs.readFileSync(pathFile, 'utf8') === binary
      && fs.readFileSync(path.join(dist, 'version'), 'utf8').trim().replace(/^v/, '') === version
      && fs.existsSync(path.join(dist, binary));
    } catch {
        return false;
    }
}

if (installed() || process.env.ELECTRON_SKIP_BINARY_DOWNLOAD) {
    process.exit(0);
}

console.log(`[pet] Electron ${version} is not unpacked — repairing the install…`);
try {
    const { downloadArtifact } = createRequire(path.join(electronDir, 'package.json'))('@electron/get');
    const zip = await downloadArtifact({
        version,
        artifactName: 'electron',
        platform,
        arch,
        checksums: require('electron/checksums.json'),
    });

    fs.rmSync(dist, { recursive: true, force: true });
    fs.mkdirSync(dist, { recursive: true });
    const run = (command, args) => spawnSync(command, args, { stdio: 'inherit' }).status === 0;
    const unpacked = process.platform === 'darwin'
        ? run('ditto', ['-x', '-k', zip, dist]) // keeps the app bundle's symlinks
        : process.platform === 'win32'
            ? run('tar', ['-xf', zip, '-C', dist]) // bsdtar ships with Windows 10+
            : run('unzip', ['-q', '-o', zip, '-d', dist]);
    if (!unpacked || !fs.existsSync(path.join(dist, binary))) {
        throw new Error(`could not unpack ${zip}`);
    }

    fs.writeFileSync(pathFile, binary);
    if (!installed()) {
        throw new Error('the unpacked archive is not the expected Electron build');
    }
    console.log('[pet] Electron is ready.');
} catch (err) {
    console.error(`[pet] Could not repair Electron: ${err.message}`);
    console.error('      Delete node_modules/electron and run `npm install` again, or use Node 20 / 22.');
    process.exit(1);
}
