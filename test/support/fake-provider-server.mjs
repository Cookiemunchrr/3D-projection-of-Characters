// A fake language-model server for tests: answers the Anthropic Messages API
// (POST /v1/messages) and Ollama's chat API (POST /api/chat) with replies the
// test chooses, and records every request it gets. No real provider, key or
// network is involved.
import http from 'node:http';

/**
 * Starts the fake server on a free loopback port.
 *
 * @return {Promise<{url: string, requests: object[], respondWith: Function, close: Function}>} Its address, the
 *         requests it got ({path, headers, body}), a way to set the next replies and a way to stop it.
 */
export async function startFakeProvider() {
    const requests = [];
    // each entry: {status?: number, delayMs?: number, text?: string, stopReason?: string, raw?: string}
    let replies = [];
    let fallbackReply = { text: '{"say": "Hello from the fake provider."}' };
    const sockets = new Set();
    const server = http.createServer((request, response) => {
        let body = '';
        request.on('data', (chunk) => {
            body += chunk;
        });
        request.on('end', () => {
            let parsed = null;
            try {
                parsed = JSON.parse(body);
            } catch {
                parsed = body;
            }
            requests.push({ path: request.url, headers: request.headers, body: parsed });
            const reply = replies.length ? replies.shift() : fallbackReply;
            setTimeout(() => {
                if (response.destroyed) {
                    return;
                }
                if (reply.status && reply.status !== 200) {
                    response.writeHead(reply.status, { 'content-type': 'application/json' });
                    response.end('{"type": "error", "error": {"type": "fake", "message": "fake failure"}}');
                    return;
                }
                const ollamaBody = { model: parsed.model, message: { role: 'assistant', content: reply.text },
                    done: true };
                const anthropicBody = { type: 'message', role: 'assistant', model: parsed.model,
                    content: [{ type: 'text', text: reply.text }], stop_reason: reply.stopReason || 'end_turn' };
                const payload = reply.raw !== undefined ? reply.raw
                    : JSON.stringify(request.url === '/api/chat' ? ollamaBody : anthropicBody);
                response.writeHead(200, { 'content-type': 'application/json' });
                response.end(payload);
            }, reply.delayMs || 0);
        });
    });
    server.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return {
        url: `http://127.0.0.1:${server.address().port}`,
        requests,
        respondWith(...next) {
            replies = next;
        },
        setDefaultReply(reply) {
            fallbackReply = reply;
        },
        close() {
            for (const socket of sockets) {
                socket.destroy();
            }
            return new Promise((resolve) => server.close(resolve));
        },
    };
}
