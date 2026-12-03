// Launches the real Electron app (software GL, throwaway profile) and checks
// the pet window comes up, renders, takes commands and swaps models.
//   xvfb-run -a node test/electron-smoke.mjs [screenshot.png] [model file]
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { root } from './harness.mjs';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const electronPath = createRequire(join(root, 'package.json'))('electron');
const [shot, modelFile] = process.argv.slice(2);

const profile = await mkdtemp(join(tmpdir(), 'pet-profile-'));
// start on the built-in pet even when the developer keeps models in models/
await writeFile(join(profile, 'settings.json'), JSON.stringify({ modelPath: '' }));
const OUTSIDE_SENTINEL = 'PET-OUTSIDE-SENTINEL';

/**
 * Returns the pet:// URL of a file, as electron/library.cjs builds it.
 *
 * @param {string} file Absolute path.
 * @return {string} URL.
 */
function petUrl(file) {
    const posix = file.split('\\').join('/').replace(/^\/+/, '');
    return `pet://model/_/${posix.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * Lays out a model folder inside the profile's (allowed) models folder, a
 * sentinel outside it, and ways to reach the sentinel; returns the requests to
 * make and whether each must succeed.
 *
 * @return {Promise<{label: string, url: string, isAllowed: boolean, body?: string}[]>} Cases.
 */
async function plantProtocolFixtures() {
    // the canonical path (on macOS the temp folder /var/… is really /private/var/…)
    const home = await realpath(profile);
    const modelDir = join(home, 'models', 'Test Model');
    const outside = join(home, 'outside');
    await mkdir(join(modelDir, 'Tex', 'Sub'), { recursive: true });
    await mkdir(outside, { recursive: true });
    await writeFile(join(modelDir, 'body.png'), 'TEXTURE-BODY');
    await writeFile(join(modelDir, 'Tex', 'Sub', 'Hair.PNG'), 'TEXTURE-HAIR');
    await writeFile(join(modelDir, '纹理 テクスチャ.png'), 'TEXTURE-UNICODE');
    await writeFile(join(modelDir, 'notes.txt'), OUTSIDE_SENTINEL); // inside the folder, but not a model asset
    await writeFile(join(outside, 'secret.png'), OUTSIDE_SENTINEL);
    const cases = [
        { label: 'a texture', url: petUrl(join(modelDir, 'body.png')), isAllowed: true, body: 'TEXTURE-BODY' },
        { label: 'a nested texture named in another case', url: petUrl(join(modelDir, 'tex', 'sub', 'hair.png')),
            isAllowed: true, body: 'TEXTURE-HAIR' },
        { label: 'a Unicode file name', url: petUrl(join(modelDir, '纹理 テクスチャ.png')), isAllowed: true,
            body: 'TEXTURE-UNICODE' },
        { label: 'a non-asset file in the model folder', url: petUrl(join(modelDir, 'notes.txt')), isAllowed: false },
        { label: 'a file outside every allowed folder', url: petUrl(join(outside, 'secret.png')), isAllowed: false },
        { label: 'traversal out of the model folder', url: `${petUrl(modelDir)}/../../outside/secret.png`,
            isAllowed: false },
        { label: 'encoded traversal', url: `${petUrl(modelDir)}/..%2F..%2Foutside%2Fsecret.png`, isAllowed: false },
        { label: 'an unknown pet:// host', url: 'pet://other/_/secret.png', isAllowed: false },
    ];
    if (home !== profile) {
        cases.push({ label: 'a texture through another name for its folder',
            url: petUrl(join(profile, 'models', 'Test Model', 'body.png')), isAllowed: true, body: 'TEXTURE-BODY' });
    }
    if (process.platform !== 'win32') { // symlinks need extra rights on Windows
        await symlink(outside, join(modelDir, 'escape'));
        await symlink(join(outside, 'secret.png'), join(modelDir, 'leak.png'));
        cases.push(
                { label: 'a symlinked folder leading outside', url: petUrl(join(modelDir, 'escape', 'secret.png')),
                    isAllowed: false },
                { label: 'a symlinked file leading outside', url: petUrl(join(modelDir, 'leak.png')),
                    isAllowed: false });
    }
    return cases;
}

const protocolCases = await plantProtocolFixtures();
// PET_EXECUTABLE=<packaged binary> tests a build made with `npm run pack`.
const packaged = process.env.PET_EXECUTABLE;
const app = await electron.launch({
    executablePath: packaged || electronPath,
    // Chromium's sandbox stays on except on Linux, where CI containers and Ubuntu's
    // AppArmor user-namespace rules stop it from starting
    args: [...(packaged ? [] : [root]), ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
        `--user-data-dir=${profile}`],
    // software WebGL for GPU-less Linux CI; macOS and Windows test machines use their GPU
    env: { ...process.env, ...(process.platform === 'linux' ? { PET_SOFTWARE_GL: '1' } : {}) },
});
let failed = false;
const check = (ok, label) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
    if (!ok) {
        failed = true;
    }
};

try {
    const page = await app.firstWindow();
    page.on('console', (m) => {
        if (m.type() === 'error') {
            console.log('[renderer error]', m.text());
        }
    });
    page.on('pageerror', (e) => {
        console.log('[pageerror]', e.message);
        failed = true;
    });
    await page.waitForFunction(() => window.__pet && window.__pet.avatar, null, { timeout: 60000 });
    check(true, 'window opened and built-in avatar loaded');
    // later checks open other windows, so the pet's window is found by its page, not by position
    await app.evaluate(({ BrowserWindow }) => {
        globalThis.findPet = () => BrowserWindow.getAllWindows()
                .find((w) => w.webContents.getURL().startsWith('pet://app/'));
    });

    const info = await app.evaluate(({ screen }) => {
        const w = globalThis.findPet();
        return { bounds: w.getBounds(), top: w.isAlwaysOnTop(), work: screen.getPrimaryDisplay().workArea };
    });
    // PET_HIDDEN=1 keeps the window off the screen (and so not on top) for unattended runs
    if (!process.env.PET_HIDDEN) {
        check(info.top, 'window is always-on-top');
    }
    const size = `${info.bounds.width}x${info.bounds.height}`;
    check(info.bounds.width === 351 && info.bounds.height === 405, `medium window is 351x405 (got ${size})`);
    check(Math.abs(info.bounds.y + info.bounds.height - (info.work.y + info.work.height)) <= 1,
            'pet stands on the bottom of the work area');

    await page.waitForFunction(() => window.__pet.brain.hasGreeted, null, { timeout: 20000 });
    const [drawn, empty] = await page.evaluate(() => {
        const { stage } = window.__pet;
        return [stage.alphaAt(stage.width / 2, stage.height * 0.72), stage.alphaAt(4, 4)];
    });
    check(empty === 0, `window is transparent away from the pet (alpha ${empty})`);
    check(drawn > 200, `pet pixels are opaque where the body is (alpha ${drawn})`);

    // walking moves the OS window
    const before = (await app.evaluate(() => globalThis.findPet().getBounds())).x;
    await page.evaluate(() => window.__pet.brain.act('walk'));
    await page.waitForTimeout(2500);
    const after = (await app.evaluate(() => globalThis.findPet().getBounds())).x;
    check(Math.abs(after - before) > 20, `walking moved the window (${before} → ${after})`);

    // the renderer is sandboxed, and pet:// serves model assets only from allowed folders
    const isSandboxed = await app.evaluate(() => {
        const preferences = globalThis.findPet().webContents.getLastWebPreferences();
        return preferences.sandbox === true && preferences.contextIsolation === true
                && preferences.nodeIntegration === false;
    });
    check(isSandboxed, 'the renderer runs sandboxed, context-isolated, without Node');
    const responses = await page.evaluate(async (cases) => {
        return Promise.all(cases.map(async ({ url }) => {
            try {
                const response = await fetch(url);
                return { status: response.status, text: await response.text() };
            } catch (error) {
                return { status: 0, text: String(error) };
            }
        }));
    }, protocolCases);
    protocolCases.forEach(({ label, isAllowed, body }, index) => {
        const { status, text } = responses[index];
        const isServed = status === 200 && (body === undefined || text === body);
        const ok = isAllowed ? isServed : status !== 200 && !text.includes(OUTSIDE_SENTINEL);
        check(ok, `pet:// ${isAllowed ? 'serves' : 'refuses'} ${label} (${status})`);
    });

    // menu command path (main → renderer)
    await app.evaluate(() => {
        globalThis.findPet().webContents.send('pet:command', { type: 'action', name: 'game' });
    });
    await page.waitForFunction(() => window.__pet.brain.state === 'game', null, { timeout: 5000 });
    check(true, 'menu action reaches the pet (game)');

    // hiding pauses the page; the dance music must be told at once (the frame loop stops)
    const sendPause = (paused) => app.evaluate((_electron, value) => {
        globalThis.findPet().webContents.send('pet:command', { type: 'pause', paused: value });
    }, paused);
    await sendPause(true);
    await page.waitForFunction(() => window.__pet.app.motions.isSuspended, null, { timeout: 5000 });
    await sendPause(false);
    await page.waitForFunction(() => !window.__pet.app.motions.isSuspended, null, { timeout: 5000 });
    check(true, 'pausing the page (hide) suspends the dance music, and un-pausing resumes it');

    // the chat box's global shortcut (another app — e.g. a running pet — may hold it)
    const isShortcutRegistered = await app.evaluate(({ globalShortcut }) => {
        return globalShortcut.isRegistered('CommandOrControl+Alt+Shift+T');
    });
    console.log(`info chat shortcut registered: ${isShortcutRegistered}`);
    const sendChatToggle = () => app.evaluate(() => {
        globalThis.findPet().webContents.send('pet:command', { type: 'chat', toggle: true });
    });
    await sendChatToggle();
    await page.waitForFunction(() => window.__pet.app.chat.isOpen, null, { timeout: 5000 });
    await sendChatToggle();
    await page.waitForFunction(() => !window.__pet.app.chat.isOpen, null, { timeout: 5000 });
    check(true, 'the chat toggle opens and closes the chat box');

    // the agent's memory is saved to agent.json in the user-data folder
    await page.evaluate(async () => {
        await window.__pet.agent.handleMessage('my name is Kai');
        window.__pet.agent.flush();
    });
    await page.waitForTimeout(500);
    let savedName = null;
    try {
        savedName = JSON.parse(await readFile(join(profile, 'agent.json'), 'utf8')).memory.facts.name.value;
    } catch (error) {
        savedName = `unreadable: ${error.message}`;
    }
    check(savedName === 'Kai', `agent memory is saved to agent.json (${savedName})`);

    // IPC: only the pet's own page may talk to the main process, and only with sane values
    const boundsOf = () => app.evaluate(() => globalThis.findPet().getBounds());
    await sendPause(true); // she stands still, so any movement now came through IPC
    await page.waitForTimeout(300);
    const boundsBefore = await boundsOf();
    const stranger = await app.evaluate(async ({ BrowserWindow }) => {
        // a page that is not the pet, with raw IPC access (as a compromised or injected page would have)
        const rogue = new BrowserWindow({ show: false,
            webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false } });
        await rogue.loadURL('data:text/html,<p>not the pet</p>');
        const result = await rogue.webContents.executeJavaScript(`(async () => {
            const { ipcRenderer } = require('electron');
            ipcRenderer.send('pet:save-settings', { chatter: false });
            ipcRenderer.send('pet:set-position', 5, 5);
            try {
                return JSON.stringify(await ipcRenderer.invoke('pet:agent-load'));
            } catch (error) {
                return 'refused';
            }
        })()`);
        rogue.destroy();
        return result;
    });
    await page.waitForTimeout(1600); // past the settings save delay
    const settingsAfter = JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8'));
    const boundsAfter = await boundsOf();
    check(!String(stranger).includes('Kai'), `another page cannot read her memory (${String(stranger).slice(0, 40)})`);
    check(settingsAfter.chatter !== false && boundsAfter.x === boundsBefore.x && boundsAfter.y === boundsBefore.y,
            'another page cannot change settings or move the window');
    await page.evaluate(() => {
        window.petHost.setPosition(1e12, -1e12);
        window.petHost.setPosition('left', null);
        window.petHost.saveSettings({ chatter: 'no', apiKey: 'PET-KEY-SENTINEL' });
    });
    await page.waitForTimeout(1600);
    const boundsLater = await boundsOf();
    const settingsLater = await readFile(join(profile, 'settings.json'), 'utf8');
    check(boundsLater.x === boundsBefore.x && boundsLater.y === boundsBefore.y,
            `out-of-range positions are ignored (${boundsLater.x}, ${boundsLater.y})`);
    check(!settingsLater.includes('PET-KEY-SENTINEL') && JSON.parse(settingsLater).chatter !== 'no',
            'unknown or mistyped settings from the page are ignored');
    const initSettings = await page.evaluate(() => window.petHost.init().then((init) => JSON.stringify(init)));
    check(!initSettings.includes('PET-KEY-SENTINEL') && !initSettings.includes('modelPath'),
            'what the page starts with holds no private or unknown settings');
    await sendPause(false);

    if (modelFile) {
        const refused = [];
        page.on('response', (response) => {
            if (response.url().startsWith('pet://model/') && response.status() !== 200) {
                refused.push(`${response.status()} ${decodeURIComponent(response.url().split('/').pop())}`);
            }
        });
        await page.evaluate((file) => {
            // same IPC the drag-and-drop path uses
            window.__dropPath = file;
        }, modelFile);
        await app.evaluate(({ ipcMain }, file) => {
            const contents = globalThis.findPet().webContents;
            ipcMain.emit('pet:model-path', { sender: contents, senderFrame: contents.mainFrame }, file);
        }, modelFile);
        await page.waitForFunction(() => window.__pet.avatar && window.__pet.avatar.kind !== 'builtin', null,
                { timeout: 120000 });
        const kind = await page.evaluate(() => {
            const { avatar } = window.__pet;
            return `${avatar.kind} / humanoid=${avatar.humanoid}`;
        });
        check(true, `external model loaded through pet:// (${kind})`);
        await page.waitForTimeout(2500);
        console.log(`info pet:// requests refused while loading it: ${refused.length ? refused.join(', ') : 'none'}`);
    }

    if (shot) {
        await page.evaluate(() => window.__pet.brain.act('idle'));
        await page.waitForTimeout(1500);
        await page.screenshot({ path: shot });
        console.log('wrote', shot);
    }
} catch (err) {
    console.log('FAIL', err.message);
    failed = true;
} finally {
    await app.close();
    await rm(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
