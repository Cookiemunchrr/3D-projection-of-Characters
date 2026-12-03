// Things the user can ask in chat that are about her memory itself, not a
// conversation. They are answered by the agent on its own, before any mind or
// prompt is involved: a request to forget must not be sent to a provider, and
// must work whichever mind is in charge (an offline rule or a language model).

const FORGET_EVERYTHING_PATTERN = /\bforget (everything|all|about me)\b/i;

/**
 * Returns whether `text` asks her to forget everything she knows.
 *
 * @param {string} text What the user typed.
 * @return {boolean} True for "forget everything", "forget all", "forget about me".
 */
export function isForgetEverythingRequest(text) {
    return FORGET_EVERYTHING_PATTERN.test(String(text ?? ''));
}
