// Pet behaviour: a small state machine that decides what the pet does and
// where its window sits on the desktop (walking, being dragged, falling).
import * as THREE from 'three';
import { VIEW_BOTTOM } from './stage.js';
import { line, greeting } from './lines.js';
import { NEUTRAL, CHARACTERS } from './characters.js';

const clamp = THREE.MathUtils.clamp;
const rand = (a, b) => a + Math.random() * (b - a);
const WALK_YAW = 1.12;

// state → [clip, min seconds, max seconds]
const GROUND_STATES = {
  idle: ['idle', 3, 8],
  smug: ['smug', 4, 9],
  look: ['look', 3.5, 6],
  sit: ['sit', 8, 18],
  game: ['game', 14, 34],
  sleep: ['sleep', 25, 60],
  gum: ['gum', 4.4, 4.4],
  hack: ['hack', 4, 7],
  wave: ['wave', 1.9, 1.9],
  jump: ['jump', 1.1, 1.1],
  land: ['land', 0.5, 0.5],
  // idle variety
  stretch: ['stretch', 3.5, 3.5],
  think: ['think', 4, 7.5],
  rock: ['rock', 4.5, 8],
  peek: ['peek', 3, 5],
  kick: ['kick', 1.75, 1.75],
  spin: ['spin', 1.7, 1.7],
  // reactions
  shrug: ['shrug', 1.35, 1.35],
  nod: ['nod', 1.3, 1.3],
  laugh: ['laugh', 2.2, 2.2],
  cheer: ['cheer', 1.95, 1.95],
  clap: ['clap', 2.4, 2.4],
  bow: ['bow', 2.3, 2.3],
  // character moves (see characters.js)
  pray: ['pray', 4.5, 8],
  curtsy: ['curtsy', 2.6, 2.6],
  // a loaded .vmd motion plays over this (see main.js); lasts as long as the motion
  dance: ['idle', 30, 30],
  // ...and so does an idle clip from the motion library (motions/idle)
  clip: ['idle', 10, 10],
};
const SEATED = new Set(['sit', 'game', 'sleep']);
// standing states in which she turns a little toward the cursor
const FACING = new Set(['idle', 'smug', 'wave', 'think', 'shrug', 'nod', 'laugh', 'cheer', 'clap', 'pray', 'curtsy']);

export class Brain {
  constructor({ host, animator, bubble }) {
    this.host = host;
    this.animator = animator;
    this.bubble = bubble;
    this.settings = {};
    this.metrics = null;
    this.ppu = 180;
    this.size = { width: 300, height: 400 };
    this.workArea = { x: 0, y: 0, width: 1280, height: 720 };
    this.pos = { x: 0, y: 0 };
    this.vel = { x: 0, y: 0 };
    this.cursor = { x: -9999, y: -9999 };
    this.cursorMovedAt = 0;
    this.yaw = 0;
    this.targetYaw = 0;
    this.state = 'idle';
    this.stateTime = 0;
    this.stateDuration = 4;
    this.walk = null;
    this.phase = 0;
    this.swing = 0;
    this.swingVel = 0;
    this.drag = null;
    this.joyBoost = 0;
    this.seatSide = 1;
    this.petMeter = 0;
    this.nextChatter = rand(25, 60);
    this.nextSideLine = rand(6, 12);
    this.danceDuration = 0; // seconds; 0 = no motion loaded for the current model
    this.clipDuration = 0; // seconds; 0 = no idle clip ready
    this.character = CHARACTERS[0]; // set from the model (see characters.js)
    this.clicks = 0;
    this.spinFrom = 0;
    this.time = 0;
    this.motion = { x: 0, y: 0 }; // body heights / s, for secondary motion
    this.ctx = { m: null, phase: 0, swing: 0, gum: 0, pop: 0, look: { yaw: 0, pitch: 0 } };
    this.lookPoint = new THREE.Vector3(0, 0.8, 3);
    this.lastSentPos = { x: NaN, y: NaN };
  }

  // ---- geometry ----------------------------------------------------------

  get groundY() {
    return this.workArea.y + this.workArea.height - this.size.height;
  }

  get xLimits() {
    const body = 0.24 * this.ppu;
    const half = this.size.width / 2;
    return {
      min: this.workArea.x - (half - body),
      max: this.workArea.x + this.workArea.width - half - body,
    };
  }

  get onGround() {
    return this.state !== 'drag' && this.state !== 'fall';
  }

  configure({ bounds, workArea, ppu, metrics, settings }) {
    if (bounds) {
      this.size = { width: bounds.width, height: bounds.height };
      this.pos.x = bounds.x;
      this.pos.y = bounds.y;
    }
    if (workArea) this.workArea = workArea;
    if (ppu) this.ppu = ppu;
    if (metrics) { this.metrics = metrics; this.ctx.m = metrics; }
    if (settings) this.settings = settings;
  }

  /** Called when the window was resized: keep the feet where they were. */
  resized(bounds) {
    const footX = this.pos.x + this.size.width / 2;
    const footY = this.pos.y + this.size.height;
    this.size = { width: bounds.width, height: bounds.height };
    this.pos.x = footX - this.size.width / 2;
    this.pos.y = footY - this.size.height;
    this.#clampToScreen();
  }

  tick({ cursor, workArea }) {
    if (cursor && (cursor.x !== this.cursor.x || cursor.y !== this.cursor.y)) {
      this.cursor = cursor;
      this.cursorMovedAt = this.time;
    }
    if (workArea) this.workArea = workArea;
  }

  resetPosition() {
    this.pos.x = this.workArea.x + this.workArea.width * 0.72 - this.size.width / 2;
    this.pos.y = this.groundY - 260;
    this.vel.x = 0;
    this.vel.y = 0;
    this.#enterFall();
  }

  // ---- state machine -----------------------------------------------------

  enter(state, { fade } = {}) {
    const wasSeated = SEATED.has(this.state);
    const spec = GROUND_STATES[state];
    if (!wasSeated) this.seatSide = Math.random() < 0.5 ? -1 : 1;
    this.state = state;
    this.stateTime = 0;
    this.walk = null;
    this.ctx.gum = 0;
    this.ctx.pop = 0;
    if (spec) {
      this.stateDuration = rand(spec[1], spec[2]);
      this.animator.play(spec[0], fade ?? (wasSeated || SEATED.has(state) ? 0.5 : 0.28));
      // seated poses are shown in 3/4 view
      this.targetYaw = SEATED.has(state) ? this.seatSide * 0.55 : 0;
    }
    if (state === 'dance') this.stateDuration = this.danceDuration;
    if (state === 'clip') this.stateDuration = this.clipDuration;
    if (state === 'spin') {
      this.spinFrom = this.yaw;
      this.spinDir = Math.random() < 0.5 ? -1 : 1;
    }
    if ((state === 'stretch' || state === 'pray' || state === 'curtsy') && Math.random() < 0.4) this.say(line(state));
    if (state === 'hack' && Math.random() < 0.7) this.say(line('hack'));
    if (state === 'sleep') this.say(line('sleep'), { ms: 3000 });
    this.nextSideLine = rand(6, 12);
  }

  #enterWalk(targetX) {
    const lim = this.xLimits;
    let target = targetX;
    if (target === undefined) {
      const span = rand(0.6, 2.4) * this.ppu * (Math.random() < 0.5 ? -1 : 1);
      target = this.pos.x + span;
      if (target < lim.min || target > lim.max) target = this.pos.x - span;
    }
    target = clamp(target, lim.min, lim.max);
    if (Math.abs(target - this.pos.x) < 24) { this.enter('idle'); return; }
    const wasSeated = SEATED.has(this.state);
    this.state = 'walk';
    this.stateTime = 0;
    this.walk = { target, dir: Math.sign(target - this.pos.x) };
    this.targetYaw = this.walk.dir * WALK_YAW;
    this.animator.play('walk', wasSeated ? 0.5 : 0.3);
    if (Math.random() < 0.12) this.say(line('walk'));
  }

  #enterFall() {
    this.state = 'fall';
    this.stateTime = 0;
    this.targetYaw = 0;
    this.animator.play('fall', 0.15);
  }

  #next() {
    const hour = new Date().getHours();
    const night = hour >= 23 || hour < 6;
    // what everyone does, plus what only this character does
    const options = [...NEUTRAL.habits, ['sleep', night ? 1.4 : 0.35], ...this.character.habits];
    if (this.settings.wander !== false) options.push(['walk', 4.5]);
    if (this.danceDuration > 0 && this.settings.autoDance) options.push(['dance', 0.9]);
    if (this.clipDuration > 0) options.push(['clip', 1.8]);
    const pool = options.filter(([s]) => s !== this.state);
    let r = Math.random() * pool.reduce((sum, [, w]) => sum + w, 0);
    let choice = pool[0][0];
    for (const [s, w] of pool) {
      r -= w;
      if (r <= 0) { choice = s; break; }
    }
    if (choice === 'walk') this.#enterWalk();
    else this.enter(choice);
  }

  /** Menu / external requests. */
  act(name) {
    if (this.state === 'drag' || this.state === 'fall') return;
    if (name === 'walk') this.#enterWalk();
    else if (name === 'dance') { if (this.danceDuration > 0) this.enter('dance'); }
    else if (name === 'clip') { if (this.clipDuration > 0) this.enter('clip'); }
    else if (GROUND_STATES[name]) this.enter(name);
  }

  say(text, opts) {
    this.bubble.say(text, opts);
  }

  greet() {
    this.greeted = true;
    this.say(greeting(), { tag: this.character.tag });
    if (this.state === 'idle') this.enter('wave');
  }

  // ---- pointer interaction ----------------------------------------------

  pointerDown(screen) {
    this.drag = {
      startX: screen.x, startY: screen.y,
      offX: screen.x - this.pos.x, offY: screen.y - this.pos.y,
      lastX: screen.x, lastY: screen.y,
      active: false, startedAt: this.time,
    };
  }

  pointerMove(screen) {
    this.cursor = { x: screen.x, y: screen.y };
    this.cursorMovedAt = this.time;
    const d = this.drag;
    if (!d) return;
    if (!d.active && Math.hypot(screen.x - d.startX, screen.y - d.startY) > 5) {
      d.active = true;
      this.state = 'drag';
      this.stateTime = 0;
      this.walk = null;
      this.targetYaw = 0;
      this.animator.play('drag', 0.15);
      if (Math.random() < 0.6) this.say(line('drag'));
    }
    if (d.active) {
      this.pos.x = screen.x - d.offX;
      this.pos.y = screen.y - d.offY;
    }
  }

  pointerUp() {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.active) {
      this.vel.x = clamp(this.vel.x, -2600, 2600);
      this.vel.y = clamp(this.vel.y, -2600, 2600);
      this.#enterFall();
      return;
    }
    this.#click();
  }

  #click() {
    const now = this.time;
    const double = this.lastClick !== undefined && now - this.lastClick < 0.4;
    this.lastClick = now;
    if (this.state === 'sleep') {
      this.say(line('wake'));
      this.enter('idle');
    } else if (double) {
      this.say(line('jump'), { tag: this.character.tag });
      this.enter('jump');
    } else if (this.state !== 'jump') {
      this.say(line('click'));
      this.enter(NEUTRAL.reactions[this.clicks % NEUTRAL.reactions.length]);
      this.clicks += 1;
    }
  }

  /** Mouse wiggled over the pet without pressing: counts as petting. */
  stroke(distance) {
    if (this.drag || !this.onGround) return;
    this.petMeter += distance;
    if (this.petMeter > 520) {
      this.petMeter = -400;
      this.joyBoost = 2.2;
      if (this.state === 'sleep') return;
      if (Math.random() < 0.7) this.say(line('pet'));
      if (FACING.has(this.state) && this.state !== 'laugh' && Math.random() < 0.5) this.enter('laugh');
    }
  }

  // ---- per-frame ---------------------------------------------------------

  update(dt) {
    this.time += dt;
    this.stateTime += dt;
    const prevX = this.pos.x;
    const prevY = this.pos.y;
    const lim = this.xLimits;
    const ground = this.groundY;

    if (this.state === 'drag') {
      const d = this.drag;
      if (d && dt > 0) {
        // velocity estimate for the toss + pendulum swing
        const vx = (this.cursor.x - d.lastX) / dt;
        const vy = (this.cursor.y - d.lastY) / dt;
        d.lastX = this.cursor.x;
        d.lastY = this.cursor.y;
        const k = 1 - Math.exp(-dt * 14);
        this.vel.x += (vx - this.vel.x) * k;
        this.vel.y += (vy - this.vel.y) * k;
      }
      const target = clamp(-this.vel.x / (this.ppu * 7), -1, 1);
      this.swingVel += ((target - this.swing) * 70 - this.swingVel * 6) * dt;
      this.swing = clamp(this.swing + this.swingVel * dt, -1.3, 1.3);
    } else {
      this.swingVel += (-this.swing * 70 - this.swingVel * 9) * dt;
      this.swing += this.swingVel * dt;
    }

    if (this.state === 'fall') {
      this.vel.y += this.ppu * 9.5 * dt;
      this.vel.x *= Math.exp(-dt * 0.6);
      this.pos.x += this.vel.x * dt;
      this.pos.y += this.vel.y * dt;
      if (this.pos.x < lim.min) { this.pos.x = lim.min; this.vel.x = Math.abs(this.vel.x) * 0.45; }
      if (this.pos.x > lim.max) { this.pos.x = lim.max; this.vel.x = -Math.abs(this.vel.x) * 0.45; }
      if (this.pos.y >= ground) {
        const impact = this.vel.y;
        this.pos.y = ground;
        this.vel.x = 0;
        this.vel.y = 0;
        this.enter('land', { fade: 0.08 });
        if (impact > this.ppu * 9) this.say(line('bigDrop'));
        else if (impact > this.ppu * 3 && Math.random() < 0.45) this.say(line('land'));
      }
    } else if (this.state === 'walk') {
      const w = this.walk;
      const turned = Math.abs(this.yaw - this.targetYaw) < 0.35;
      if (turned) {
        const m = this.metrics;
        const legLen = m.upperLeg + m.lowerLeg;
        const speed = legLen * 1.2 * this.ppu;
        const step = Math.min(speed * dt, Math.abs(w.target - this.pos.x));
        this.pos.x += w.dir * step;
        const stride = Math.max(8, 2 * legLen * Math.sin(27 * Math.PI / 180) * this.ppu);
        this.phase += (step / stride) * Math.PI;
        if (Math.abs(w.target - this.pos.x) < 1) this.enter('idle');
      }
      if (this.pos.y < ground - 3) this.#enterFall();
      else this.pos.y = ground;
    } else if (this.onGround) {
      // seated / standing behaviours
      if (this.pos.y < ground - 3) this.#enterFall();
      else this.pos.y = ground;
      this.pos.x = clamp(this.pos.x, lim.min, lim.max);

      if (this.state === 'gum') {
        const t = this.stateTime;
        if (t < 3.2) {
          this.ctx.gum = clamp(t / 2.6, 0, 1);
        } else {
          if (this.ctx.gum > 0 && Math.random() < 0.6) this.say(line('gumPop'));
          this.ctx.gum = 0;
          this.ctx.pop = clamp(1 - (t - 3.2) / 0.45, 0, 1);
        }
      }
      if (this.state === 'game' || this.state === 'sleep') {
        this.nextSideLine -= dt;
        if (this.nextSideLine <= 0) {
          this.nextSideLine = rand(7, 14);
          if (this.state === 'sleep') this.say(line('sleep'), { ms: 2600 });
          else if (Math.random() < 0.5) this.say(line('game'));
        }
      }
      if (this.stateTime >= this.stateDuration) this.#next();
    }

    // idle chatter
    if (this.state === 'idle' || this.state === 'smug') {
      this.nextChatter -= dt;
      if (this.nextChatter <= 0) {
        this.nextChatter = rand(45, 120);
        const hour = new Date().getHours();
        this.say(line(hour >= 2 && hour < 5 && Math.random() < 0.5 ? 'lateNight' : 'idle'));
      }
    }

    // facing
    const facing = this.#lookAtCursor();
    if (FACING.has(this.state)) this.targetYaw = facing;
    if (this.state === 'spin') {
      // one full turn, eased in and out, ending where it began
      const u = clamp(this.stateTime / 1.5, 0, 1);
      const turn = u * u * (3 - 2 * u);
      this.yaw = turn >= 1 ? this.spinFrom : this.spinFrom + this.spinDir * turn * Math.PI * 2;
    } else {
      this.yaw += (this.targetYaw - this.yaw) * (1 - Math.exp(-dt * 9));
    }

    this.joyBoost = Math.max(0, this.joyBoost - dt);
    this.petMeter += (0 - this.petMeter) * (1 - Math.exp(-dt * 0.8));
    this.ctx.phase = this.phase;
    this.ctx.swing = this.swing;

    if (dt > 0) {
      const k = 1 - Math.exp(-dt * 12);
      this.motion.x += ((this.pos.x - prevX) / dt / this.ppu - this.motion.x) * k;
      this.motion.y += (-(this.pos.y - prevY) / dt / this.ppu - this.motion.y) * k;
    }

    const x = Math.round(this.pos.x);
    const y = Math.round(this.pos.y);
    if (x !== this.lastSentPos.x || y !== this.lastSentPos.y) {
      this.lastSentPos = { x, y };
      this.host.setPosition(x, y);
    }
  }

  #clampToScreen() {
    const lim = this.xLimits;
    this.pos.x = clamp(this.pos.x, lim.min, lim.max);
    if (this.onGround) this.pos.y = this.groundY;
  }

  // Head and eyes follow the cursor; returns a gentle body yaw toward it.
  #lookAtCursor() {
    const m = this.metrics;
    if (!m) return 0;
    const headX = this.pos.x + this.size.width / 2;
    const headY = this.pos.y + this.size.height - (m.headY + 0.08 - VIEW_BOTTOM) * this.ppu;
    const dx = (this.cursor.x - headX) / this.ppu;
    const dy = (this.cursor.y - headY) / this.ppu;
    const dist = Math.hypot(dx, dy);
    const attentive = dist < 9 && this.time - this.cursorMovedAt < 6;
    if (!attentive) {
      this.ctx.look.yaw = 0;
      this.ctx.look.pitch = 0;
      this.lookPoint.set(Math.sin(this.yaw) * 3, m.headY + 0.05, Math.cos(this.yaw) * 3);
      return 0;
    }
    const worldYaw = clamp(Math.atan2(dx, 1.7), -1.0, 1.0);
    this.ctx.look.yaw = clamp(worldYaw - this.yaw, -0.85, 0.85);
    this.ctx.look.pitch = clamp(Math.atan2(dy, 2.2), -0.4, 0.45);
    this.lookPoint.set(clamp(dx, -3, 3), m.headY + 0.08 - clamp(dy, -2, 2), 2.2);
    return clamp(dx * 0.1, -0.3, 0.3);
  }
}
