// Running the app a second time while the pet is hidden (review-fix P2.6):
// --chat, --say and --do must show the window *and* un-pause the renderer,
// or the command lands in a frozen page. Drives the real PetController with a
// fake window that records what it is sent.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { PetController } = require('../../electron/pet-controller.cjs');

/**
 * Returns a controller whose pet window is hidden and whose renderer is paused,
 * as after "Hide" in the tray menu.
 *
 * @return {{controller: PetController, petWindow: object, renderer: {isPaused: boolean, commands: object[]}}}
 *         The controller, its fake window and what the renderer has seen.
 */
function createHiddenPet() {
    const renderer = { isPaused: true, commands: [] };
    const petWindow = {
        exists: true,
        isVisible: false,
        show() {
            this.isVisible = true;
        },
        focus() {},
        send(command) {
            renderer.commands.push(command);
            if (command.type === 'pause') {
                renderer.isPaused = command.paused;
            }
        },
    };
    const controller = new PetController({
        app: { quit() {} },
        settings: { toPublic: () => ({}) },
        library: {},
        petWindow,
        agentStore: {},
        assetsDir: '',
    });
    return { controller, petWindow, renderer };
}

/**
 * Returns the types of the commands sent after the renderer was last un-paused.
 *
 * @param {object[]} commands Everything sent, in order.
 * @return {string[]} Command types after the last `pause: false`, or all if there was none.
 */
function typesAfterUnpause(commands) {
    const index = commands.findLastIndex((command) => command.type === 'pause' && command.paused === false);
    return commands.slice(index + 1).map((command) => command.type);
}

describe('PetController.handleSecondLaunch', () => {
    const cases = [
        ['--chat', 'chat'],
        ['--say=hello there', 'chat-message'],
        ['--do=wave', 'action'],
    ];
    for (const [argument, expectedType] of cases) {
        it(`handleSecondLaunch_hiddenPet_${argument.split('=')[0]}_showsAndUnpauses`, () => {
            const { controller, petWindow, renderer } = createHiddenPet();
            controller.handleSecondLaunch(['/path/to/app', argument]);
            assert.equal(petWindow.isVisible, true, 'the window is shown');
            assert.equal(renderer.isPaused, false, 'the renderer runs again');
            assert.ok(typesAfterUnpause(renderer.commands).includes(expectedType),
                    `${expectedType} arrives once the renderer runs`);
        });
    }

    it('handleSecondLaunch_hiddenPetNoArguments_showsAndUnpauses', () => {
        const { controller, petWindow, renderer } = createHiddenPet();
        controller.handleSecondLaunch(['/path/to/app']);
        assert.equal(petWindow.isVisible, true);
        assert.equal(renderer.isPaused, false);
    });

    it('handleSecondLaunch_visiblePet_sendsNoPause', () => {
        const { controller, petWindow, renderer } = createHiddenPet();
        petWindow.isVisible = true;
        renderer.isPaused = false;
        controller.handleSecondLaunch(['/path/to/app', '--do=wave']);
        assert.deepEqual(renderer.commands.map((command) => command.type), ['action']);
    });
});
