// Preload for the API-key window (key-entry.html). The page runs no script of
// its own; this wires the form from the isolated world and hands the key to
// the main process, which encrypts it (credential-store.cjs). Nothing is
// exposed to the page.
const { ipcRenderer } = require('electron');

window.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('key-form');
    const input = document.getElementById('key');
    const status = document.getElementById('status');
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        status.textContent = '';
        const result = await ipcRenderer.invoke('key:submit', input.value);
        input.value = '';
        if (!result || !result.ok) {
            status.textContent = (result && result.message) || 'The key could not be saved.';
        }
    });
    document.getElementById('cancel').addEventListener('click', () => ipcRenderer.send('key:cancel'));
});
