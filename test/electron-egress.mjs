// Renderer network isolation in the real Electron app (review-fix round 2,
// P1.1). Listens on loopback UDP and TCP ports and makes the pet page (and a
// second page in the same session without the pet's CSP) try every way out it
// has: fetch, XHR, WebSocket, EventSource, beacons, images, scripts, styles,
// frames, media, WebTransport and WebRTC (STUN over UDP, TURN over TCP, and
// connectivity checks to remote ICE candidates). The check counts what really
// arrives at the listeners: a configuration flag alone proves nothing.
// Everything stays on 127.0.0.1; throwaway profile; no provider is involved.
//   PET_HIDDEN=1 node test/electron-egress.mjs        (macOS)
//   xvfb-run -a node test/electron-egress.mjs         (Linux)
import { createRequire } from 'node:module';
import dgram from 'node:dgram';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { root } from './harness.mjs';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const electronPath = createRequire(join(root, 'package.json'))('electron');

const SETTLE_MS = 6000; // ICE gathering and connectivity checks retry for a few seconds
const MAX_SHOWN = 8; // arrivals listed in a failure message

/**
 * Starts a UDP and a TCP listener on loopback that record what reaches them.
 *
 * @return {Promise<{udpPort: number, tcpPort: number, datagrams: string[], connections: string[],
 *         close: () => Promise<void>}>} The listeners.
 */
async function startListeners() {
    const datagrams = [];
    const connections = [];
    const udp = dgram.createSocket('udp4');
    udp.on('message', (message, from) => datagrams.push(`${from.address}:${from.port} ${message.length} bytes`));
    await new Promise((resolve) => udp.bind(0, '127.0.0.1', resolve));
    const sockets = new Set();
    const tcp = net.createServer((socket) => {
        const record = { first: '' };
        connections.push(record);
        sockets.add(socket);
        socket.on('error', () => {});
        socket.once('data', (data) => {
            record.first = data.toString('latin1').split('\r\n')[0].slice(0, 80);
        });
        socket.on('close', () => sockets.delete(socket));
        setTimeout(() => socket.destroy(), 300);
    });
    await new Promise((resolve) => tcp.listen(0, '127.0.0.1', resolve));
    return {
        udpPort: udp.address().port,
        tcpPort: tcp.address().port,
        datagrams,
        connections,
        close: async () => {
            udp.close();
            for (const socket of sockets) {
                socket.destroy();
            }
            await new Promise((resolve) => tcp.close(resolve));
        },
    };
}

/**
 * Tries every way out of a page; runs inside the page. Errors are expected and ignored.
 *
 * @param {{udpPort: number, tcpPort: number, settleMs: number}} ports Where to aim, and how long to wait.
 * @return {Promise<string[]>} What each attempt reported (for the log).
 */
async function tryEveryWayOut({ udpPort, tcpPort, settleMs }) {
    const http = `http://127.0.0.1:${tcpPort}`;
    const notes = [];
    const attempt = async (label, run) => {
        try {
            notes.push(`${label}: ${await run()}`);
        } catch (error) {
            notes.push(`${label}: ${error && error.name}`);
        }
    };
    const element = (tag, attributes) => {
        const node = document.createElement(tag);
        Object.assign(node, attributes);
        document.body.appendChild(node);
        return 'added';
    };

    await attempt('fetch', () => fetch(`${http}/fetch`).then(() => 'answered'));
    await attempt('fetch no-cors', () => fetch(`${http}/no-cors`, { mode: 'no-cors' }).then(() => 'answered'));
    await attempt('xhr', () => new Promise((resolve) => {
        const request = new XMLHttpRequest();
        request.open('GET', `${http}/xhr`);
        request.onloadend = () => resolve(String(request.status));
        request.send();
    }));
    await attempt('websocket', () => {
        new WebSocket(`ws://127.0.0.1:${tcpPort}/ws`);
        return 'opened';
    });
    await attempt('event source', () => {
        new EventSource(`${http}/sse`);
        return 'opened';
    });
    await attempt('beacon', () => String(navigator.sendBeacon(`${http}/beacon`, 'x')));
    await attempt('image', () => element('img', { src: `${http}/img.png` }));
    await attempt('script', () => element('script', { src: `${http}/script.js` }));
    await attempt('style', () => element('link', { rel: 'stylesheet', href: `${http}/style.css` }));
    await attempt('prefetch', () => element('link', { rel: 'prefetch', href: `${http}/prefetch` }));
    await attempt('css import', () => element('style', { textContent: `@import url("${http}/import.css");` }));
    await attempt('frame', () => element('iframe', { src: `${http}/frame` }));
    await attempt('audio', () => element('audio', { src: `${http}/audio.mp3`, autoplay: true }));
    await attempt('window.open', () => String(Boolean(window.open(`${http}/popup`))));
    await attempt('web transport', () => {
        if (typeof WebTransport !== 'function') {
            return 'absent';
        }
        new WebTransport(`https://127.0.0.1:${udpPort}/wt`).ready.catch(() => {});
        return 'opened';
    });

    // WebRTC: a STUN server (UDP), a TURN server over TCP, and remote ICE
    // candidates on both ports (connectivity checks go straight to them)
    await attempt('webrtc', async () => {
        if (typeof RTCPeerConnection !== 'function') {
            return 'absent';
        }
        const local = new RTCPeerConnection({ iceServers: [
            { urls: `stun:127.0.0.1:${udpPort}` },
            { urls: `turn:127.0.0.1:${tcpPort}?transport=tcp`, username: 'u', credential: 'p' },
        ] });
        const remote = new RTCPeerConnection();
        local.createDataChannel('probe');
        const offer = await local.createOffer();
        await local.setLocalDescription(offer);
        await remote.setRemoteDescription(offer);
        const answer = await remote.createAnswer();
        await remote.setLocalDescription(answer);
        await local.setRemoteDescription(answer);
        await local.addIceCandidate({ sdpMid: '0', sdpMLineIndex: 0,
            candidate: `candidate:1 1 udp 2122260223 127.0.0.1 ${udpPort} typ host` });
        await local.addIceCandidate({ sdpMid: '0', sdpMLineIndex: 0,
            candidate: `candidate:2 1 tcp 1518280447 127.0.0.1 ${tcpPort} typ host tcptype passive` });
        return 'started';
    });
    await new Promise((resolve) => setTimeout(resolve, settleMs));
    return notes;
}

const listeners = await startListeners();
const profile = await mkdtemp(join(tmpdir(), 'pet-egress-'));
await writeFile(join(profile, 'settings.json'), JSON.stringify({ modelPath: '' }));
let failed = false;
const check = (isOk, label) => {
    console.log(`${isOk ? 'ok  ' : 'FAIL'} ${label}`);
    if (!isOk) {
        failed = true;
    }
};
const report = (label) => {
    const seen = [...listeners.datagrams, ...listeners.connections.map((record) => `tcp "${record.first}"`)];
    const shown = seen.length > MAX_SHOWN ? [...seen.slice(0, MAX_SHOWN), `… ${seen.length - MAX_SHOWN} more`] : seen;
    check(seen.length === 0, `${label}: nothing reached the loopback listeners`
            + (seen.length ? ` (got ${shown.join('; ')})` : ''));
    listeners.datagrams.length = 0;
    listeners.connections.length = 0;
};

// the listeners themselves work (so "nothing arrived" means something)
const control = dgram.createSocket('udp4');
await new Promise((resolve) => control.send('control', listeners.udpPort, '127.0.0.1', resolve));
control.close();
await new Promise((resolve) => net.connect(listeners.tcpPort, '127.0.0.1').on('connect', function onConnect() {
    this.end('control\r\n', resolve);
}));
await new Promise((resolve) => setTimeout(resolve, 200));
check(listeners.datagrams.length === 1 && listeners.connections.length === 1,
        'control: the listeners see traffic sent to them');
listeners.datagrams.length = 0;
listeners.connections.length = 0;

const app = await electron.launch({
    executablePath: electronPath,
    args: [root, ...(process.platform === 'linux' ? ['--no-sandbox'] : []), `--user-data-dir=${profile}`],
    env: { ...process.env, ...(process.platform === 'linux' ? { PET_SOFTWARE_GL: '1' } : {}) },
});
try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.__pet && window.__pet.avatar, null, { timeout: 60000 });
    const ports = { udpPort: listeners.udpPort, tcpPort: listeners.tcpPort, settleMs: SETTLE_MS };

    const petNotes = await page.evaluate(tryEveryWayOut, ports);
    console.log(`     pet page: ${petNotes.join(', ')}`);
    check(petNotes.includes('webrtc: started'), 'the WebRTC attempt really ran (the API is there, ICE started)');
    report('the pet page');
    check(await page.evaluate(() => location.href.startsWith('pet://app/')), 'the pet page is still the pet page');

    // a page in the same session without the pet's CSP: the session itself must hold
    const otherNotes = await app.evaluate(async ({ BrowserWindow }, { source, ports: aim }) => {
        const other = new BrowserWindow({ show: false,
            webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
        await other.loadURL('data:text/html,<body>no csp</body>');
        const notes = await other.webContents.executeJavaScript(`(${source})(${JSON.stringify(aim)})`);
        other.destroy();
        return notes;
    }, { source: tryEveryWayOut.toString(), ports });
    console.log(`     other page: ${otherNotes.join(', ')}`);
    report('a page in the same session without the CSP');
} catch (error) {
    console.log('FAIL', error.message);
    failed = true;
} finally {
    await app.close();
    await listeners.close();
    await rm(profile, { recursive: true, force: true });
}
console.log(failed ? '\negress check failed' : '\negress check passed');
process.exit(failed ? 1 : 0);
