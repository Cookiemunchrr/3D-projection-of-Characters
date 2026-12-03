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
 * be written (cycles, BigInts) or a failing disk are reported and skipped.
 *
 * @param {string} file Path.
 * @param {unknown} data Value to write.
 * @param {number} maxBytes Largest text written.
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
    if (typeof text !== 'string' || text.length > maxBytes) {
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
        fs.rmSync(temporary, { force: true });
        return false;
    }
}

module.exports = { readJsonFile, writeJsonFile };
