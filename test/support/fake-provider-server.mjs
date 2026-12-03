// A fake language-model server for tests: answers the Anthropic Messages API
// (POST /v1/messages) and Ollama's chat API (POST /api/chat) with replies the
// test chooses, and records every request it gets. No real provider, key or
// network is involved.
import http from 'node:http';

/**
 * Writes a reply in chunks, counting the bytes sent; stops when the client goes away.
 *
 * @param {http.ServerResponse} response The response.
 * @param {{status?: number, chunk: string | Buffer[], count?: number, intervalMs?: number,
 *         contentLength?: number, isLeftOpen?: boolean}} stream What to send: one chunk `count` times, or a
 *         list of chunks in order.
 * @param {{bytesSent: number}} stats Where to count.
 */
function streamReply(response, stream, stats) {
    const { status = 200, chunk, intervalMs = 1, contentLength, isLeftOpen = false } = stream;
    const pieces = Array.isArray(chunk) ? chunk : null;
    const count = pieces ? pieces.length : stream.count;
    response.writeHead(status, { 'content-type': 'application/json',
        ...(contentLength !== undefined ? { 'content-length': String(contentLength) } : {}) });
    let sent = 0;
    const timer = setInterval(() => {
        if (response.destroyed) {
            clearInterval(timer);
            return;
        }
        if (sent >= count) {
            clearInterval(timer);
            if (!isLeftOpen) {
                response.end();
            }
            return;
        }
        const piece = pieces ? pieces[sent] : chunk;
        response.write(piece);
        stats.bytesSent += Buffer.byteLength(piece);
        sent += 1;
    }, intervalMs);
    response.on('close', () => clearInterval(timer));
}

/**
 * Starts the fake server on a free loopback port.
 *
 * @return {Promise<{url: string, requests: object[], stats: {bytesSent: number}, respondWith: Function,
 *         close: Function}>} Its address, the requests it got ({path, headers, body}), how many body bytes it
 *         streamed, a way to set the next replies and a way to stop it.
 */
export async function startFakeProvider() {
    const requests = [];
    const stats = { bytesSent: 0 };
    // each entry: {status?: number, delayMs?: number, text?: string, stopReason?: string, raw?: string,
    //   redirectTo?: string (a 307 to that address),
    //   stream?: {status?: number, chunk: string | Buffer[], count?: number, intervalMs?: number,
    //             contentLength?: number, isLeftOpen?: boolean (never ends the response)}}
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
                if (reply.redirectTo) {
                    response.writeHead(307, { location: reply.redirectTo });
                    response.end();
                    return;
                }
                if (reply.stream) {
                    streamReply(response, reply.stream, stats);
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
        stats,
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
