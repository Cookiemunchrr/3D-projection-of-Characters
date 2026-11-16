// Desktop pet — Electron main process.
// Owns the transparent always-on-top window, the tray / context menu, model
// discovery and the `pet://` protocol the renderer loads everything through.
const {
  app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, net, protocol, screen, shell,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const MODEL_EXTENSIONS = ['pmx', 'pmd', 'vrm', 'glb', 'gltf'];
const MOTION_EXTENSIONS = ['vmd'];
const AUDIO_EXTENSIONS = ['wav', 'mp3', 'ogg', 'm4a', 'flac'];
const SIZES = { small: 190, medium: 270, large: 370, huge: 500 };
const VIEW_HEIGHT = 1.5; // keep in sync with src/renderer/stage.js
// Moves every character has, as they are grouped in the "Do" menu. A model's
// own moves are added under its name (the renderer says which, see
// src/renderer/characters.js).
const NEUTRAL_MOVES = {
  Reactions: [
    ['Wave', 'wave'], ['Nod', 'nod'], ['Shrug', 'shrug'], ['Laugh', 'laugh'],
    ['Cheer', 'cheer'], ['Clap', 'clap'], ['Bow', 'bow'], ['Jump', 'jump'],
  ],
  Idle: [
    ['Stretch', 'stretch'], ['Think', 'think'], ['Rock on her heels', 'rock'], ['Lean in', 'peek'],
    ['Swing a foot', 'kick'], ['Spin', 'spin'], ['Look around', 'look'],
    ['Sit', 'sit'], ['Nap', 'sleep'], ['Take a walk', 'walk'],
  ],
};
const FRAME_RATES = [['30 fps (low power)', 30], ['60 fps', 60], ['Display refresh rate (smoothest)', 0]];
const DEFAULT_SETTINGS = {
  size: 'medium',
  wander: true,
  chatter: true,
  alwaysOnTop: true,
  ghost: false,
  outline: true,
  physics: true,
  hologram: false,
  fps: 60, // 30, 60, or 0 = every display frame
  zoom: 1,
  modelPath: null,
  motionPath: null, // .vmd played by "Dance"
  motionSound: true,
  autoDance: false,
  modelHalfWidth: 0, // half the model's width at rest, in body heights
  position: null,
};

const rendererDir = path.join(__dirname, '..', 'dist', 'renderer');
const assetsDir = path.join(__dirname, '..', 'assets');
const isLinux = process.platform === 'linux';
// Automated runs: keep the window off the screen entirely (it still renders).
const hidden = Boolean(process.env.PET_HIDDEN);

let win = null;
let tray = null;
let settings = { ...DEFAULT_SETTINGS };
let settingsFile = '';
let modelLabel = 'Silver Wolf LV.999 (built-in)';
let character = { name: '', moves: [] }; // the current model's own moves
let tickTimer = null;
let saveTimer = null;
const allowedRoots = new Set();

protocol.registerSchemesAsPrivileged([{
  scheme: 'pet',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}]);

if (isLinux) app.commandLine.appendSwitch('enable-transparent-visuals');
if (process.env.PET_SOFTWARE_GL) {
  // CI / headless boxes without a GPU.
  app.commandLine.appendSwitch('use-angle', 'swiftshader');
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
}

// ---- settings -----------------------------------------------------------------

function loadSettings() {
  settingsFile = path.join(app.getPath('userData'), 'settings.json');
  try {
    settings = { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) };
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
  if (!SIZES[settings.size]) settings.size = DEFAULT_SETTINGS.size;
  if (settings.lowPower) settings.fps = 30; // setting from before the frame-rate menu
  delete settings.lowPower;
  if (!FRAME_RATES.some(([, fps]) => fps === settings.fps)) settings.fps = DEFAULT_SETTINGS.fps;
}

function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
      fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
    } catch (err) {
      console.warn('[pet] could not save settings:', err.message);
    }
  }, 1000);
}

// Window width in body heights: wide enough for the model at rest (wings,
// big hair, props), never narrower than the classic 1.3.
function widthFactor() {
  const half = Number(settings.modelHalfWidth) || 0;
  return Math.min(3.4, Math.max(1.3, 2 * half * (settings.zoom || 1) * 1.06 + 0.12));
}

function windowSize() {
  const px = SIZES[settings.size];
  return { width: Math.round(px * widthFactor()), height: Math.round(px * VIEW_HEIGHT) };
}

// Apply the current size / zoom / model width to the window, feet planted.
function resizeWindow() {
  if (!win || win.isDestroyed()) return null;
  const old = win.getBounds();
  const size = windowSize();
  if (old.width === size.width && old.height === size.height) return null;
  const bounds = {
    x: Math.round(old.x + old.width / 2 - size.width / 2),
    y: old.y + old.height - size.height,
    ...size,
  };
  win.setBounds(bounds);
  return bounds;
}

// ---- models -------------------------------------------------------------------

function modelDirs() {
  const dirs = [path.join(app.getPath('userData'), 'models')];
  if (!app.isPackaged) dirs.unshift(path.join(app.getAppPath(), 'models'));
  return dirs;
}

function isModelFile(file) {
  return MODEL_EXTENSIONS.includes(path.extname(file).slice(1).toLowerCase());
}

function findModels() {
  const found = [];
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 3) walk(full, depth + 1);
      else if (entry.isFile() && isModelFile(entry.name)) found.push(full);
    }
  };
  for (const dir of modelDirs()) walk(dir, 0);
  return found.sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
}

// "Folder/model.pmx": downloads tend to name the folder after the character
// and the file something generic, so the folder is what tells models apart.
function modelMenuLabel(file) {
  for (const dir of modelDirs()) {
    const rel = path.relative(dir, file);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      const parts = rel.split(path.sep);
      return parts.slice(-2).join('/');
    }
  }
  return path.basename(file);
}

function modelSpec(file) {
  if (!file) return null;
  allowedRoots.add(path.dirname(path.resolve(file)));
  return { url: fileUrl(file), ext: path.extname(file).slice(1).toLowerCase(), name: path.basename(file) };
}

function currentModelSpec() {
  if (settings.modelPath && fs.existsSync(settings.modelPath)) return modelSpec(settings.modelPath);
  if (settings.modelPath === null) {
    // First run: adopt a model dropped into the models folder, if there is one.
    const [first] = findModels();
    if (first) {
      settings.modelPath = first;
      saveSettings();
      return modelSpec(first);
    }
  }
  return null;
}

// ---- motions --------------------------------------------------------------------

function motionDirs() {
  const dirs = [path.join(app.getPath('userData'), 'motions')];
  if (!app.isPackaged) dirs.unshift(path.join(app.getAppPath(), 'motions'));
  return dirs;
}

function isMotionFile(file) {
  return MOTION_EXTENSIONS.includes(path.extname(file).slice(1).toLowerCase());
}

// Motions are picked up from the motions folders and from next to the models.
function findMotions() {
  const found = [];
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 3) walk(full, depth + 1);
      else if (entry.isFile() && isMotionFile(entry.name)) found.push(full);
    }
  };
  for (const dir of [...motionDirs(), ...modelDirs()]) walk(dir, 0);
  return found.sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
}

// Motions kept in a folder called "idle" (or named like one) are short clips
// she plays on her own between other things, rather than dances to pick.
function isIdleMotion(file) {
  const parts = path.resolve(file).split(path.sep).map((p) => p.toLowerCase());
  const name = parts.pop();
  return parts.includes('idle') || /idle|待機|待机|standby/.test(name);
}

function idleMotionSpecs() {
  return findMotions().filter(isIdleMotion).map((file) => ({ ...motionSpec(file), audio: null }));
}

function fileUrl(file) {
  const posix = path.resolve(file).split(path.sep).join('/').replace(/^\/+/, '');
  return `pet://model/_/${posix.split('/').map(encodeURIComponent).join('/')}`;
}

// The soundtrack is whatever audio file sits next to the motion (same name wins).
function motionAudio(file) {
  let names;
  try { names = fs.readdirSync(path.dirname(file)); } catch { return null; }
  const audio = names.filter((n) => AUDIO_EXTENSIONS.includes(path.extname(n).slice(1).toLowerCase()));
  if (!audio.length) return null;
  const stem = path.basename(file, path.extname(file)).toLowerCase();
  const match = audio.find((n) => path.basename(n, path.extname(n)).toLowerCase() === stem) || audio.sort()[0];
  return path.join(path.dirname(file), match);
}

function motionSpec(file) {
  if (!file) return null;
  allowedRoots.add(path.dirname(path.resolve(file)));
  const audio = motionAudio(file);
  return { url: fileUrl(file), ext: 'vmd', name: path.basename(file), audio: audio ? fileUrl(audio) : null };
}

function currentMotionSpec() {
  if (settings.motionPath && fs.existsSync(settings.motionPath)) return motionSpec(settings.motionPath);
  if (settings.motionPath === null) {
    const [first] = findMotions().filter((file) => !isIdleMotion(file));
    if (first) {
      settings.motionPath = first;
      saveSettings();
      return motionSpec(first);
    }
  }
  return null;
}

function motionMenuLabel(file) {
  for (const dir of [...motionDirs(), ...modelDirs()]) {
    const rel = path.relative(dir, file);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).slice(-2).join('/');
  }
  return path.basename(file);
}

function playMotion(file) {
  if (!file || !isMotionFile(file) || !fs.existsSync(file)) {
    dialog.showErrorBox('Desktop Pet', `Not a motion file:\n${file}\n\nUse a .vmd (MMD motion).`);
    return;
  }
  settings.motionPath = file;
  saveSettings();
  send({ type: 'motion', motion: motionSpec(file), play: true });
  refreshMenu();
}

async function pickMotion() {
  const result = await dialog.showOpenDialog({
    title: 'Choose a motion',
    properties: ['openFile'],
    filters: [{ name: 'MMD motions', extensions: MOTION_EXTENSIONS }],
  });
  if (!result.canceled && result.filePaths[0]) playMotion(result.filePaths[0]);
}

function setModel(file) {
  if (file && (!isModelFile(file) || !fs.existsSync(file))) {
    dialog.showErrorBox('Desktop Pet', `Not a supported model file:\n${file}\n\nUse ${MODEL_EXTENSIONS.map((e) => `.${e}`).join(', ')}.`);
    return;
  }
  settings.modelPath = file || '';
  saveSettings();
  send({ type: 'model', model: modelSpec(file) });
  refreshMenu();
}

async function pickModel() {
  const result = await dialog.showOpenDialog({
    title: 'Choose a model',
    properties: ['openFile'],
    filters: [{ name: '3D character models', extensions: MODEL_EXTENSIONS }],
  });
  if (!result.canceled && result.filePaths[0]) setModel(result.filePaths[0]);
}

// ---- pet:// protocol ------------------------------------------------------------

function insideDir(file, dir) {
  const rel = path.relative(dir, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// MMD files reference textures with backslashes and inconsistent case.
function resolveLoose(file) {
  if (fs.existsSync(file)) return file;
  const parts = file.split(path.sep);
  let current = parts.shift() || path.sep;
  if (current === '') current = path.sep;
  for (const part of parts) {
    if (!part) continue;
    const exact = path.join(current, part);
    if (fs.existsSync(exact)) { current = exact; continue; }
    let match = null;
    try {
      match = fs.readdirSync(current).find((n) => n.toLowerCase() === part.toLowerCase());
    } catch { /* unreadable */ }
    if (!match) return null;
    current = path.join(current, match);
  }
  return current;
}

function registerProtocol() {
  protocol.handle('pet', async (request) => {
    try {
      const url = new URL(request.url);
      const pathname = decodeURIComponent(url.pathname).replace(/\\/g, '/');
      let file = null;
      if (url.host === 'app') {
        file = path.join(rendererDir, path.normalize(pathname));
        if (!insideDir(file, rendererDir)) return new Response('forbidden', { status: 403 });
      } else if (url.host === 'model') {
        const rest = pathname.replace(/^\/_\//, '');
        file = path.resolve(/^[A-Za-z]:\//.test(rest) ? rest : `/${rest}`);
        if (![...allowedRoots].some((dir) => insideDir(file, dir))) {
          return new Response('forbidden', { status: 403 });
        }
        file = resolveLoose(file);
      }
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        return new Response('not found', { status: 404 });
      }
      return net.fetch(pathToFileURL(file).toString());
    } catch (err) {
      return new Response(String(err), { status: 500 });
    }
  });
}

// ---- window ---------------------------------------------------------------------

function workAreaFor(bounds) {
  const display = screen.getDisplayNearestPoint({
    x: Math.round(bounds.x + bounds.width / 2),
    y: Math.round(bounds.y + bounds.height / 2),
  });
  return display.workArea;
}

function send(command) {
  if (win && !win.isDestroyed()) win.webContents.send('pet:command', command);
}

function applyTopmost() {
  if (!win) return;
  if (settings.alwaysOnTop && !hidden) {
    win.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } else {
    win.setAlwaysOnTop(false);
    win.setVisibleOnAllWorkspaces(false);
  }
}

function applyMouseMode(interactive) {
  if (!win || win.isDestroyed()) return;
  if (settings.ghost) {
    win.setIgnoreMouseEvents(true, { forward: false });
  } else if (isLinux) {
    // No event forwarding on Linux: the pet's window always takes the mouse.
    win.setIgnoreMouseEvents(false);
  } else {
    win.setIgnoreMouseEvents(!interactive, { forward: true });
  }
}

function createWindow() {
  const size = windowSize();
  const primary = screen.getPrimaryDisplay().workArea;
  let x = Math.round(primary.x + primary.width * 0.75 - size.width / 2);
  let y = primary.y + primary.height - size.height;
  let fresh = true;
  if (settings.position) {
    const onScreen = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return settings.position.x + size.width > a.x && settings.position.x < a.x + a.width
        && settings.position.y + size.height > a.y && settings.position.y < a.y + a.height + size.height;
    });
    if (onScreen) { x = settings.position.x; y = settings.position.y; fresh = false; }
  }

  win = new BrowserWindow({
    x, y, ...size,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    show: false,
    title: 'Desktop Pet',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.fresh = fresh;
  applyTopmost();
  applyMouseMode(false);
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => { if (!hidden) win.showInactive(); });
  win.on('closed', () => {
    win = null;
    if (!tray) app.quit(); // nothing left to reopen it from
  });
  // never navigate away from the bundled page or open new windows
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadURL('pet://app/index.html');

  clearInterval(tickTimer);
  tickTimer = setInterval(() => {
    if (!win || win.isDestroyed() || (!win.isVisible() && !hidden)) return;
    const bounds = win.getBounds();
    win.webContents.send('pet:tick', {
      cursor: screen.getCursorScreenPoint(),
      workArea: workAreaFor(bounds),
      bounds,
    });
  }, 50);
}

// ---- menu -----------------------------------------------------------------------

function toggle(key, after) {
  return (item) => {
    settings[key] = item.checked;
    saveSettings();
    if (after) after();
    send({ type: 'settings', settings: publicSettings() });
    refreshMenu();
  };
}

function publicSettings() {
  const { modelPath, modelHalfWidth, motionPath, position, ...rest } = settings; // eslint-disable-line no-unused-vars
  return rest;
}

function buildMenu() {
  const models = findModels();
  const motions = findMotions();
  const builtin = !settings.modelPath || !fs.existsSync(settings.modelPath);
  const login = app.isPackaged && !isLinux ? [{
    label: 'Start at login',
    type: 'checkbox',
    checked: app.getLoginItemSettings().openAtLogin,
    click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
  }] : [];

  return Menu.buildFromTemplate([
    { label: modelLabel, enabled: false },
    { type: 'separator' },
    {
      label: 'Model',
      submenu: [
        { label: 'Built-in Silver Wolf', type: 'radio', checked: builtin, click: () => setModel(null) },
        ...models.map((file) => ({
          label: modelMenuLabel(file),
          type: 'radio',
          checked: !builtin && path.resolve(file) === path.resolve(settings.modelPath),
          click: () => setModel(file),
        })),
        ...(!builtin && !models.some((f) => path.resolve(f) === path.resolve(settings.modelPath))
          ? [{ label: path.basename(settings.modelPath), type: 'radio', checked: true }] : []),
        { type: 'separator' },
        { label: 'Load model file… (.pmx .vrm .glb)', click: pickModel },
        {
          label: 'Open models folder',
          click: () => {
            const dir = modelDirs()[0];
            fs.mkdirSync(dir, { recursive: true });
            shell.openPath(dir);
          },
        },
      ],
    },
    {
      label: 'Size',
      submenu: Object.keys(SIZES).map((name) => ({
        label: name[0].toUpperCase() + name.slice(1),
        type: 'radio',
        checked: settings.size === name,
        click: () => setSize(name),
      })),
    },
    {
      label: 'Model zoom',
      submenu: [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.5, 1.75, 2].map((z) => ({
        label: `${Math.round(z * 100)}%`,
        type: 'radio',
        checked: Math.abs((settings.zoom || 1) - z) < 0.01,
        click: () => {
          settings.zoom = z;
          saveSettings();
          const bounds = resizeWindow();
          send({ type: 'settings', settings: publicSettings(), ...(bounds ? { bounds } : {}) });
          refreshMenu();
        },
      })),
    },
    {
      label: 'Do',
      submenu: [
        ...Object.entries(NEUTRAL_MOVES).flatMap(([group, moves], index) => [
          ...(index ? [{ type: 'separator' }] : []),
          { label: group, enabled: false },
          ...moves.map(([label, name]) => ({ label, click: () => send({ type: 'action', name }) })),
        ]),
        ...(character.moves.length ? [
          { type: 'separator' },
          { label: character.name ? `${character.name}'s own` : 'Her own', enabled: false },
          ...character.moves.map(([name, label]) => ({ label, click: () => send({ type: 'action', name }) })),
        ] : []),
      ],
    },
    {
      label: 'Dance (.vmd motion)',
      submenu: [
        { label: 'Dance now', enabled: Boolean(settings.motionPath), click: () => send({ type: 'action', name: 'dance' }) },
        { type: 'separator' },
        ...motions.map((file) => ({
          label: motionMenuLabel(file) + (isIdleMotion(file) ? '  (idle clip)' : ''),
          type: 'radio',
          checked: Boolean(settings.motionPath) && path.resolve(file) === path.resolve(settings.motionPath),
          click: () => playMotion(file),
        })),
        ...(settings.motionPath && fs.existsSync(settings.motionPath)
          && !motions.some((f) => path.resolve(f) === path.resolve(settings.motionPath))
          ? [{ label: path.basename(settings.motionPath), type: 'radio', checked: true, click: () => playMotion(settings.motionPath) }] : []),
        ...(motions.length || settings.motionPath ? [{ type: 'separator' }] : []),
        { label: 'Load motion file… (.vmd)', click: pickMotion },
        {
          label: 'Open motions folder',
          click: () => {
            const dir = motionDirs()[0];
            fs.mkdirSync(path.join(dir, 'idle'), { recursive: true });
            shell.openPath(dir);
          },
        },
        { label: 'Rescan idle clips', click: () => send({ type: 'idle-motions', motions: idleMotionSpecs() }) },
        { type: 'separator' },
        { label: 'Play the motion\'s music', type: 'checkbox', checked: settings.motionSound !== false, click: toggle('motionSound') },
        { label: 'Dance on her own sometimes (silent)', type: 'checkbox', checked: Boolean(settings.autoDance), click: toggle('autoDance') },
      ],
    },
    { type: 'separator' },
    { label: 'Wander around', type: 'checkbox', checked: settings.wander, click: toggle('wander') },
    { label: 'Speech bubbles', type: 'checkbox', checked: settings.chatter, click: toggle('chatter') },
    { label: 'Always on top', type: 'checkbox', checked: settings.alwaysOnTop, click: toggle('alwaysOnTop', applyTopmost) },
    {
      label: 'Click-through (ignore mouse)',
      type: 'checkbox',
      checked: settings.ghost,
      click: toggle('ghost', () => applyMouseMode(false)),
    },
    { label: 'Toon outline', type: 'checkbox', checked: settings.outline, click: toggle('outline') },
    { label: 'Hair / cloth physics', type: 'checkbox', checked: settings.physics, click: toggle('physics') },
    { label: 'Hologram projection look', type: 'checkbox', checked: settings.hologram, click: toggle('hologram') },
    {
      label: 'Frame rate',
      submenu: FRAME_RATES.map(([label, fps]) => ({
        label,
        type: 'radio',
        checked: settings.fps === fps,
        click: () => {
          settings.fps = fps;
          saveSettings();
          send({ type: 'settings', settings: publicSettings() });
          refreshMenu();
        },
      })),
    },
    ...login,
    { type: 'separator' },
    { label: 'Bring back to this screen', click: () => send({ type: 'reset-position' }) },
    {
      label: win && win.isVisible() ? 'Hide' : 'Show',
      click: () => {
        if (!win) createWindow();
        else if (win.isVisible()) { win.hide(); send({ type: 'pause', paused: true }); }
        else { win.showInactive(); send({ type: 'pause', paused: false }); }
        refreshMenu();
      },
    },
    { label: 'Quit', click: () => app.quit() },
  ]);
}

function refreshMenu() {
  if (tray) {
    tray.setContextMenu(buildMenu());
    tray.setToolTip(`Desktop Pet — ${modelLabel}`);
  }
}

function setSize(name) {
  if (!win || !SIZES[name]) return;
  settings.size = name;
  saveSettings();
  const bounds = resizeWindow() || win.getBounds();
  send({ type: 'settings', settings: publicSettings(), bounds });
  refreshMenu();
}

function createTray() {
  const file = path.join(assetsDir, process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png');
  let image = nativeImage.createFromPath(file);
  if (image.isEmpty()) image = nativeImage.createFromPath(path.join(assetsDir, 'tray.png'));
  try {
    tray = new Tray(image);
    tray.on('click', () => tray.popUpContextMenu());
    refreshMenu();
  } catch (err) {
    // Some Linux desktops have no tray; the right-click menu still works.
    console.warn('[pet] tray unavailable:', err.message);
  }
}

// ---- ipc ------------------------------------------------------------------------

function registerIpc() {
  ipcMain.handle('pet:init', () => {
    const bounds = win.getBounds();
    return {
      settings: publicSettings(),
      workArea: workAreaFor(bounds),
      bounds,
      model: currentModelSpec(),
      motion: currentMotionSpec(),
      idleMotions: idleMotionSpecs(),
      platform: process.platform,
      fresh: win.fresh,
    };
  });

  ipcMain.on('pet:set-position', (_e, x, y) => {
    if (!win || win.isDestroyed() || !Number.isFinite(x) || !Number.isFinite(y)) return;
    // setBounds (not setPosition) so fractional display scaling can't make the
    // window creep in size.
    win.setBounds({ x: Math.round(x), y: Math.round(y), ...windowSize() });
    settings.position = { x: Math.round(x), y: Math.round(y) };
    saveSettings();
  });

  ipcMain.on('pet:set-interactive', (_e, interactive) => applyMouseMode(Boolean(interactive)));

  ipcMain.on('pet:menu', () => {
    if (win) buildMenu().popup({ window: win });
  });

  ipcMain.on('pet:save-settings', (_e, patch) => {
    if (!patch || typeof patch !== 'object') return;
    for (const key of ['wander', 'chatter', 'outline', 'physics']) {
      if (typeof patch[key] === 'boolean') settings[key] = patch[key];
    }
    saveSettings();
    refreshMenu();
  });

  ipcMain.on('pet:model-path', (_e, file) => {
    if (typeof file !== 'string' || !file) return;
    if (isMotionFile(file)) playMotion(file);
    else setModel(file);
  });

  ipcMain.on('pet:model-status', (_e, status) => {
    if (!status || typeof status !== 'object') return;
    if (status.ok) {
      modelLabel = String(status.label || 'Custom model').slice(0, 60);
      const who = status.character && typeof status.character === 'object' ? status.character : {};
      character = {
        name: typeof who.name === 'string' ? who.name.slice(0, 40) : '',
        moves: (Array.isArray(who.moves) ? who.moves : [])
          .filter((m) => Array.isArray(m) && /^[a-z]{1,20}$/.test(m[0]) && typeof m[1] === 'string')
          .slice(0, 12)
          .map(([name, label]) => [name, label.slice(0, 40)]),
      };
      const half = Number(status.halfWidth);
      settings.modelHalfWidth = Number.isFinite(half) && half > 0 ? Math.min(half, 2) : 0;
      saveSettings();
      const bounds = resizeWindow();
      if (bounds) send({ type: 'settings', settings: publicSettings(), bounds });
    } else {
      modelLabel = 'Silver Wolf LV.999 (built-in)';
      console.warn('[pet] model failed to load:', status.error);
    }
    refreshMenu();
  });
}

// ---- lifecycle ------------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Running the app again talks to the pet that is already up:
  //   electron . --do=dance        any move by name (wave, sit, stretch, pray, …)
  //   electron . --model=<file>    switch model      --motion=<file>   dance to a .vmd
  app.on('second-instance', (_event, argv) => {
    if (win && !win.isVisible() && !hidden) win.showInactive();
    for (const arg of argv) {
      const match = /^--(do|model|motion)=(.+)$/.exec(arg);
      if (!match) continue;
      const [, kind, value] = match;
      if (kind === 'do' && /^[a-z]{1,20}$/.test(value)) send({ type: 'action', name: value }); // unknown names are ignored by the pet
      else if (kind === 'model') setModel(path.resolve(value));
      else if (kind === 'motion') playMotion(path.resolve(value));
    }
  });

  app.whenReady().then(() => {
    loadSettings();
    for (const dir of [...modelDirs(), ...motionDirs()]) {
      allowedRoots.add(dir);
      try { fs.mkdirSync(dir, { recursive: true }); } catch { /* read-only install */ }
    }
    registerProtocol();
    registerIpc();
    if (process.platform === 'darwin' && app.dock) app.dock.hide();
    createWindow();
    if (!hidden) createTray();
    screen.on('display-metrics-changed', () => send({ type: 'settings', settings: publicSettings() }));
  });

  // Tray app: closing the window must not quit on any platform.
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => {
    clearInterval(tickTimer);
    clearTimeout(saveTimer);
    try { fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2)); } catch { /* ignore */ }
  });
}
