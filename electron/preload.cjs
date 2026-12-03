// Narrow, explicit bridge between the pet renderer and the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('petHost', {
    init: () => ipcRenderer.invoke('pet:init'),
    setPosition: (x, y) => ipcRenderer.send('pet:set-position', x, y),
    setInteractive: (on) => ipcRenderer.send('pet:set-interactive', Boolean(on)),
    showMenu: () => ipcRenderer.send('pet:menu'),
    saveSettings: (patch) => ipcRenderer.send('pet:save-settings', patch),
    modelStatus: (status) => ipcRenderer.send('pet:model-status', status),
    reportFeelings: (feelings) => ipcRenderer.send('pet:feelings', feelings),
    chatClosed: () => ipcRenderer.send('pet:chat-closed'),
    dropFile: (file) => ipcRenderer.send('pet:model-path', webUtils.getPathForFile(file)),
    onTick: (cb) => ipcRenderer.on('pet:tick', (_e, tick) => cb(tick)),
    onCommand: (cb) => ipcRenderer.on('pet:command', (_e, command) => cb(command)),
    loadAgentState: () => ipcRenderer.invoke('pet:agent-load'),
    saveAgentState: (data) => ipcRenderer.send('pet:agent-save', data),
    askCompanion: (request) => ipcRenderer.invoke('pet:companion-ask', request),
    cancelCompanion: (requestId) => ipcRenderer.send('pet:companion-cancel', requestId),
});
