// The main-process side of the privacy rules (review-fix round 2, P1.2 and
// P1.3), driving the real PetController and CompanionService with a fake
// dialog module: "Forget everything" from the menu stops a chat in flight
// itself, and agreeing to send chats is asked per destination, names the
// address, and covers that address only. No provider is contacted.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { PetController } = require('../../electron/pet-controller.cjs');
const { CompanionService } = require('../../electron/companion-service.cjs');

const OLLAMA_URL = 'http://127.0.0.1:11434';

/**
 * Returns a controller with a real companion service, fake dialogs that answer
 * with `responses` in turn, and records of what happened.
 *
 * @param {number[]} responses Button index each message box returns (0 = the first button).
 * @return {object} The controller and the records.
 */
function createController(responses = []) {
    const events = [];
    const settings = {
        values: { companionMind: 'scripted', ollamaUrl: OLLAMA_URL, ollamaModel: 'llama3.2',
            anthropicModel: 'claude-opus-5-5', remoteConsents: [] },
        save: () => events.push('settings-saved'),
        toPublic: () => ({}),
    };
    const credentials = { isAvailable: () => true, hasKey: () => true, getKey: () => 'sk-test-SENTINEL-0003' };
    const fetch = () => {
        throw new Error('no provider may be contacted in this test');
    };
    const companion = new CompanionService({ settings, credentials, fetch });
    const cancelAll = companion.cancelAll.bind(companion);
    companion.cancelAll = () => {
        events.push('companion-cancelled');
        cancelAll();
    };
    const boxes = [];
    const dialogs = {
        showMessageBox: async (options) => {
            boxes.push(options);
            return { response: responses.shift() ?? 1 };
        },
        showErrorBox: (title, text) => boxes.push({ message: text }),
    };
    const petWindow = { exists: true, send: (command) => events.push(command.type) };
    const agentStore = { clear: () => events.push('store-cleared') };
    const keyWindow = { open: () => events.push('key-window') };
    const controller = new PetController({ app: {}, settings, library: {}, petWindow, agentStore, assetsDir: '',
        companion, credentials, keyWindow, dialogs });
    return { controller, settings, events, boxes };
}

describe('PetController privacy', () => {
    it('forgetEverything_confirmed_cancelsTheCompanionBeforeResetting', async () => {
        const { controller, events } = createController([0]);
        await controller.forgetEverything();
        assert.deepEqual(events, ['companion-cancelled', 'store-cleared', 'agent-reset']);
    });

    it('forgetEverything_declined_changesNothing', async () => {
        const { controller, events } = createController([1]);
        await controller.forgetEverything();
        assert.deepEqual(events, []);
    });

    it('setCompanionMind_ollamaDeclined_staysOfflineAndRecordsNothing', async () => {
        const { controller, settings, boxes } = createController([1]);
        await controller.setCompanionMind('ollama');
        assert.equal(settings.values.companionMind, 'scripted');
        assert.deepEqual(settings.values.remoteConsents, []);
        assert.equal(boxes.length, 1, 'a loopback Ollama server is asked about like any other');
        assert.ok(boxes[0].message.includes(OLLAMA_URL), 'the question names the address');
        assert.match(boxes[0].detail, /cannot check where/, 'and says local inference cannot be verified');
    });

    it('setCompanionMind_consentIsPerDestination', async () => {
        const { controller, settings, boxes } = createController([0, 0]);
        await controller.setCompanionMind('ollama');
        assert.deepEqual(settings.values.remoteConsents, [`ollama ${OLLAMA_URL}`]);
        await controller.setCompanionMind('anthropic');
        assert.equal(boxes.length, 2, 'Claude needs its own agreement');
        assert.ok(boxes[1].message.includes('https://api.anthropic.com'));
        assert.deepEqual(settings.values.remoteConsents, [`ollama ${OLLAMA_URL}`,
            'anthropic https://api.anthropic.com']);
        await controller.setCompanionMind('ollama');
        assert.equal(boxes.length, 2, 'an agreed destination is not asked about again');
        settings.values.ollamaUrl = 'http://192.0.2.10:11434';
        assert.equal(controller.hasCompanionConsent(), false, 'another address is another destination');
    });

    it('revokeCompanionConsent_removesOnlyThisDestinationAndGoesOffline', async () => {
        const { controller, settings, events } = createController([0, 0]);
        await controller.setCompanionMind('ollama');
        await controller.setCompanionMind('anthropic');
        events.length = 0;
        controller.revokeCompanionConsent();
        assert.deepEqual(settings.values.remoteConsents, [`ollama ${OLLAMA_URL}`]);
        assert.equal(settings.values.companionMind, 'scripted');
        assert.ok(events.includes('companion-cancelled'), 'a chat in flight is stopped');
    });
});
