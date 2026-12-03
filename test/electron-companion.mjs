// The companion flow in the real Electron app (review-fix P3), against a fake
// Ollama server on this machine: she sends a chat through the main process,
// answers in a speech bubble, remembers what she was told, and another page
// cannot use the companion channel. Throwaway profile; no real provider, key
// or keychain is touched. Ollama needs no key; the profile carries the user's
// agreement for the fake server's address only (consent is per destination).
//   PET_HIDDEN=1 node test/electron-companion.mjs        (macOS)
//   xvfb-run -a node test/electron-companion.mjs         (Linux)
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { root } from './harness.mjs';
import { startFakeProvider } from './support/fake-provider-server.mjs';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const electronPath = createRequire(join(root, 'package.json'))('electron');

const REPLY = 'Hello from a fake model, Kai!';
const provider = await startFakeProvider();
provider.setDefaultReply({ text: JSON.stringify({ say: REPLY, express: 'greet',
    remember: [{ key: 'name', value: 'Kai' }] }) });
const profile = await mkdtemp(join(tmpdir(), 'pet-companion-'));
await writeFile(join(profile, 'settings.json'), JSON.stringify({
    modelPath: '', companionMind: 'ollama', ollamaUrl: provider.url, ollamaModel: 'fake-model',
    remoteConsents: [`ollama ${provider.url}`],
}));

const app = await electron.launch({
    executablePath: electronPath,
    args: [root, ...(process.platform === 'linux' ? ['--no-sandbox'] : []), `--user-data-dir=${profile}`],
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
    page.on('pageerror', (error) => {
        console.log('[pageerror]', error.message);
        failed = true;
    });
    await page.waitForFunction(() => window.__pet && window.__pet.avatar, null, { timeout: 60000 });
    const mindName = await page.evaluate(() => window.__pet.agent.mind.name);
    check(mindName === 'remote', `the "ollama" setting gives her the language-model mind (${mindName})`);
    const isBlocked = await page.evaluate((url) => fetch(`${url}/api/chat`, { method: 'POST', body: '{}' })
            .then(() => false, () => true), provider.url);
    check(isBlocked && provider.requests.length === 0,
            'the pet page cannot reach the provider itself (CSP); only the main process can');

    await page.evaluate(() => {
        window.__pet.brain.enter('idle');
        window.__pet.agent.handleMessage('hi, my name is Kai');
    });
    await page.waitForFunction((reply) => document.getElementById('bubble').textContent === reply, REPLY,
            { timeout: 15000 });
    check(true, 'she answers with the provider\'s line in her speech bubble');

    const [request] = provider.requests;
    check(Boolean(request) && request.path === '/api/chat' && request.body.model === 'fake-model',
            'the main process sent the chat to the configured Ollama server');
    const sent = JSON.stringify(request ? request.body : {});
    check(sent.includes('hi, my name is Kai') && !sent.includes('function'),
            'the request holds the message and plain data only');

    await page.evaluate(() => window.__pet.agent.flush());
    await page.waitForTimeout(500);
    const saved = JSON.parse(await readFile(join(profile, 'agent.json'), 'utf8'));
    check(saved.memory.facts.name && saved.memory.facts.name.value === 'Kai',
            'what the model asked her to remember is saved');

    const refused = await app.evaluate(async ({ BrowserWindow }) => {
        const rogue = new BrowserWindow({ show: false,
            webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false } });
        await rogue.loadURL('data:text/html,<p>rogue</p>');
        const outcome = await rogue.webContents.executeJavaScript(`require('electron').ipcRenderer
            .invoke('pet:companion-ask', { requestId: 'rogue', message: 'leak', context: {} })
            .then(() => 'answered', () => 'refused')`);
        rogue.destroy();
        return outcome;
    });
    check(refused === 'refused' && provider.requests.length === 1, 'another page cannot use the companion channel');
} catch (error) {
    console.log('FAIL', error.message);
    failed = true;
} finally {
    await app.close();
    await provider.close();
    await rm(profile, { recursive: true, force: true });
}
console.log(failed ? '\ncompanion check failed' : '\ncompanion check passed');
process.exit(failed ? 1 : 0);
