// Regenerates assets/*.png from the built-in avatar (dev-only; needs Playwright).
//   node scripts/make-icons.mjs
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const dir = await mkdtemp(join(tmpdir(), 'pet-icons-'));
await writeFile(join(dir, 'entry.js'), `
import * as THREE from 'three';
import { OutlineEffect } from 'three/examples/jsm/effects/OutlineEffect.js';
import { ChibiAvatar } from ${JSON.stringify(join(root, 'src/renderer/avatars/chibi.js'))};
import { Pose } from ${JSON.stringify(join(root, 'src/renderer/avatars/base.js'))};
const canvas = document.querySelector('canvas');
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(512, 512, false);
renderer.setClearColor(0, 0);
const effect = new OutlineEffect(renderer, { defaultThickness: 0.006, defaultColor: [0.09, 0.07, 0.14] });
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xffffff, 0x9a94c8, 1.25));
const key = new THREE.DirectionalLight(0xffffff, 1.5);
key.position.set(1.2, 2.2, 3);
scene.add(key);
const camera = new THREE.PerspectiveCamera(20, 1, 0.1, 50);
camera.position.set(0.02, 0.74, 1.72);
camera.lookAt(0.02, 0.74, 0);
const avatar = new ChibiAvatar();
avatar.wings.visible = false;
const pose = new Pose();
pose.q.leftUpperArm.setFromEuler(new THREE.Euler(0, 0, -1.3));
pose.q.rightUpperArm.setFromEuler(new THREE.Euler(0, 0, 1.3));
pose.expr.smug = 0.4;
avatar.applyPose(pose);
avatar.setYaw(0.25);
avatar.update(0.016);
scene.add(avatar.root);
effect.render(scene, camera);
window.done = true;
`);
await build({ entryPoints: [join(dir, 'entry.js')], bundle: true, format: 'esm',
    outfile: join(dir, 'bundle.js'), logLevel: 'error', nodePaths: [join(root, 'node_modules')] });
const { readFile } = await import('node:fs/promises');
const bundle = await readFile(join(dir, 'bundle.js'), 'utf8');

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
page.on('pageerror', (e) => console.error('[pageerror]', e.message));
await page.setContent('<body style="margin:0;background:transparent">'
        + '<canvas width="512" height="512" style="width:512px;height:512px;display:block"></canvas></body>');
await page.addScriptTag({ type: 'module', content: bundle });
await page.waitForFunction(() => window.done);

// Downscale in-page so we get clean alpha at each size.
const outputs = await page.evaluate(async () => {
    const src = document.querySelector('canvas');
    const make = (size, silhouette) => {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(src, 0, 0, size, size);
        if (silhouette) {
            ctx.globalCompositeOperation = 'source-in';
            ctx.fillStyle = '#000';
            ctx.fillRect(0, 0, size, size);
        }
        return c.toDataURL('image/png').split(',')[1];
    };
    return {
        'icon.png': make(256, false),
        'tray.png': make(32, false),
        'tray@2x.png': make(64, false),
        'trayTemplate.png': make(18, true),
        'trayTemplate@2x.png': make(36, true),
    };
});
await browser.close();
await mkdir(join(root, 'assets'), { recursive: true });
for (const [name, b64] of Object.entries(outputs)) {
    await writeFile(join(root, 'assets', name), Buffer.from(b64, 'base64'));
    console.log('wrote assets/' + name);
}
