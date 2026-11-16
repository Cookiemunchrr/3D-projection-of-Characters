// Host bridge. In Electron, `window.petHost` (see electron/preload.cjs) moves
// the real desktop window. In a plain browser we fake a desktop so the same
// renderer can be previewed and tested without Electron.
import { VIEW_HEIGHT } from './stage.js';

export const SIZES = { small: 190, medium: 270, large: 370, huge: 500 };

export const DEFAULT_SETTINGS = {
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
};

// Keep in sync with widthFactor() / windowSize() in electron/main.cjs.
export function windowSizeFor(sizeName, halfWidth = 0, zoom = 1) {
  const px = SIZES[sizeName] || SIZES.medium;
  const factor = Math.min(3.4, Math.max(1.3, 2 * halfWidth * zoom * 1.06 + 0.12));
  return { width: Math.round(px * factor), height: Math.round(px * VIEW_HEIGHT) };
}

export function createHost() {
  return window.petHost ? electronHost(window.petHost) : webHost();
}

function electronHost(api) {
  return {
    isElectron: true,
    init: () => api.init(),
    setPosition: (x, y) => api.setPosition(Math.round(x), Math.round(y)),
    setInteractive: (on) => api.setInteractive(on),
    showMenu: () => api.showMenu(),
    saveSettings: (patch) => api.saveSettings(patch),
    modelStatus: (status) => api.modelStatus(status),
    dropFile: (file) => api.dropFile(file),
    onTick: (cb) => api.onTick(cb),
    onCommand: (cb) => api.onCommand(cb),
    pointerToScreen: (e) => ({ x: e.screenX, y: e.screenY }),
  };
}

function webHost() {
  document.body.classList.add('web');
  const pet = document.getElementById('pet');
  const params = new URLSearchParams(location.search);
  let settings = { ...DEFAULT_SETTINGS };
  try {
    Object.assign(settings, JSON.parse(localStorage.getItem('pet-settings') || '{}'));
  } catch { /* storage unavailable */ }
  if (params.get('size')) settings.size = params.get('size');
  for (const key of ['wander', 'chatter', 'outline', 'physics', 'hologram', 'lowPower']) {
    if (params.has(key)) settings[key] = params.get(key) !== '0';
  }
  if (params.get('zoom')) settings.zoom = Number(params.get('zoom')) || 1;
  if (params.has('fps')) settings.fps = Number(params.get('fps')) || 0;

  let halfWidth = 0;
  let size = windowSizeFor(settings.size);
  const bounds = { x: 0, y: 0, ...size };
  const cursor = { x: -9999, y: -9999 };
  const workArea = () => ({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight });
  const tickHandlers = [];
  const commandHandlers = [];
  const command = (c) => commandHandlers.forEach((cb) => cb(c));

  const applyBounds = () => {
    pet.style.width = `${bounds.width}px`;
    pet.style.height = `${bounds.height}px`;
    pet.style.transform = `translate(${bounds.x}px, ${bounds.y}px)`;
  };

  const save = () => {
    try { localStorage.setItem('pet-settings', JSON.stringify(settings)); } catch { /* ignore */ }
  };

  window.addEventListener('pointermove', (e) => { cursor.x = e.clientX; cursor.y = e.clientY; });
  setInterval(() => {
    const tick = { cursor: { ...cursor }, workArea: workArea(), bounds: { ...bounds } };
    tickHandlers.forEach((cb) => cb(tick));
  }, 50);

  const modelFromUrl = (url, name) => {
    const clean = (name || url).split(/[?#]/)[0];
    return { url, ext: clean.split('.').pop().toLowerCase(), name: clean.split('/').pop() };
  };

  // Tiny DOM menu standing in for the native tray / context menu.
  const showMenu = () => {
    document.getElementById('web-menu')?.remove();
    const menu = document.createElement('div');
    menu.id = 'web-menu';
    menu.style.cssText = `position:fixed;left:${Math.min(cursor.x, innerWidth - 190)}px;top:${Math.max(4, Math.min(cursor.y, innerHeight - 400))}px;`
      + 'z-index:10;background:#1b1830;border:1px solid #7d5cff;border-radius:8px;padding:6px;'
      + 'font-size:12px;color:#e8eaff;display:grid;gap:2px;min-width:170px;';
    const item = (label, fn) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.style.cssText = 'all:unset;padding:5px 9px;border-radius:5px;cursor:pointer;';
      b.onmouseenter = () => { b.style.background = '#35306a'; };
      b.onmouseleave = () => { b.style.background = ''; };
      b.onclick = () => { menu.remove(); fn(); };
      menu.appendChild(b);
    };
    for (const a of ['wave', 'game', 'sit', 'sleep', 'gum', 'hack', 'jump', 'walk', 'stretch', 'think', 'spin', 'cheer', 'bow']) {
      item(`Do: ${a}`, () => command({ type: 'action', name: a }));
    }
    for (const s of Object.keys(SIZES)) {
      item(`Size: ${s}`, () => {
        settings.size = s;
        save();
        size = windowSizeFor(s, halfWidth, settings.zoom);
        Object.assign(bounds, size);
        applyBounds();
        command({ type: 'settings', settings: { ...settings }, bounds: { ...bounds } });
      });
    }
    item(`Hologram look: ${settings.hologram ? 'on' : 'off'}`, () => {
      settings.hologram = !settings.hologram;
      save();
      command({ type: 'settings', settings: { ...settings } });
    });
    item('Built-in model', () => command({ type: 'model', model: null }));
    item('Load .vrm / .glb…', () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.vrm,.glb';
      input.onchange = () => {
        const f = input.files[0];
        if (f) command({ type: 'model', model: modelFromUrl(URL.createObjectURL(f), f.name) });
      };
      input.click();
    });
    document.body.appendChild(menu);
    setTimeout(() => window.addEventListener('pointerdown', (e) => {
      if (!menu.contains(e.target)) menu.remove();
    }, { once: true }));
  };

  return {
    isElectron: false,
    async init() {
      applyBounds();
      const wa = workArea();
      bounds.x = Math.round(wa.width * 0.5 - bounds.width / 2);
      bounds.y = wa.height - bounds.height;
      applyBounds();
      const modelUrl = params.get('model');
      return {
        settings: { ...settings },
        workArea: wa,
        bounds: { ...bounds },
        model: modelUrl ? modelFromUrl(modelUrl) : null,
        motion: params.get('motion') ? { ...modelFromUrl(params.get('motion')), audio: params.get('audio') || null } : null,
        idleMotions: params.getAll('idle').map((url) => ({ ...modelFromUrl(url), audio: null })),
        platform: 'web',
      };
    },
    setPosition(x, y) { bounds.x = x; bounds.y = y; applyBounds(); },
    setInteractive() {},
    showMenu,
    saveSettings(patch) { Object.assign(settings, patch); save(); },
    modelStatus(status) {
      // widen the stand-in "window" for wide models, feet planted
      halfWidth = status && status.ok && status.halfWidth > 0 ? Math.min(status.halfWidth, 2) : 0;
      const next = windowSizeFor(settings.size, halfWidth, settings.zoom);
      if (next.width === bounds.width && next.height === bounds.height) return;
      size = next;
      bounds.x = Math.round(bounds.x + bounds.width / 2 - next.width / 2);
      Object.assign(bounds, next);
      applyBounds();
      command({ type: 'settings', settings: { ...settings }, bounds: { ...bounds } });
    },
    dropFile(file) {
      const spec = modelFromUrl(URL.createObjectURL(file), file.name);
      if (spec.ext === 'vmd') { command({ type: 'motion', motion: { ...spec, audio: null }, play: true }); return; }
      command({ type: 'model', model: spec });
    },
    onTick(cb) { tickHandlers.push(cb); },
    onCommand(cb) { commandHandlers.push(cb); },
    pointerToScreen: (e) => ({ x: e.clientX, y: e.clientY }),
  };
}
