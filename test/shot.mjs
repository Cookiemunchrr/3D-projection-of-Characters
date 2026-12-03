// Dev helper: node test/shot.mjs <out.png> [query] [actions,comma,separated] [fixturesDir]
// Opens the browser preview, runs each action for a moment and tiles the shots.
import { serve, launch } from './harness.mjs';

const [out = 'shot.png', query = '', actions = 'idle', fixtures] = process.argv.slice(2);
const server = await serve(fixtures);
const browser = await launch();
const list = actions.split(',');
const page = await browser.newPage({ viewport: { width: 420, height: 520 } });
page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') {
        console.log(`[${m.type()}]`, m.text());
    }
});
page.on('pageerror', (e) => console.log('[pageerror]', e.message));

const shots = [];
for (const action of list) {
    await page.setViewportSize({ width: 420, height: 520 });
    await page.goto(`${server.url}/?wander=0&size=large&${query}`);
    await page.waitForFunction(() => window.__pet && window.__pet.avatar, null, { timeout: 60000 });
    await page.waitForFunction(() => window.__pet.brain.hasGreeted, null, { timeout: 60000 });
    await page.waitForTimeout(2300);
    const [name, wait = '1500'] = action.split(':');
    await page.evaluate((n) => {
        const { brain } = window.__pet;
        if (n === 'drag') {
            brain.state = 'drag';
            brain.animator.play('drag');
            brain.drag = null;
            brain.swing = 0.6;
        } else if (n === 'fall') {
            brain.pos.y -= 300;
        } else if (n === 'yaw') {
            brain.enter('idle');
            brain.targetYaw = 1.1;
            brain.state = 'look';
            brain.stateDuration = 99;
            brain.animator.play('idle');
        } else {
            brain.act(n);
        }
        brain.stateDuration = Math.max(brain.stateDuration, 30);
    }, name);
    await page.waitForTimeout(Number(wait));
    shots.push(await page.screenshot());
}
// tile horizontally
await page.setViewportSize({ width: 420 * list.length, height: 520 });
const images = shots.map((buffer) => `<img src="data:image/png;base64,${buffer.toString('base64')}">`);
await page.setContent(`<body style="margin:0;display:flex">${images.join('')}</body>`);
await page.screenshot({ path: out });
await browser.close();
server.close();
console.log('wrote', out);
