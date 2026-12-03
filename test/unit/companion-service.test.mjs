// The main-process companion service against a fake provider server
// (review-fix P3): consent before anything leaves the machine, keys only from
// the credential store and only in the request header, timeouts,
// cancellation, one request at a time, and replies turned into intents.
// Mocked providers only: no real network, provider or key.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, beforeEach, describe, it } from 'node:test';
import { startFakeProvider } from '../support/fake-provider-server.mjs';

const require = createRequire(import.meta.url);
const { CompanionService } = require('../../electron/companion-service.cjs');
const { buildPrompt, parseReply, sanitizeContext } = require('../../electron/companion-providers.cjs');

const SENTINEL_KEY = 'sk-test-SENTINEL-not-a-real-key-0002';
const CONTEXT = {
    feelings: { mood: 'cheerful', energy: 'awake', boredom: 'low', affinity: 'fond' },
    facts: [{ key: 'name', value: 'Kai', at: 1 }],
    recent: [{ kind: 'heard', text: 'hi', at: 1 }, { kind: 'said', text: 'Hello!', at: 2 }],
    character: { name: 'Wolf' },
    moves: ['wave', 'nod', 'dance'],
    meanings: ['greet', 'agree', 'happy'],
};

let server;

before(async () => {
    server = await startFakeProvider();
});

after(() => server.close());

beforeEach(() => {
    server.requests.length = 0;
    server.respondWith();
});

function createCredentials({ isAvailable = true, key = SENTINEL_KEY } = {}) {
    return {
        isAvailable: () => isAvailable,
        hasKey: () => Boolean(key),
        getKey: () => key,
    };
}

function createService(values, { credentials = createCredentials(), timeoutMs = 2000 } = {}) {
    const settings = {
        values: { companionMind: 'scripted', ollamaUrl: server.url, ollamaModel: 'llama3.2',
            anthropicModel: 'claude-opus-5-5', cloudConsent: false, ...values },
    };
    return new CompanionService({ settings, credentials, timeoutMs, anthropicBaseUrl: server.url });
}

let nextId = 0;
const ask = (service, message = 'hello there') => service.ask({ requestId: `req-${nextId += 1}`, message,
    context: CONTEXT });

describe('CompanionService', () => {
    it('ask_scriptedMind_answersOffAndSendsNothing', async () => {
        const result = await ask(createService({ companionMind: 'scripted' }));
        assert.deepEqual(result, { ok: false, error: 'off' });
        assert.equal(server.requests.length, 0);
    });

    it('ask_localOllama_returnsIntentsWithoutConsent', async () => {
        server.respondWith({ text: '{"say": "Hi Kai!", "express": "greet", "remember": [{"key": "mood", '
                + '"value": "sunny"}]}' });
        const result = await ask(createService({ companionMind: 'ollama' }));
        assert.deepEqual(result, { ok: true, intents: [
            { type: 'express', meaning: 'greet' },
            { type: 'say', text: 'Hi Kai!' },
            { type: 'remember', key: 'mood', value: 'sunny' },
        ] });
        const [request] = server.requests;
        assert.equal(request.path, '/api/chat');
        assert.equal(request.body.model, 'llama3.2');
        assert.equal(request.body.stream, false);
    });

    it('ask_anthropicWithoutConsent_sendsNothing', async () => {
        const result = await ask(createService({ companionMind: 'anthropic', cloudConsent: false }));
        assert.deepEqual(result, { ok: false, error: 'consent' });
        assert.equal(server.requests.length, 0, 'no request leaves the machine before the user agrees');
    });

    it('ask_ollamaOnAnotherMachineWithoutConsent_sendsNothing', async () => {
        const service = createService({ companionMind: 'ollama', ollamaUrl: 'http://192.0.2.10:11434' });
        assert.equal(service.isRemote(), true);
        assert.deepEqual(await ask(service), { ok: false, error: 'consent' });
        assert.equal(server.requests.length, 0);
    });

    it('ask_anthropicNoCredentialStore_failsExplicitly', async () => {
        const service = createService({ companionMind: 'anthropic', cloudConsent: true },
                { credentials: createCredentials({ isAvailable: false }) });
        assert.deepEqual(await ask(service), { ok: false, error: 'no-store' });
        assert.equal(server.requests.length, 0);
    });

    it('ask_anthropicNoKey_failsExplicitly', async () => {
        const service = createService({ companionMind: 'anthropic', cloudConsent: true },
                { credentials: createCredentials({ key: null }) });
        assert.deepEqual(await ask(service), { ok: false, error: 'no-key' });
        assert.equal(server.requests.length, 0);
    });

    it('ask_anthropicWithConsent_sendsKeyOnlyInTheHeader', async () => {
        server.respondWith({ text: '{"say": "Hello from Claude."}' });
        const result = await ask(createService({ companionMind: 'anthropic', cloudConsent: true }));
        assert.deepEqual(result, { ok: true, intents: [{ type: 'say', text: 'Hello from Claude.' }] });
        const [request] = server.requests;
        assert.equal(request.path, '/v1/messages');
        assert.equal(request.headers['x-api-key'], SENTINEL_KEY);
        assert.equal(request.headers['anthropic-version'], '2026-10-21');
        assert.ok(!JSON.stringify(request.body).includes(SENTINEL_KEY), 'the key is never in the body');
        assert.equal(request.body.model, 'claude-opus-5-5');
        assert.equal(request.body.messages[0].role, 'user');
        assert.equal(request.body.messages.at(-1).content, 'hello there');
        assert.ok(request.body.system.includes('name: Kai'));
        assert.equal(request.body.temperature, undefined);
    });

    it('ask_providerTooSlow_timesOut', async () => {
        server.respondWith({ text: '{"say": "late"}', delayMs: 800 });
        const result = await ask(createService({ companionMind: 'ollama' }, { timeoutMs: 100 }));
        assert.deepEqual(result, { ok: false, error: 'timeout' });
    });

    it('cancel_whileWaiting_returnsCancelled', async () => {
        server.respondWith({ text: '{"say": "late"}', delayMs: 800 });
        const service = createService({ companionMind: 'ollama' });
        const pending = service.ask({ requestId: 'cancel-me', message: 'hi', context: CONTEXT });
        await new Promise((resolve) => setTimeout(resolve, 50));
        service.cancel('cancel-me');
        assert.deepEqual(await pending, { ok: false, error: 'cancelled' });
        assert.equal(service.pendingCount, 0);
    });

    it('ask_newMessageWhileWaiting_cancelsTheOlderOne', async () => {
        server.respondWith({ text: '{"say": "old"}', delayMs: 600 }, { text: '{"say": "new"}' });
        const service = createService({ companionMind: 'ollama' });
        const older = ask(service, 'first');
        await new Promise((resolve) => setTimeout(resolve, 50));
        const newer = await ask(service, 'second');
        assert.deepEqual(newer, { ok: true, intents: [{ type: 'say', text: 'new' }] });
        assert.deepEqual(await older, { ok: false, error: 'cancelled' });
    });

    it('ask_providerErrors_becomeShortCodes', async () => {
        const service = createService({ companionMind: 'anthropic', cloudConsent: true });
        server.respondWith({ status: 401 }, { status: 429 }, { status: 529 }, { text: 'no', stopReason: 'refusal' },
                { raw: 'not json at all' });
        const codes = [];
        for (let i = 0; i < 5; i += 1) {
            codes.push((await ask(service)).error);
        }
        assert.deepEqual(codes, ['auth', 'rate-limit', 'unavailable', 'refused', 'bad-reply']);
    });

    it('ask_serverDown_isUnreachable', async () => {
        const service = createService({ companionMind: 'ollama', ollamaUrl: 'http://127.0.0.1:9' });
        assert.deepEqual(await ask(service), { ok: false, error: 'unreachable' });
    });

    it('ask_badRequestShape_isRefused', async () => {
        const service = createService({ companionMind: 'ollama' });
        assert.deepEqual(await service.ask({ requestId: '../../etc', message: 'hi' }), { ok: false,
            error: 'bad-request' });
        assert.deepEqual(await service.ask({ requestId: 'ok', message: '   ' }), { ok: false, error: 'bad-request' });
        assert.equal(server.requests.length, 0);
    });
});

describe('companion prompt and replies', () => {
    it('sanitizeContext_dropsUnknownAndOversized', () => {
        const context = sanitizeContext({
            ...CONTEXT,
            speak: () => 'functions are not data',
            secret: 'not sent',
            facts: [{ key: 'k', value: 'v'.repeat(5000) }, { key: 7, value: 'x' }],
            moves: ['wave', 'rm -rf', 'NOD'],
            recent: [{ kind: 'heard', text: 'a' }, { kind: 'danced' }],
        });
        assert.deepEqual(Object.keys(context).sort(), ['character', 'facts', 'feelings', 'meanings', 'moves',
            'recent']);
        assert.equal(context.facts.length, 1);
        assert.equal(context.facts[0].value.length, 500);
        assert.deepEqual(context.moves, ['wave']);
        assert.deepEqual(context.recent, [{ kind: 'heard', text: 'a' }]);
    });

    it('buildPrompt_doesNotRepeatTheMessage', () => {
        const prompt = buildPrompt('hi', sanitizeContext({ recent: [{ kind: 'said', text: 'Hey.' },
            { kind: 'heard', text: 'hi' }] }));
        assert.deepEqual(prompt.messages, [{ role: 'user', content: 'hi' }]);
    });

    it('parseReply_plainText_becomesALine', () => {
        assert.deepEqual(parseReply('Just words.'), [{ type: 'say', text: 'Just words.' }]);
        assert.throws(() => parseReply('{"say": ""}'));
        assert.throws(() => parseReply(''));
    });
});
