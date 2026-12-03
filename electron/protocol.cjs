// The pet:// protocol the renderer loads everything through:
//   pet://app/…            the bundled renderer (dist/renderer)
//   pet://model/_/<path>   a model, texture or motion inside an allowed folder
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { net, protocol } = require('electron');
const { canonicalPath, isInsideDir } = require('./library.cjs');

/**
 * Registers pet:// as a privileged scheme. Must run before the app is ready.
 */
function registerPetScheme() {
    protocol.registerSchemesAsPrivileged([{
        scheme: 'pet',
        privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
    }]);
}

/**
 * Returns `file` with each path component matched case-insensitively when the
 * exact path does not exist: MMD files reference textures with backslashes
 * and inconsistent case. Null when nothing matches.
 *
 * @param {string} file Absolute path.
 * @return {string | null} An existing path.
 */
function resolveLoosely(file) {
    if (fs.existsSync(file)) {
        return file;
    }
    const parts = file.split(path.sep);
    let current = parts.shift() || path.sep;
    if (current === '') {
        current = path.sep;
    }
    for (const part of parts) {
        if (!part) {
            continue;
        }
        const exact = path.join(current, part);
        if (fs.existsSync(exact)) {
            current = exact;
            continue;
        }
        let match = null;
        try {
            match = fs.readdirSync(current).find((name) => name.toLowerCase() === part.toLowerCase());
        } catch {
            // unreadable folder
        }
        if (!match) {
            return null;
        }
        current = path.join(current, match);
    }
    return current;
}

/**
 * Returns the local file a pet:// request maps to, or a Response to send
 * instead. Every check runs on the canonical target (symlinks followed), so a
 * link inside an allowed folder cannot reach outside it.
 *
 * @param {URL} url The request URL.
 * @param {string} rendererDir The bundled renderer folder.
 * @param {Library} library The model / motion library (decides what may be served).
 * @return {string | Response | null} File path, an error response, or null when unknown.
 */
function resolveRequest(url, rendererDir, library) {
    const forbidden = new Response('forbidden', { status: 403 });
    const pathname = decodeURIComponent(url.pathname).replace(/\\/g, '/');
    if (url.host === 'app') {
        const file = canonicalPath(path.join(rendererDir, path.normalize(pathname)));
        const root = canonicalPath(rendererDir);
        return file && root && isInsideDir(file, root) ? file : forbidden;
    }
    if (url.host === 'model') {
        const rest = pathname.replace(/^\/_\//, '');
        const requested = path.resolve(/^[A-Za-z]:\//.test(rest) ? rest : `/${rest}`);
        const found = resolveLoosely(requested);
        // not found and not allowed answer alike, so the renderer cannot probe the disk
        return (found && library.resolveServable(found)) || forbidden;
    }
    return null;
}

/**
 * Serves pet:// requests. Call once the app is ready.
 *
 * @param {{rendererDir: string, library: Library}} options Where the renderer is, and the library.
 */
function servePetProtocol({ rendererDir, library }) {
    protocol.handle('pet', async (request) => {
        try {
            const file = resolveRequest(new URL(request.url), rendererDir, library);
            if (file instanceof Response) {
                return file;
            }
            if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
                return new Response('not found', { status: 404 });
            }
            return net.fetch(pathToFileURL(file).toString());
        } catch (error) {
            return new Response(String(error), { status: 500 });
        }
    });
}

module.exports = { registerPetScheme, servePetProtocol };
