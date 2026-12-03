// The consent policy for her language-model mind, in one place. A chat leaves
// the app only for a destination (a provider at one address) the user agreed
// to by name. Where the server is (endpoint) and where the model runs
// (inference) are separate questions: a loopback address only says the
// endpoint is on this machine. This app cannot verify where any model server
// runs inference — Ollama can forward a chat to a cloud model (its "-cloud"
// models do), and any program can listen on 127.0.0.1 — so no provider counts
// as local inference and every destination needs its own agreement.
// Agreements are stored by destination in the private `remoteConsents`
// setting; the old single `cloudConsent` switch is not carried over.

/** Where a provider's model runs, as far as the app can tell. */
const INFERENCE = Object.freeze({
    REMOTE: 'remote', // a cloud service by design (Anthropic)
    UNVERIFIED: 'unverified', // a server that may run the model itself or pass the chat on (Ollama)
});
/** Inference places that need no agreement. Empty: the app cannot verify local inference for any provider. */
const INFERENCE_WITHOUT_CONSENT = Object.freeze([]);
const MAX_CONSENTS = 20;
const DESTINATION_PATTERN = /^(?:anthropic|ollama) https?:\/\/[^\s]{1,200}$/;

/**
 * Returns the destination key for a provider at `url`: the provider id and the
 * address, without a trailing slash.
 *
 * @param {string} providerId 'anthropic' or 'ollama'.
 * @param {string} url Server address.
 * @return {string} The key, for example "ollama http://127.0.0.1:11434".
 */
function destinationKey(providerId, url) {
    let address = String(url);
    try {
        const parsed = new URL(address);
        address = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    } catch {
        // an invalid address keeps its text; it can never match a valid agreement
    }
    return `${providerId} ${address}`;
}

/**
 * Returns whether chats to `provider` need the user's agreement.
 *
 * @param {{inference: string}} provider A provider description.
 * @return {boolean} True unless its inference is verified local (never, today).
 */
function needsConsent(provider) {
    return !INFERENCE_WITHOUT_CONSENT.includes(provider.inference);
}

/**
 * Returns whether `value` is a valid `remoteConsents` setting.
 *
 * @param {unknown} value Any value.
 * @return {boolean} True for a short list of destination keys.
 */
function isConsentList(value) {
    return Array.isArray(value) && value.length <= MAX_CONSENTS
            && value.every((entry) => typeof entry === 'string' && DESTINATION_PATTERN.test(entry));
}

/**
 * Returns whether the user agreed to send chats to `destination`.
 *
 * @param {object} values The settings.
 * @param {string} destination A destination key.
 * @return {boolean} True when agreed.
 */
function hasConsent(values, destination) {
    return isConsentList(values.remoteConsents) && values.remoteConsents.includes(destination);
}

/**
 * Records the agreement for `destination` in the settings (oldest dropped past the limit).
 *
 * @param {object} values The settings (changed in place).
 * @param {string} destination A destination key.
 */
function grantConsent(values, destination) {
    if (!DESTINATION_PATTERN.test(destination)) {
        return;
    }
    const others = (isConsentList(values.remoteConsents) ? values.remoteConsents : [])
            .filter((entry) => entry !== destination);
    values.remoteConsents = [...others, destination].slice(-MAX_CONSENTS);
}

/**
 * Removes the agreement for `destination` from the settings.
 *
 * @param {object} values The settings (changed in place).
 * @param {string} destination A destination key.
 */
function revokeConsent(values, destination) {
    values.remoteConsents = (isConsentList(values.remoteConsents) ? values.remoteConsents : [])
            .filter((entry) => entry !== destination);
}

module.exports = {
    INFERENCE, destinationKey, grantConsent, hasConsent, isConsentList, needsConsent, revokeConsent,
};
