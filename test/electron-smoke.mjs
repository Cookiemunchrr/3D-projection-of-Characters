// Launches the real Electron app (software GL, throwaway profile) and checks
// the pet window comes up, renders, takes commands and swaps models.
//   xvfb-run -a node test/electron-smoke.mjs [screenshot.png] [model file]
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
// PET_EXECUTABLE=<packaged binary> tests a build made with `npm run pack`.
const packaged = process.env.PET_EXECUTABLE;
const app = await electron.launch({
    executablePath: packaged || electronPath,
    args: [...(packaged ? [] : [root]), '--no-sandbox', `--user-data-dir=${profile}`],
    env: { ...process.env, PET_SOFTWARE_GL: '1' },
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

    const info = await app.evaluate(({ BrowserWindow, screen }) => {
        const w = BrowserWindow.getAllWindows()[0];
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
    const before = (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds())).x;
    await page.evaluate(() => window.__pet.brain.act('walk'));
    await page.waitForTimeout(2500);
    const after = (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds())).x;
    check(Math.abs(after - before) > 20, `walking moved the window (${before} → ${after})`);

    // menu command path (main → renderer)
    await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].webContents.send('pet:command', { type: 'action', name: 'game' });
    });
    await page.waitForFunction(() => window.__pet.brain.state === 'game', null, { timeout: 5000 });
    check(true, 'menu action reaches the pet (game)');

    // the chat box's global shortcut (another app — e.g. a running pet — may hold it)
    const isShortcutRegistered = await app.evaluate(({ globalShortcut }) => {
        return globalShortcut.isRegistered('CommandOrControl+Alt+Shift+T');
    });
    console.log(`info chat shortcut registered: ${isShortcutRegistered}`);
    const sendChatToggle = () => app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].webContents.send('pet:command', { type: 'chat', toggle: true });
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

    if (modelFile) {
        await page.evaluate((file) => {
            // same IPC the drag-and-drop path uses
            window.__dropPath = file;
        }, modelFile);
        await app.evaluate(({ ipcMain, BrowserWindow }, file) => {
            ipcMain.emit('pet:model-path', { sender: BrowserWindow.getAllWindows()[0].webContents }, file);
        }, modelFile);
        await page.waitForFunction(() => window.__pet.avatar && window.__pet.avatar.kind !== 'builtin', null,
                { timeout: 120000 });
        const kind = await page.evaluate(() => {
            const { avatar } = window.__pet;
            return `${avatar.kind} / humanoid=${avatar.humanoid}`;
        });
        check(true, `external model loaded through pet:// (${kind})`);
        await page.waitForTimeout(2500);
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
