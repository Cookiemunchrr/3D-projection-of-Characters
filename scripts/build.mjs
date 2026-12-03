// Bundles the renderer into dist/renderer. `--serve` also starts a static
// server so the pet can be previewed in a normal browser (no Electron).
import { build, context } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'dist/renderer');
const serve = process.argv.includes('--serve');

const options = {
    absWorkingDir: root,
    entryPoints: ['src/renderer/main.js'],
    outdir: out,
    bundle: true,
    format: 'esm',
    splitting: true, // model loaders are lazy chunks
    target: 'chrome120',
    sourcemap: serve ? 'inline' : false,
    minify: !serve,
    logLevel: 'info',
};

await rm(out, { recursive: true, force: true });
await mkdir(resolve(out, 'libs'), { recursive: true });
await Promise.all([
    cp(resolve(root, 'src/renderer/index.html'), resolve(out, 'index.html')),
    cp(resolve(root, 'src/renderer/style.css'), resolve(out, 'style.css')),
    // ammo.js drives MMD (PMX) hair / cloth physics; loaded on demand.
    cp(resolve(root, 'node_modules/three/examples/jsm/libs/ammo.wasm.js'), resolve(out, 'libs/ammo.wasm.js')),
    cp(resolve(root, 'node_modules/three/examples/jsm/libs/ammo.wasm.wasm'), resolve(out, 'libs/ammo.wasm.wasm')),
]);

if (serve) {
    const ctx = await context(options);
    await ctx.watch();
    const port = Number(process.env.PORT) || 5177;
    const server = await ctx.serve({ servedir: out, port });
    console.log(`Browser preview: http://localhost:${server.port}/`);
} else {
    await build(options);
}
