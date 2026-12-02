// Shared test helpers: static server for dist/renderer (+ optional fixtures
// directory mounted at /fixtures) and a headless Chromium with software WebGL.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const TYPES = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.bmp': 'image/bmp', '.json': 'application/json',
};

export async function serve(fixtures) {
    const base = join(root, 'dist/renderer');
    const server = http.createServer(async (req, res) => {
        try {
            let path = decodeURIComponent(req.url.split('?')[0]);
            if (path === '/') {
                path = '/index.html';
            }
            let file;
            if (fixtures && path.startsWith('/fixtures/')) {
                file = join(fixtures, normalize(path.slice('/fixtures/'.length)));
            } else {
                file = join(base, normalize(path));
            }
            const body = await readFile(file);
            res.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream' });
            res.end(body);
        } catch {
            res.writeHead(404);
            res.end('not found');
        }
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

// PET_CHROMIUM=<path> uses that Chromium instead of the one Playwright installs
// (handy when `npx playwright install chromium` has not been run).
export async function launch() {
    const { chromium } = require('playwright');
    return chromium.launch({
        executablePath: process.env.PET_CHROMIUM || undefined,
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    });
}
