// Small JSON files on disk (settings.json, agent.json): bounded reads, and
// atomic writes (a temporary file renamed over the old one) so a crash or a
// full disk mid-write never leaves a half-written file behind.
const fs = require('node:fs');
const path = require('node:path');

/**
 * Returns the parsed contents of `file`, or null when it is missing, larger
 * than `maxBytes` or not valid JSON.
 *
 * @param {string} file Path.
 * @param {number} maxBytes Largest file accepted.
 * @return {unknown} Parsed value, or null.
 */
function readJsonFile(file, maxBytes) {
    try {
        if (fs.statSync(file).size > maxBytes) {
            console.warn(`[pet] ${path.basename(file)} is larger than ${maxBytes} bytes; ignored`);
            return null;
        }
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
}

/**
 * Writes `data` to `file` as JSON, atomically. Never throws: values that cannot
 * be written (cycles, BigInts), a failing disk and a temporary file that cannot
 * be cleaned up are reported and skipped; the previous file is left as it was.
 *
 * @param {string} file Path.
 * @param {unknown} data Value to write.
 * @param {number} maxBytes Largest file written, in UTF-8 bytes (the same measure readJsonFile uses).
 * @return {boolean} Whether the file was written.
 */
function writeJsonFile(file, data, maxBytes) {
    let text;
    try {
        text = JSON.stringify(data, null, 2);
    } catch (error) {
        console.warn(`[pet] could not serialize ${path.basename(file)}:`, error.message);
        return false;
    }
    // bytes, not characters: "é" or "狼" take two or three bytes on disk, and readJsonFile counts bytes
    if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > maxBytes) {
        console.warn(`[pet] ${path.basename(file)} would be empty or too large; not written`);
        return false;
    }
    const temporary = `${file}.${process.pid}.tmp`;
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(temporary, text);
        fs.renameSync(temporary, file);
        return true;
    } catch (error) {
        console.warn(`[pet] could not save ${path.basename(file)}:`, error.message);
        removeQuietly(temporary);
        return false;
    }
}

function removeQuietly(file) {
    try {
        fs.rmSync(file, { force: true });
    } catch (error) {
        // a stray temporary file is harmless (it is overwritten next time); the save already failed
        console.warn(`[pet] could not remove ${path.basename(file)}:`, error.message);
    }
}

module.exports = { readJsonFile, writeJsonFile };
