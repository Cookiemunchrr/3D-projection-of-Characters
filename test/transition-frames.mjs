// Dev helper: renders a dance starting from the idle pose and reports how the
// legs move through the transition — the tool used to find the leg-clipping
// bug. Prints the ankle gap and joint speed per frame and writes a strip of
// close-ups of the lower body.
//
//   node test/transition-frames.mjs <fixturesDir> <model path in it> <motion path in it> [out.png]
//   (PET_SHOT_TIMES=0.8,0.9,1 sets the moments shown)
//
// Gaps and speeds are in body heights. A gap near 0 means the legs pass
// through each other; a speed spike in the first 0.4 s means a snap.
import { launch, serve } from './harness.mjs';

const [fixtures, model, motion, out = 'transition.png'] = process.argv.slice(2);
if (!fixtures || !model || !motion) {
    console.log('usage: node test/transition-frames.mjs <fixturesDir> <model> <motion> [out.png]');
    process.exit(2);
}
// PET_SHOT_TIMES=0.8,0.9,1 picks other moments (seconds into the dance)
const SHOT_TIMES = process.env.PET_SHOT_TIMES
    ? process.env.PET_SHOT_TIMES.split(',').map(Number)
    : [0, 0.15, 0.3, 0.6, 0.9, 1.5];

const server = await serve(fixtures);
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
page.on('pageerror', (error) => console.log('[pageerror]', error.message));
await page.goto(`${server.url}/?wander=0&chatter=0&size=huge&model=${encodeURIComponent(`/fixtures/${model}`)}`);
await page.waitForFunction(() => {
    return window.__pet && window.__pet.avatar && window.__pet.avatar.kind === 'mmd' && window.__pet.brain.hasGreeted;
}, null, { timeout: 180000 });
await page.evaluate((url) => {
    return window.__pet.setMotion({ url, ext: 'vmd', name: 'motion', audio: null }, false);
}, `/fixtures/${motion}`);
await page.waitForFunction(() => window.__pet.motion, null, { timeout: 120000 });
console.log('motion', JSON.stringify(await page.evaluate(() => window.__pet.motion)));
await page.evaluate(() => {
    window.__pet.brain.enter('idle');
    window.__pet.brain.stateDuration = 60;
});
await page.waitForTimeout(2000);

// record every frame from here on
await page.evaluate(() => {
    const { avatar, brain } = window.__pet;
    const bones = avatar.mesh.skeleton.bones;
    const names = ['左足首', '右足首', '左ひざ', '右ひざ'];
    const tracked = names.map((name) => bones.find((bone) => bone.name === name));
    window.__frames = [];
    const start = performance.now();
    const record = () => {
        if (window.__isRecordingDone) {
            return;
        }
        const row = { time: (performance.now() - start) / 1000, state: brain.state, stateTime: brain.stateTime };
        tracked.forEach((bone, i) => {
            if (bone) {
                const point = avatar.root.worldToLocal(bone.getWorldPosition(bone.position.clone()));
                row[names[i]] = [point.x, point.y, point.z];
            }
        });
        window.__frames.push(row);
        requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
});

const box = await page.evaluate(() => {
    const { brain } = window.__pet;
    return { x: brain.pos.x, y: brain.pos.y, width: brain.size.width, height: brain.size.height };
});
const clip = {
    x: box.x + box.width * 0.25,
    y: box.y + box.height * 0.5,
    width: box.width * 0.5,
    height: box.height * 0.5,
};
const shots = [];
await page.evaluate(() => window.__pet.brain.act('dance'));
for (const time of SHOT_TIMES) {
    await page.waitForFunction((at) => window.__pet.brain.stateTime >= at, time, { timeout: 60000 });
    shots.push(await page.screenshot({ clip }));
}
const frames = await page.evaluate(() => {
    window.__isRecordingDone = true;
    return window.__frames;
});

let previous = null;
for (const frame of frames.filter((row) => row.state === 'dance' && row.stateTime < 2)) {
    const left = frame['左足首'];
    const right = frame['右足首'];
    if (!left || !right) {
        continue;
    }
    const gap = Math.hypot(left[0] - right[0], left[2] - right[2]);
    let speed = 0;
    if (previous) {
        const dt = Math.max(1e-3, frame.time - previous.time);
        speed = Math.hypot(left[0] - previous.left[0], left[1] - previous.left[1], left[2] - previous.left[2]) / dt;
    }
    console.log(`t=${frame.stateTime.toFixed(2)}  ankle gap ${gap.toFixed(3)}  left ankle speed ${speed.toFixed(2)}`);
    previous = { time: frame.time, left };
}

const width = Math.round(clip.width);
await page.setViewportSize({ width: width * shots.length, height: Math.round(clip.height) });
const images = shots.map((buffer) => `<img src="data:image/png;base64,${buffer.toString('base64')}">`);
await page.setContent(`<body style="margin:0;display:flex;background:#777">${images.join('')}</body>`);
await page.screenshot({ path: out });
console.log('wrote', out, `(frames at ${SHOT_TIMES.join(', ')} s into the dance)`);
await browser.close();
server.close();
