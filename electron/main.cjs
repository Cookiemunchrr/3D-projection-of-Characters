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
const SIZES = { small: 190, medium: 270, large: 370, huge: 500 };
const VIEW_HEIGHT = 1.5; // keep in sync with src/renderer/stage.js
const ACTIONS = [
  ['Wave', 'wave'], ['Play a game', 'game'], ['Sit', 'sit'], ['Nap', 'sleep'],
  ['Bubble gum', 'gum'], ['Hack something', 'hack'], ['Jump', 'jump'], ['Take a walk', 'walk'],
];
const DEFAULT_SETTINGS = {
  size: 'medium',
  wander: true,
  chatter: true,
  alwaysOnTop: true,
  ghost: false,
  outline: true,
  physics: true,
  hologram: false,
  lowPower: false,
  zoom: 1,
  modelPath: null,
  position: null,
};

const rendererDir = path.join(__dirname, '..', 'dist', 'renderer');
const assetsDir = path.join(__dirname, '..', 'assets');
const isLinux = process.platform === 'linux';

let win = null;
let tray = null;
let settings = { ...DEFAULT_SETTINGS };
let settingsFile = '';
let modelLabel = 'Silver Wolf LV.999 (built-in)';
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

function windowSize() {
  const px = SIZES[settings.size];
  return { width: Math.round(px * 1.3), height: Math.round(px * VIEW_HEIGHT) };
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

function modelSpec(file) {
  if (!file) return null;
  allowedRoots.add(path.dirname(path.resolve(file)));
  const posix = path.resolve(file).split(path.sep).join('/').replace(/^\/+/, '');
  const url = `pet://model/_/${posix.split('/').map(encodeURIComponent).join('/')}`;
  return { url, ext: path.extname(file).slice(1).toLowerCase(), name: path.basename(file) };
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
  if (settings.alwaysOnTop) {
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
  win.once('ready-to-show', () => win.showInactive());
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
    if (!win || win.isDestroyed() || !win.isVisible()) return;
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
  const { modelPath, position, ...rest } = settings; // eslint-disable-line no-unused-vars
  return rest;
}

function buildMenu() {
  const models = findModels();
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
          label: path.basename(file),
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
      submenu: [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3].map((z) => ({
        label: `${Math.round(z * 100)}%`,
        type: 'radio',
        checked: Math.abs((settings.zoom || 1) - z) < 0.01,
        click: () => {
          settings.zoom = z;
          saveSettings();
          send({ type: 'settings', settings: publicSettings() });
          refreshMenu();
        },
      })),
    },
    { label: 'Do', submenu: ACTIONS.map(([label, name]) => ({ label, click: () => send({ type: 'action', name }) })) },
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
    { label: 'Low power (30 fps)', type: 'checkbox', checked: settings.lowPower, click: toggle('lowPower') },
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
  const old = win.getBounds();
  const size = windowSize();
  // keep the feet planted: same bottom-centre
  const bounds = {
    x: Math.round(old.x + old.width / 2 - size.width / 2),
    y: old.y + old.height - size.height,
    ...size,
  };
  win.setBounds(bounds);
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
    if (typeof file === 'string' && file) setModel(file);
  });

  ipcMain.on('pet:model-status', (_e, status) => {
    if (!status || typeof status !== 'object') return;
    if (status.ok) {
      modelLabel = String(status.label || 'Custom model').slice(0, 60);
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
  app.on('second-instance', () => {
    if (win && !win.isVisible()) win.showInactive();
  });

  app.whenReady().then(() => {
    loadSettings();
    for (const dir of modelDirs()) {
      allowedRoots.add(dir);
      try { fs.mkdirSync(dir, { recursive: true }); } catch { /* read-only install */ }
    }
    registerProtocol();
    registerIpc();
    if (process.platform === 'darwin' && app.dock) app.dock.hide();
    createWindow();
    createTray();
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
