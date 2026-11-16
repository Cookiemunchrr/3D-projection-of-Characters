// End-to-end smoke test of the pet in the browser preview (same renderer the
// Electron window runs). Needs Playwright + Chromium available.
//   npm test
//   PET_FIXTURES=/dir/with/models npm test   # also load every model in there
//   PET_MOTION=dance/dance.vmd               # ...and play this motion (path inside PET_FIXTURES) on the MMD ones
import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { serve, launch } from './harness.mjs';

const fixtures = process.env.PET_FIXTURES;
const server = await serve(fixtures);
const browser = await launch();
let failed = 0;
const check = (ok, label) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failed += 1;
};

async function open(query = '') {
  const page = await browser.newPage({ viewport: { width: 900, height: 620 } });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(`${server.url}/?wander=0&chatter=0&${query}`);
  await page.waitForFunction(() => window.__pet && window.__pet.avatar && window.__pet.brain.greeted, null, { timeout: 120000 });
  await page.waitForTimeout(2200); // let the greeting wave finish
  return page;
}

const state = (page) => page.evaluate(() => window.__pet.brain.state);
const petPoint = (page, fy = 0.72) => page.evaluate((f) => {
  const { brain } = window.__pet;
  return { x: brain.pos.x + brain.size.width / 2, y: brain.pos.y + brain.size.height * f };
}, fy);
const settle = (page) => page.evaluate(() => { window.__pet.brain.enter('idle'); window.__pet.brain.stateDuration = 60; });

try {
  // ---- built-in avatar ------------------------------------------------------
  const page = await open();
  check(await page.evaluate(() => window.__pet.avatar.kind) === 'builtin', 'built-in avatar loads by default');

  const [body, corner] = await page.evaluate(() => {
    const { stage } = window.__pet;
    return [stage.alphaAt(stage.width / 2, stage.height * 0.72), stage.alphaAt(3, 3)];
  });
  check(body === 255 && corner === 0, `canvas is opaque on the pet and transparent elsewhere (${body}, ${corner})`);

  await page.evaluate(() => window.__pet.brain.pos.y);
  const onGround = await page.evaluate(() => Math.abs(window.__pet.brain.pos.y - window.__pet.brain.groundY) < 1);
  check(onGround, 'pet stands on the bottom edge of the work area');

  // click → wave
  await settle(page);
  let p = await petPoint(page);
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(150);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(100);
  check(await state(page) === 'wave', 'click makes the pet wave');

  // clicking empty space next to the pet does nothing
  await settle(page);
  await page.mouse.move(p.x - 160, p.y - 200);
  await page.waitForTimeout(150);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(100);
  check(await state(page) === 'idle', 'clicks on transparent pixels are ignored');

  // double click → jump
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(150);
  await page.mouse.dblclick(p.x, p.y);
  await page.waitForTimeout(100);
  check(await state(page) === 'jump', 'double-click makes the pet jump');
  await page.waitForTimeout(1300);

  // drag, drop, fall, land
  await settle(page);
  p = await petPoint(page);
  const start = await page.evaluate(() => ({ ...window.__pet.brain.pos }));
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(150);
  await page.mouse.down();
  await page.mouse.move(p.x - 120, p.y - 150, { steps: 12 });
  await page.waitForTimeout(100);
  const mid = await page.evaluate(() => ({ state: window.__pet.brain.state, ...window.__pet.brain.pos }));
  check(mid.state === 'drag' && Math.abs(mid.x - (start.x - 120)) < 3 && Math.abs(mid.y - (start.y - 150)) < 3,
    'dragging carries the pet with the cursor');
  await page.mouse.up();
  await page.waitForTimeout(60);
  check(await state(page) === 'fall', 'releasing in mid-air makes it fall');
  await page.waitForFunction(() => window.__pet.brain.onGround
    && Math.abs(window.__pet.brain.pos.y - window.__pet.brain.groundY) < 1, null, { timeout: 5000 });
  check(true, 'it lands back on the ground');

  // walking moves the window
  await page.waitForTimeout(700);
  const x0 = await page.evaluate(() => window.__pet.brain.pos.x);
  await page.evaluate(() => window.__pet.brain.act('walk'));
  await page.waitForTimeout(2200);
  const x1 = await page.evaluate(() => window.__pet.brain.pos.x);
  check(Math.abs(x1 - x0) > 25, `walking moves the pet (${Math.round(x0)} → ${Math.round(x1)})`);

  // every behaviour yields a sane pose
  const bad = await page.evaluate(async () => {
    const { brain, animator } = window.__pet;
    const problems = [];
    for (const name of ['idle', 'smug', 'look', 'sit', 'game', 'sleep', 'gum', 'hack', 'wave', 'jump', 'land',
      'stretch', 'think', 'rock', 'peek', 'kick', 'spin', 'shrug', 'nod', 'laugh', 'cheer', 'clap', 'bow', 'pray', 'curtsy']) {
      brain.enter(name);
      await new Promise((r) => setTimeout(r, 350));
      if (brain.state !== name) problems.push(`${name}: state is ${brain.state}`);
      for (const [bone, q] of Object.entries(animator.out.q)) {
        if (![q.x, q.y, q.z, q.w].every(Number.isFinite)) problems.push(`${name}: ${bone} is not finite`);
      }
      if (![animator.out.hips.x, animator.out.hips.y, animator.out.hips.z].every(Number.isFinite)) problems.push(`${name}: hips offset`);
    }
    return problems;
  });
  check(bad.length === 0, `all behaviours produce valid poses${bad.length ? ` — ${bad.join('; ')}` : ''}`);

  // a broken model falls back to the built-in one
  await page.evaluate(() => window.__pet.setModel({ url: '/nope/missing.vrm', ext: 'vrm', name: 'missing.vrm' }));
  await page.waitForTimeout(800);
  const fallback = await page.evaluate(() => [window.__pet.avatar.kind, !document.getElementById('toast').hidden]);
  check(fallback[0] === 'builtin' && fallback[1], 'a model that fails to load falls back to the built-in pet and says so');

  check(page.errors.length === 0, `no uncaught page errors${page.errors.length ? `: ${page.errors.join(' | ')}` : ''}`);
  await page.close();

  // ---- optional external models ----------------------------------------------
  if (fixtures) {
    const models = [];
    const walk = async (dir) => {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        const full = join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else if (/\.(pmx|pmd|vrm|glb|gltf)$/i.test(e.name)) models.push(relative(fixtures, full));
      }
    };
    await walk(fixtures);
    for (const model of models) {
      const mp = await open(`model=/fixtures/${model.split('\\').join('/')}`);
      const info = await mp.evaluate(() => {
        const { avatar, stage } = window.__pet;
        return {
          kind: avatar.kind,
          humanoid: avatar.humanoid,
          physics: avatar.physics === undefined ? 'n/a' : Boolean(avatar.physics),
          alpha: stage.alphaAt(stage.width / 2, stage.height * 0.6),
        };
      });
      check(info.kind !== 'builtin' && info.alpha > 200,
        `${model}: loaded as ${info.kind}, humanoid=${info.humanoid}, physics=${info.physics}`);
      if (info.kind === 'mmd' && info.physics === true) {
        // hair / cloth must advance in real time whatever the frame rate is
        const rate = await mp.evaluate(() => new Promise((resolve) => {
          const world = window.__pet.avatar.physics.world;
          const step = world.stepSimulation.bind(world);
          let simulated = 0;
          world.stepSimulation = (t, n, f) => { simulated += t; return step(t, n, f); };
          const t0 = performance.now();
          setTimeout(() => {
            delete world.stepSimulation;
            resolve(simulated / ((performance.now() - t0) / 1000));
          }, 1500);
        }));
        check(rate > 0.2 && rate < 1.1, `${model}: physics keeps to real time (${rate.toFixed(2)}x)`);
      }
      if (info.kind === 'mmd' && process.env.PET_MOTION) {
        const motionUrl = `/fixtures/${process.env.PET_MOTION.split('\\').join('/')}`;
        await mp.evaluate((url) => window.__pet.setMotion({ url, ext: 'vmd', name: url.split('/').pop(), audio: null }, true), motionUrl);
        await mp.waitForFunction(() => window.__pet.brain.state === 'dance' && window.__pet.brain.stateTime > 1.5, null, { timeout: 120000 });
        const dance = await mp.evaluate(() => {
          const { avatar, motion } = window.__pet;
          const bones = avatar.mesh.skeleton.bones;
          const posed = bones.filter((b) => Math.abs(b.quaternion.w) < 0.9999).length;
          const finite = bones.every((b) => Number.isFinite(b.quaternion.x + b.position.y));
          return { posed, finite, duration: motion.duration, playing: avatar.motionPlaying };
        });
        check(dance.playing && dance.finite && dance.posed > 10 && dance.duration > 1,
          `${model}: dances to ${process.env.PET_MOTION} (${dance.posed} bones posed, ${dance.duration.toFixed(1)} s)`);
        await mp.evaluate(() => window.__pet.brain.enter('idle'));
        await mp.waitForTimeout(700);
        check(await mp.evaluate(() => !window.__pet.avatar.motionPlaying), `${model}: stops dancing when interrupted`);
      }
      await mp.evaluate(() => window.__pet.brain.act('game'));
      await mp.waitForTimeout(1200);
      check(mp.errors.length === 0, `${model}: animates without errors${mp.errors.length ? `: ${mp.errors.join(' | ')}` : ''}`);
      await mp.close();
    }
  }
} catch (err) {
  console.log('FAIL', err.stack || err.message);
  failed += 1;
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
