// Keeps every page the app shows off the network. The pet page needs nothing
// but pet:// (and data: / blob: it makes itself); chats go through the main
// process, which holds the keys and asks for consent. The page's CSP stops
// fetch and friends, but not WebRTC, which opens its own UDP and TCP sockets
// (STUN, TURN, ICE checks) outside both the CSP and webRequest. So the whole
// session is closed, in layers, and test/electron-egress.mjs checks what
// actually arrives at loopback listeners:
//   1. WebRTC may not use UDP except through a proxy (no proxy speaks UDP);
//   2. every proxied connection — HTTP(S), WebSocket and WebRTC's TCP — goes
//      to a proxy owned by this process that closes it unanswered, loopback
//      included (Chromium skips the proxy for loopback unless told not to);
//   3. any http(s) / ws(s) request that still reaches the network stack is
//      cancelled, and every permission request is refused.
// The main process's own requests (Node's fetch) do not use the session and are
// not affected.
const net = require('node:net');

const LOOPBACK = '127.0.0.1';
const WEBRTC_POLICY = 'disable_non_proxied_udp';
const NETWORK_URLS = ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'];

/**
 * Starts a TCP server on loopback that closes every connection at once: the
 * proxy every page's traffic is sent to.
 *
 * @return {Promise<net.Server>} The listening server.
 */
function startRefusingProxy() {
    const server = net.createServer((socket) => socket.destroy());
    server.on('error', (error) => console.warn(`[pet] refusing proxy: ${error.message}`));
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, LOOPBACK, () => {
            server.off('error', reject);
            server.unref(); // never keeps the app alive
            resolve(server);
        });
    });
}

/**
 * Applies the WebRTC policy to one page.
 *
 * @param {Electron.WebContents} contents The page.
 */
function guardWebContents(contents) {
    contents.setWebRTCIPHandlingPolicy(WEBRTC_POLICY);
}

/**
 * Closes the network to every page in `session`, now and for pages created
 * later. Call once the app is ready and before any window loads.
 *
 * @param {{app: Electron.App, session: Electron.Session}} parts The app and the session the windows use.
 * @return {Promise<{proxyPort: number, close: () => void}>} The proxy port (for tests) and a way to stop it.
 */
async function guardRendererNetwork({ app, session }) {
    const proxy = await startRefusingProxy();
    const proxyPort = proxy.address().port;
    await session.setProxy({ mode: 'fixed_servers', proxyRules: `http://${LOOPBACK}:${proxyPort}`,
        proxyBypassRules: '<-loopback>' });
    session.webRequest.onBeforeRequest({ urls: NETWORK_URLS }, (details, respond) => respond({ cancel: true }));
    session.setPermissionRequestHandler((contents, permission, respond) => respond(false));
    session.setPermissionCheckHandler(() => false);
    app.on('web-contents-created', (event, contents) => guardWebContents(contents));
    return { proxyPort, close: () => proxy.close() };
}

module.exports = { guardRendererNetwork, guardWebContents, WEBRTC_POLICY };
