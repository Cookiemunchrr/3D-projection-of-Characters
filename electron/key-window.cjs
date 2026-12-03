// The small window that asks for an Anthropic API key. Sandboxed and
// context-isolated like the pet; only this window may use the key:* IPC
// channels, and the key goes straight to the credential store.
const path = require('node:path');
const { BrowserWindow, ipcMain } = require('electron');

const WIDTH = 420;
const HEIGHT = 230;

/**
 * Opens (or focuses) the key window and saves what the user enters.
 */
class KeyWindow {
    /**
     * Creates the window manager and registers its IPC handlers.
     *
     * @param {{credentials: CredentialStore, onSaved: () => void}} parts Where the key is stored, and what to do
     *         once it is.
     */
    constructor({ credentials, onSaved }) {
        this.#credentials = credentials;
        this.#onSaved = onSaved;
        ipcMain.handle('key:submit', (event, key) => this.#submit(event, key));
        ipcMain.on('key:cancel', (event) => {
            if (this.#isKeyPage(event)) {
                this.#window.close();
            }
        });
    }

    #credentials;
    #onSaved;
    #window = null;

    /** Shows the window. */
    open() {
        if (this.#window && !this.#window.isDestroyed()) {
            this.#window.focus();
            return;
        }
        this.#window = new BrowserWindow({
            width: WIDTH,
            height: HEIGHT,
            resizable: false,
            minimizable: false,
            maximizable: false,
            alwaysOnTop: true,
            title: 'Anthropic API key',
            webPreferences: {
                preload: path.join(__dirname, 'key-preload.cjs'),
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
            },
        });
        this.#window.setMenuBarVisibility(false);
        // nothing in this window may navigate or open other windows
        this.#window.webContents.on('will-navigate', (event) => event.preventDefault());
        this.#window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        this.#window.on('closed', () => {
            this.#window = null;
        });
        this.#window.loadFile(path.join(__dirname, 'key-entry.html'));
    }

    #isKeyPage(event) {
        const window = this.#window;
        return Boolean(window) && !window.isDestroyed() && event.sender === window.webContents
                && event.senderFrame === window.webContents.mainFrame;
    }

    #submit(event, key) {
        if (!this.#isKeyPage(event)) {
            throw new Error('not allowed');
        }
        try {
            this.#credentials.setKey('anthropic', key);
        } catch (error) {
            return { ok: false, message: error.code ? error.message : 'The key could not be saved.' };
        }
        this.#window.close();
        this.#onSaved();
        return { ok: true };
    }
}

module.exports = { KeyWindow };
