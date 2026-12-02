// End-to-end smoke test of the pet in the browser preview (same renderer the
// Electron window runs). Needs Playwright + Chromium available.
//   npm test
//   PET_FIXTURES=/dir/with/models npm test   # also load every model in there
//   PET_MOTION=dance/dance.vmd               # ...and play this motion (path inside PET_FIXTURES) on the MMD ones
import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { serve, launch } from './harness.mjs';

/** Fastest the ankle gap may change at the start of a dance, in rest gaps per second of animation time. */
const MAX_LEG_GAP_SPEED = 20;
const fixtures = process.env.PET_FIXTURES;
const server = await serve(fixtures);
const browser = await launch();
let failed = 0;
const check = (ok, label) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
    if (!ok) {
        failed += 1;
    }
};

async function open(query = '') {
    const page = await browser.newPage({ viewport: { width: 900, height: 620 } });
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    await page.goto(`${server.url}/?wander=0&chatter=0&${query}`);
    await page.waitForFunction(() => window.__pet && window.__pet.avatar && window.__pet.brain.hasGreeted,
            null, { timeout: 120000 });
    await page.waitForTimeout(2200); // let the greeting wave finish
    return page;
}

const state = (page) => page.evaluate(() => window.__pet.brain.state);
const petPoint = (page, fy = 0.72) => page.evaluate((f) => {
    const { brain } = window.__pet;
    return { x: brain.pos.x + brain.size.width / 2, y: brain.pos.y + brain.size.height * f };
}, fy);
const settle = (page) => page.evaluate(() => {
    window.__pet.brain.enter('idle');
    window.__pet.brain.stateDuration = 60;
});

// Plays PET_MOTION from rest and checks the dance, the transition into it and
// stopping it. The legs must never meet (ankles closer than about a third of
// their rest gap means the legs pass through each other) and must not jump
// when the motion takes over from the procedural pose.
async function checkDance(page, model) {
    const motionUrl = `/fixtures/${process.env.PET_MOTION.split('\\').join('/')}`;
    await page.evaluate((url) => {
        return window.__pet.setMotion({ url, ext: 'vmd', name: url.split('/').pop(), audio: null }, false);
    }, motionUrl);
    await page.evaluate(() => {
        window.__pet.brain.enter('idle');
        window.__pet.brain.stateDuration = 60;
    });
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
        const { avatar, brain } = window.__pet;
        const bones = avatar.mesh.skeleton.bones;
        const find = (name) => bones.find((bone) => bone.name === name);
        const ankles = [find('左足首'), find('右足首')];
        const { leftFoot, rightFoot } = avatar.rig.entries;
        const gapOf = (left, right) => Math.hypot(left.x - right.x, left.z - right.z);
        const currentGap = () => {
            const toRoot = (bone) => avatar.root.worldToLocal(bone.getWorldPosition(bone.position.clone()));
            return gapOf(toRoot(ankles[0]), toRoot(ankles[1]));
        };
        const hasLegs = Boolean(ankles[0] && ankles[1] && leftFoot && rightFoot);
        window.__legs = {
            restGap: hasLegs ? gapOf(leftFoot.pos, rightFoot.pos) : null,
            fade: { minGap: Infinity, minAt: '' }, // fading in (first 0.5 s) and back out to idle
            dance: { minGap: Infinity, minAt: '' }, // the rest of the dance
            maxSpeed: 0, // largest change of the gap per second of animation time
        };
        let previous = null;
        let previousTime = 0;
        const sample = () => {
            if (window.__legs.isDone) {
                return;
            }
            window.__legs.hasStarted = window.__legs.hasStarted || brain.state === 'dance';
            if (window.__legs.restGap !== null && window.__legs.hasStarted) {
                const gap = currentGap();
                const isFading = brain.state !== 'dance' || brain.stateTime < 0.5;
                const phase = isFading ? window.__legs.fade : window.__legs.dance;
                if (gap < phase.minGap) {
                    phase.minGap = gap;
                    phase.minAt = `${brain.state} ${brain.stateTime.toFixed(2)} s`;
                }
                // animation time advances by the frame's capped dt, so a stalled
                // frame does not look like a snap
                const time = window.__pet.animator.T;
                if (previous !== null && brain.state === 'dance' && brain.stateTime < 0.6 && time > previousTime) {
                    const speed = Math.abs(gap - previous) / (time - previousTime);
                    window.__legs.maxSpeed = Math.max(window.__legs.maxSpeed, speed);
                }
                previous = gap;
                previousTime = time;
            }
            requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
        brain.act('dance');
    });
    await page.waitForFunction(() => {
        return window.__pet.brain.state === 'dance' && window.__pet.brain.stateTime > 2.5;
    }, null, { timeout: 120000 });
    const dance = await page.evaluate(() => {
        const { avatar, motion } = window.__pet;
        const bones = avatar.mesh.skeleton.bones;
        const posed = bones.filter((bone) => Math.abs(bone.quaternion.w) < 0.9999).length;
        const isFinite = bones.every((bone) => Number.isFinite(bone.quaternion.x + bone.position.y));
        return { posed, isFinite, duration: motion.duration, isPlaying: avatar.isMotionPlaying, isIk: motion.ik };
    });
    const summary = `${dance.posed} bones posed, ${dance.duration.toFixed(1)} s`;
    check(dance.isPlaying && dance.isFinite && dance.posed > 10 && dance.duration > 1,
            `${model}: dances to ${process.env.PET_MOTION} (${summary})`);
    // keep sampling through the fade back to idle
    await page.evaluate(() => window.__pet.brain.enter('idle'));
    await page.waitForTimeout(700);
    const legs = await page.evaluate(() => {
        window.__legs.isDone = true;
        return window.__legs;
    });
    if (legs.restGap) {
        // Ankles closer than about a third of their rest gap means the legs pass
        // through each other. Fades must never do that. Within an IK dance the
        // feet are kept apart; a baked dance poses the legs directly and may
        // cross them on purpose (a cross-step), so it is only reported.
        const minimum = legs.restGap * 0.35;
        const describe = ({ minGap, minAt }) => `closest ${minGap.toFixed(3)} at ${minAt}`;
        check(legs.fade.minGap > minimum,
                `${model}: legs stay apart fading into and out of the dance (${describe(legs.fade)})`);
        const danceLabel = `${model}: legs stay apart while dancing (${describe(legs.dance)})`;
        if (dance.isIk) {
            check(legs.dance.minGap > minimum, danceLabel);
        } else {
            console.log(`info ${danceLabel}, baked motion: not enforced`);
        }
        // Measured per second of animation time, so a stalled frame does not
        // count: smooth starts reach up to about 9 rest gaps per second on the
        // local models; the old first-frame snap was about 40.
        const restGapsPerSecond = legs.maxSpeed / legs.restGap;
        check(restGapsPerSecond < MAX_LEG_GAP_SPEED,
                `${model}: no leg snap when the dance starts (fastest ${restGapsPerSecond.toFixed(1)} rest gaps/s)`);
    }
    check(await page.evaluate(() => !window.__pet.avatar.isMotionPlaying), `${model}: stops dancing when interrupted`);
}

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

    // every move that can be entered yields a sane pose
    const bad = await page.evaluate(async () => {
        const { brain, animator } = window.__pet;
        const problems = [];
        const brainDriven = ['walk', 'fall', 'drag', 'dance', 'clip'];
        for (const name of window.__pet.listMoves().filter((move) => !brainDriven.includes(move))) {
            brain.enter(name);
            await new Promise((r) => setTimeout(r, 350));
            if (brain.state !== name) {
                problems.push(`${name}: state is ${brain.state}`);
            }
            for (const [bone, q] of Object.entries(animator.out.q)) {
                if (![q.x, q.y, q.z, q.w].every(Number.isFinite)) {
                    problems.push(`${name}: ${bone} is not finite`);
                }
            }
            if (![animator.out.hips.x, animator.out.hips.y, animator.out.hips.z].every(Number.isFinite)) {
                problems.push(`${name}: hips offset`);
            }
        }
        return problems;
    });
    check(bad.length === 0, `all behaviours produce valid poses${bad.length ? ` — ${bad.join('; ')}` : ''}`);

    // talking to her: the chat box, a reply in her voice, a requested move, memory
    await settle(page);
    await page.evaluate(() => window.__pet.openChat());
    check(await page.isVisible('#chat-input'), 'the chat box opens');
    await page.fill('#chat-input', 'Hi, my name is Sam');
    await page.press('#chat-input', 'Enter');
    await page.waitForFunction(() => document.getElementById('bubble').textContent.includes('Sam'), null,
            { timeout: 5000 });
    const remembered = await page.evaluate(() => window.__pet.agent.memory.getFact('name'));
    check(remembered === 'Sam', `she remembers a name she is told (${remembered})`);
    await page.waitForTimeout(2600);
    await page.fill('#chat-input', 'can you spin?');
    await page.press('#chat-input', 'Enter');
    await page.waitForFunction(() => window.__pet.brain.state === 'spin', null, { timeout: 5000 });
    check(true, 'she does a move she is asked for');
    await page.press('#chat-input', 'Escape');
    check(!(await page.isVisible('#chat-input')), 'Escape closes the chat box');
    await page.keyboard.press('Control+Alt+Shift+KeyT');
    check(await page.isVisible('#chat-input'), 'the chat shortcut opens the chat box');
    await page.keyboard.press('Control+Alt+Shift+KeyT');
    check(!(await page.isVisible('#chat-input')), 'the chat shortcut closes it again');
    // the line waits for her move (bored / curious body language) to start
    const episodesBefore = await page.evaluate(() => {
        window.__pet.agent.bus.emit('bored');
        return window.__pet.agent.memory.listRecentEpisodes(50).length;
    });
    const boredLine = await page.waitForFunction((count) => {
        const episodes = window.__pet.agent.memory.listRecentEpisodes(50);
        const last = episodes[episodes.length - 1];
        const isNew = episodes.length > count && last.kind === 'said';
        return isNew && document.getElementById('bubble').textContent.includes(last.text) && last.text;
    }, episodesBefore, { timeout: 9000 }).then((handle) => handle.jsonValue(), () => null);
    check(Boolean(boredLine), `she speaks up when bored (${boredLine})`);
    const feelings = await page.evaluate(() => window.__pet.host.feelings);
    check(Boolean(feelings && feelings.mood && feelings.energy),
            `her feelings reach the host (${feelings && `${feelings.mood}, ${feelings.energy}`})`);
    const moodBefore = await page.evaluate(() => window.__pet.agent.state.mood);
    await page.evaluate(() => window.__pet.agent.bus.emit('petted'));
    const moodAfter = await page.evaluate(() => window.__pet.agent.state.mood);
    check(moodAfter > moodBefore, `petting lifts her mood (${moodBefore.toFixed(2)} → ${moodAfter.toFixed(2)})`);
    await page.evaluate(() => window.__pet.agent.flush());
    await page.reload();
    await page.waitForFunction(() => window.__pet && window.__pet.avatar && window.__pet.brain.hasGreeted, null,
            { timeout: 120000 });
    const nameAfterReload = await page.evaluate(() => window.__pet.agent.memory.getFact('name'));
    check(nameAfterReload === 'Sam', `memory survives a restart (${nameAfterReload})`);
    await page.evaluate(() => {
        window.__pet.agent.reset();
        window.__pet.agent.flush();
    });

    // a broken model falls back to the built-in one
    await page.evaluate(() => window.__pet.setModel({ url: '/nope/missing.vrm', ext: 'vrm', name: 'missing.vrm' }));
    await page.waitForTimeout(800);
    const fallback = await page.evaluate(() => [window.__pet.avatar.kind, !document.getElementById('toast').hidden]);
    check(fallback[0] === 'builtin' && fallback[1],
            'a model that fails to load falls back to the built-in pet and says so');

    const pageErrors = page.errors.length ? `: ${page.errors.join(' | ')}` : '';
    check(page.errors.length === 0, `no uncaught page errors${pageErrors}`);
    await page.close();

    // ---- optional external models ----------------------------------------------
    if (fixtures) {
        const models = [];
        const walk = async (dir) => {
            for (const e of await readdir(dir, { withFileTypes: true })) {
                const full = join(dir, e.name);
                if (e.isDirectory()) {
                    await walk(full);
                } else if (/\.(pmx|pmd|vrm|glb|gltf)$/i.test(e.name)) {
                    models.push(relative(fixtures, full));
                }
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
                    world.stepSimulation = (t, n, f) => {
                        simulated += t;
                        return step(t, n, f);
                    };
                    const t0 = performance.now();
                    setTimeout(() => {
                        delete world.stepSimulation;
                        resolve(simulated / ((performance.now() - t0) / 1000));
                    }, 1500);
                }));
                check(rate > 0.2 && rate < 1.1, `${model}: physics keeps to real time (${rate.toFixed(2)}x)`);
            }
            if (info.kind === 'mmd' && process.env.PET_MOTION) {
                await checkDance(mp, model);
            }
            await mp.evaluate(() => window.__pet.brain.act('game'));
            await mp.waitForTimeout(1200);
            const errors = mp.errors.length ? `: ${mp.errors.join(' | ')}` : '';
            check(mp.errors.length === 0, `${model}: animates without errors${errors}`);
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
