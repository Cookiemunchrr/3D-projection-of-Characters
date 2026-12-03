// Pet behavior: a small state machine that decides what the pet does and where
// its window sits on the desktop (walking, being dragged, falling).
//
// States are moves (see moves/registry.js): any move with a duration can be
// entered, and its definition says whether she sits, faces the cursor or says
// something on the way in. Walking, falling and being dragged are driven here.
import * as THREE from 'three';
import { AGENT_EVENTS } from '../agent/event-bus.js';
import { NEUTRAL_BEHAVIOR, GENERIC_CHARACTER } from '../characters/index.js';
import { getMove, isStateMove } from '../moves/index.js';
import { VIEW_BOTTOM } from '../scene/stage.js';
import { pickGreeting, pickLine } from '../speech/lines.js';

const clamp = THREE.MathUtils.clamp;
const WALK_YAW = 1.12; // radians: walking is shown nearly side-on
const SEATED_YAW = 0.55; // radians: seated poses are shown in 3/4 view
const SEATED_FADE_SECONDS = 0.5;
const DEFAULT_FADE_SECONDS = 0.28;
const DOUBLE_CLICK_SECONDS = 0.4;
const DRAG_THRESHOLD_PX = 5;
const PET_METER_FULL = 520; // pixels of stroking before she reacts
const GRAVITY = 9.5; // body heights / s²
const MAX_TOSS_SPEED = 2600; // px / s
const SPIN_SECONDS = 1.5;

/**
 * Returns a uniformly random number in [low, high).
 *
 * @param {number} low Lower bound.
 * @param {number} high Upper bound.
 * @return {number} The number.
 */
function randomBetween(low, high) {
    return low + Math.random() * (high - low);
}

/**
 * Decides what the pet does from moment to moment and moves its window.
 *
 * Public properties are the brain's observable state; other components read
 * them (and tests poke them), only the brain changes them in normal use.
 */
export class Brain {
    /**
     * Creates a brain.
     *
     * @param {{host: object, animator: Animator, bubble: Bubble, onEvent?: (type: string, payload?: object) => void,
     *         weighHabit?: (meanings: string[]) => number}} parts Window host, animator and speech bubble; who
     *         hears what happens to her (the agent); and how her feelings scale a habit's weight.
     */
    constructor({ host, animator, bubble, onEvent = () => {}, weighHabit = () => 1 }) {
        this.#emit = onEvent;
        this.#weighHabit = weighHabit;
        this.host = host;
        this.animator = animator;
        this.bubble = bubble;
        this.settings = {};
        this.metrics = null;
        this.ppu = 180; // pixels per body height
        this.size = { width: 300, height: 400 };
        this.workArea = { x: 0, y: 0, width: 1280, height: 720 };
        this.pos = { x: 0, y: 0 };
        this.vel = { x: 0, y: 0 };
        this.cursor = { x: -9999, y: -9999 };
        this.yaw = 0;
        this.targetYaw = 0;
        this.state = 'idle';
        this.stateTime = 0;
        this.stateDuration = 4;
        this.swing = 0;
        this.drag = null; // pointer-down info while the mouse button is held on her
        this.joyBoost = 0;
        this.danceDuration = 0; // seconds; 0 = no motion loaded for the current model
        this.clipDuration = 0; // seconds; 0 = no idle clip ready
        this.#character = GENERIC_CHARACTER;
        this.hasGreeted = false;
        this.motion = { x: 0, y: 0 }; // window velocity in body heights / s, for secondary motion
        this.moveContext = {
            metrics: null, walkPhase: 0, swing: 0, gumSize: 0, gumPop: 0, look: { yaw: 0, pitch: 0 },
            character: GENERIC_CHARACTER,
        };
        this.lookPoint = new THREE.Vector3(0, 0.8, 3);
    }

    #emit;
    #weighHabit;
    #character;
    #cursorMovedAt = 0;
    #walk = null;
    #walkPhase = 0;
    #swingVelocity = 0;
    #seatSide = 1;
    #petMeter = 0;
    #nextChatter = randomBetween(25, 60);
    #nextSideLine = randomBetween(6, 12);
    #clickCount = 0;
    #lastClickAt = -Infinity;
    #spinFrom = 0;
    #spinDirection = 1;
    #time = 0;
    #lastSentPos = { x: NaN, y: NaN };

    /** Who she is (see characters/index.js); her own habits and stances follow it. */
    get character() {
        return this.#character;
    }

    set character(character) {
        this.#character = character;
        this.moveContext.character = character;
    }

    // ---- geometry ----------------------------------------------------------

    /** Window y at which her feet stand on the bottom of the work area. */
    get groundY() {
        return this.workArea.y + this.workArea.height - this.size.height;
    }

    /** Leftmost and rightmost window x that keep her body on screen. */
    get xLimits() {
        const body = 0.24 * this.ppu;
        const half = this.size.width / 2;
        return {
            min: this.workArea.x - (half - body),
            max: this.workArea.x + this.workArea.width - half - body,
        };
    }

    /** Whether she stands, sits or walks on the ground (not dragged or falling). */
    get onGround() {
        return this.state !== 'drag' && this.state !== 'fall';
    }

    /**
     * Updates whatever part of the environment is given.
     *
     * @param {{bounds?: object, workArea?: object, ppu?: number, metrics?: object, settings?: object}} changes
     *         Window bounds, work area, pixels per body height, body metrics and user settings.
     */
    configure({ bounds, workArea, ppu, metrics, settings }) {
        if (bounds) {
            this.size = { width: bounds.width, height: bounds.height };
            this.pos.x = bounds.x;
            this.pos.y = bounds.y;
        }
        if (workArea) {
            this.workArea = workArea;
        }
        if (ppu) {
            this.ppu = ppu;
        }
        if (metrics) {
            this.metrics = metrics;
            this.moveContext.metrics = metrics;
        }
        if (settings) {
            this.settings = settings;
        }
    }

    /**
     * Adopts new window bounds, keeping her feet where they were.
     *
     * @param {{width: number, height: number}} bounds New window size.
     */
    resized(bounds) {
        const footX = this.pos.x + this.size.width / 2;
        const footY = this.pos.y + this.size.height;
        this.size = { width: bounds.width, height: bounds.height };
        this.pos.x = footX - this.size.width / 2;
        this.pos.y = footY - this.size.height;
        this.#clampToScreen();
    }

    /**
     * Takes the periodic update from the host: cursor position and work area.
     *
     * @param {{cursor?: {x: number, y: number}, workArea?: object}} tick Latest host state.
     */
    tick({ cursor, workArea }) {
        if (cursor && (cursor.x !== this.cursor.x || cursor.y !== this.cursor.y)) {
            this.cursor = cursor;
            this.#cursorMovedAt = this.#time;
        }
        if (workArea) {
            this.workArea = workArea;
        }
    }

    /** Drops her back onto the current screen from just above the ground. */
    resetPosition() {
        this.pos.x = this.workArea.x + this.workArea.width * 0.72 - this.size.width / 2;
        this.pos.y = this.groundY - 260;
        this.vel.x = 0;
        this.vel.y = 0;
        this.#enterFall();
    }

    // ---- state machine -----------------------------------------------------

    /**
     * Switches to state `state` (a move with a duration, or a brain-driven state).
     *
     * @param {string} state Move id.
     * @param {{fade?: number}} options Cross-fade seconds; defaults depend on sitting down or getting up.
     */
    enter(state, { fade } = {}) {
        const move = getMove(state);
        const wasSeated = this.#isSeated(this.state);
        const isSeated = Boolean(move && move.isSeated);
        if (!wasSeated) {
            this.#seatSide = Math.random() < 0.5 ? -1 : 1;
        }
        this.state = state;
        this.stateTime = 0;
        this.#walk = null;
        this.moveContext.gumSize = 0;
        this.moveContext.gumPop = 0;
        if (move && move.duration) {
            this.stateDuration = randomBetween(move.duration[0], move.duration[1]);
            const defaultFade = wasSeated || isSeated ? SEATED_FADE_SECONDS : DEFAULT_FADE_SECONDS;
            this.animator.play(state, fade ?? defaultFade);
            this.targetYaw = isSeated ? this.#seatSide * SEATED_YAW : 0;
        }
        if (state === 'dance') {
            this.stateDuration = this.danceDuration;
            this.#emit(AGENT_EVENTS.DANCED);
        } else if (state === 'clip') {
            this.stateDuration = this.clipDuration;
        } else if (state === 'spin') {
            this.#spinFrom = this.yaw;
            this.#spinDirection = Math.random() < 0.5 ? -1 : 1;
        }
        if (state === 'sleep') {
            this.#emit(AGENT_EVENTS.FELL_ASLEEP);
        }
        if (move && move.enterLine && Math.random() < move.enterLine.chance) {
            this.say(pickLine(state), move.enterLine.ms ? { ms: move.enterLine.ms } : undefined);
        }
        this.#nextSideLine = randomBetween(6, 12);
    }

    /**
     * Performs a move asked for from the menu, the command line or a click.
     * Ignored while she is dragged or falling, and for moves that cannot play.
     *
     * @param {string} name Move id.
     */
    act(name) {
        if (!this.onGround) {
            return;
        }
        if (name === 'walk') {
            this.#enterWalk();
        } else if (name === 'dance') {
            if (this.danceDuration > 0) {
                this.enter('dance');
            }
        } else if (name === 'clip') {
            if (this.clipDuration > 0) {
                this.enter('clip');
            }
        } else if (isStateMove(name)) {
            this.enter(name);
        }
    }

    /**
     * Shows a speech bubble.
     *
     * @param {string} text What she says.
     * @param {object} [options] Bubble options (see Bubble.say).
     * @return {boolean} Whether the line was shown.
     */
    say(text, options) {
        return this.bubble.say(text, options);
    }

    /** Says hello and waves (once, shortly after start). */
    greet() {
        this.hasGreeted = true;
        this.say(pickGreeting(), { tag: this.character.tag });
        if (this.state === 'idle') {
            this.enter('wave');
        }
    }

    #isSeated(state) {
        const move = getMove(state);
        return Boolean(move && move.isSeated);
    }

    #enterWalk(targetX) {
        const limits = this.xLimits;
        let target = targetX;
        if (target === undefined) {
            const span = randomBetween(0.6, 2.4) * this.ppu * (Math.random() < 0.5 ? -1 : 1);
            target = this.pos.x + span;
            if (target < limits.min || target > limits.max) {
                target = this.pos.x - span;
            }
        }
        target = clamp(target, limits.min, limits.max);
        if (Math.abs(target - this.pos.x) < 24) {
            this.enter('idle');
            return;
        }
        const wasSeated = this.#isSeated(this.state);
        this.state = 'walk';
        this.stateTime = 0;
        this.#walk = { target, direction: Math.sign(target - this.pos.x) };
        this.targetYaw = this.#walk.direction * WALK_YAW;
        this.animator.play('walk', wasSeated ? SEATED_FADE_SECONDS : 0.3);
        if (Math.random() < 0.12) {
            this.say(pickLine('walk'));
        }
    }

    #enterFall() {
        this.state = 'fall';
        this.stateTime = 0;
        this.targetYaw = 0;
        this.animator.play('fall', 0.15);
    }

    // Picks what to do next, weighted by habit.
    #enterNextHabit() {
        const hour = new Date().getHours();
        const isNight = hour >= 23 || hour < 6;
        const options = [...NEUTRAL_BEHAVIOR.habits, ['sleep', isNight ? 1.4 : 0.35], ...this.character.habits];
        if (this.settings.wander !== false) {
            options.push(['walk', 4.5]);
        }
        if (this.danceDuration > 0 && this.settings.autoDance) {
            options.push(['dance', 0.9]);
        }
        if (this.clipDuration > 0) {
            options.push(['clip', 1.8]);
        }
        const pool = options
                .filter(([state]) => state !== this.state)
                .map(([state, weight]) => [state, weight * this.#weighHabit((getMove(state) || {}).meanings || [])]);
        let remaining = Math.random() * pool.reduce((sum, [, weight]) => sum + weight, 0);
        let choice = pool[0][0];
        for (const [state, weight] of pool) {
            remaining -= weight;
            if (remaining <= 0) {
                choice = state;
                break;
            }
        }
        if (choice === 'walk') {
            this.#enterWalk();
        } else {
            this.enter(choice);
        }
    }

    // ---- pointer interaction ----------------------------------------------

    /**
     * Handles the mouse button going down on her.
     *
     * @param {{x: number, y: number}} screen Pointer position in screen pixels.
     */
    pointerDown(screen) {
        this.drag = {
            startX: screen.x,
            startY: screen.y,
            offsetX: screen.x - this.pos.x,
            offsetY: screen.y - this.pos.y,
            lastX: screen.x,
            lastY: screen.y,
            isActive: false,
        };
    }

    /**
     * Handles the pointer moving; carries her once a press turns into a drag.
     *
     * @param {{x: number, y: number}} screen Pointer position in screen pixels.
     */
    pointerMove(screen) {
        this.cursor = { x: screen.x, y: screen.y };
        this.#cursorMovedAt = this.#time;
        const drag = this.drag;
        if (!drag) {
            return;
        }
        if (!drag.isActive && Math.hypot(screen.x - drag.startX, screen.y - drag.startY) > DRAG_THRESHOLD_PX) {
            drag.isActive = true;
            this.state = 'drag';
            this.stateTime = 0;
            this.#walk = null;
            this.targetYaw = 0;
            this.animator.play('drag', 0.15);
            this.#emit(AGENT_EVENTS.PICKED_UP);
            if (Math.random() < 0.6) {
                this.say(pickLine('drag'));
            }
        }
        if (drag.isActive) {
            this.pos.x = screen.x - drag.offsetX;
            this.pos.y = screen.y - drag.offsetY;
        }
    }

    /** Handles the mouse button going up: a toss after a drag, otherwise a click. */
    pointerUp() {
        const drag = this.drag;
        this.drag = null;
        if (!drag) {
            return;
        }
        if (drag.isActive) {
            this.vel.x = clamp(this.vel.x, -MAX_TOSS_SPEED, MAX_TOSS_SPEED);
            this.vel.y = clamp(this.vel.y, -MAX_TOSS_SPEED, MAX_TOSS_SPEED);
            this.#enterFall();
            return;
        }
        this.#handleClick();
    }

    #handleClick() {
        const now = this.#time;
        const isDoubleClick = now - this.#lastClickAt < DOUBLE_CLICK_SECONDS;
        this.#lastClickAt = now;
        this.#emit(AGENT_EVENTS.CLICKED);
        if (this.state === 'sleep') {
            this.#emit(AGENT_EVENTS.WOKEN);
            this.say(pickLine('wake'));
            this.enter('idle');
        } else if (isDoubleClick) {
            this.say(pickLine('jump'), { tag: this.character.tag });
            this.enter('jump');
        } else if (this.state !== 'jump') {
            const reactions = NEUTRAL_BEHAVIOR.reactions;
            this.say(pickLine('click'));
            this.enter(reactions[this.#clickCount % reactions.length]);
            this.#clickCount += 1;
        }
    }

    /**
     * Counts the mouse wiggling over her without pressing as petting.
     *
     * @param {number} distance Pixels the pointer moved.
     */
    stroke(distance) {
        if (this.drag || !this.onGround) {
            return;
        }
        this.#petMeter += distance;
        if (this.#petMeter <= PET_METER_FULL) {
            return;
        }
        this.#petMeter = -400;
        this.joyBoost = 2.2;
        this.#emit(AGENT_EVENTS.PETTED);
        if (this.state === 'sleep') {
            return;
        }
        if (Math.random() < 0.7) {
            this.say(pickLine('pet'));
        }
        const move = getMove(this.state);
        if (move && move.isFacingCursor && this.state !== 'laugh' && Math.random() < 0.5) {
            this.enter('laugh');
        }
    }

    // ---- per frame ---------------------------------------------------------

    /**
     * Advances the behavior by `dt` seconds and moves the window.
     *
     * @param {number} dt Seconds since the last frame.
     */
    update(dt) {
        this.#time += dt;
        this.stateTime += dt;
        const previousX = this.pos.x;
        const previousY = this.pos.y;

        this.#updateSwing(dt);
        if (this.state === 'fall') {
            this.#updateFall(dt);
        } else if (this.state === 'walk') {
            this.#updateWalk(dt);
        } else if (this.onGround) {
            this.#updateGrounded(dt);
        }
        this.#updateChatter(dt);
        this.#updateFacing(dt);

        this.joyBoost = Math.max(0, this.joyBoost - dt);
        this.#petMeter += (0 - this.#petMeter) * (1 - Math.exp(-dt * 0.8));
        this.moveContext.walkPhase = this.#walkPhase;
        this.moveContext.swing = this.swing;

        if (dt > 0) {
            const ease = 1 - Math.exp(-dt * 12);
            this.motion.x += ((this.pos.x - previousX) / dt / this.ppu - this.motion.x) * ease;
            this.motion.y += (-(this.pos.y - previousY) / dt / this.ppu - this.motion.y) * ease;
        }
        this.#sendPosition();
    }

    // Pendulum swing while dangling from the cursor; settles once let go.
    #updateSwing(dt) {
        if (this.state !== 'drag') {
            this.#swingVelocity += (-this.swing * 70 - this.#swingVelocity * 9) * dt;
            this.swing += this.#swingVelocity * dt;
            return;
        }
        const drag = this.drag;
        if (drag && dt > 0) {
            // velocity estimate for the toss
            const vx = (this.cursor.x - drag.lastX) / dt;
            const vy = (this.cursor.y - drag.lastY) / dt;
            drag.lastX = this.cursor.x;
            drag.lastY = this.cursor.y;
            const ease = 1 - Math.exp(-dt * 14);
            this.vel.x += (vx - this.vel.x) * ease;
            this.vel.y += (vy - this.vel.y) * ease;
        }
        const target = clamp(-this.vel.x / (this.ppu * 7), -1, 1);
        this.#swingVelocity += ((target - this.swing) * 70 - this.#swingVelocity * 6) * dt;
        this.swing = clamp(this.swing + this.#swingVelocity * dt, -1.3, 1.3);
    }

    #updateFall(dt) {
        const limits = this.xLimits;
        this.vel.y += this.ppu * GRAVITY * dt;
        this.vel.x *= Math.exp(-dt * 0.6);
        this.pos.x += this.vel.x * dt;
        this.pos.y += this.vel.y * dt;
        if (this.pos.x < limits.min) {
            this.pos.x = limits.min;
            this.vel.x = Math.abs(this.vel.x) * 0.45;
        }
        if (this.pos.x > limits.max) {
            this.pos.x = limits.max;
            this.vel.x = -Math.abs(this.vel.x) * 0.45;
        }
        if (this.pos.y < this.groundY) {
            return;
        }
        const impact = this.vel.y;
        this.pos.y = this.groundY;
        this.vel.x = 0;
        this.vel.y = 0;
        this.enter('land', { fade: 0.08 });
        this.#emit(AGENT_EVENTS.LANDED, { impact: impact > this.ppu * 9 ? 'hard' : 'soft' });
        if (impact > this.ppu * 9) {
            this.say(pickLine('bigDrop'));
        } else if (impact > this.ppu * 3 && Math.random() < 0.45) {
            this.say(pickLine('land'));
        }
    }

    #updateWalk(dt) {
        const walk = this.#walk;
        const hasTurned = Math.abs(this.yaw - this.targetYaw) < 0.35;
        if (hasTurned) {
            const legLength = this.metrics.upperLeg + this.metrics.lowerLeg;
            const speed = legLength * 1.2 * this.ppu;
            const step = Math.min(speed * dt, Math.abs(walk.target - this.pos.x));
            this.pos.x += walk.direction * step;
            const stride = Math.max(8, 2 * legLength * Math.sin(27 * Math.PI / 180) * this.ppu);
            this.#walkPhase += (step / stride) * Math.PI;
            if (Math.abs(walk.target - this.pos.x) < 1) {
                this.enter('idle');
            }
        }
        this.#keepOnGround();
    }

    // Standing and seated states: stay on the floor, run the gum, time out.
    #updateGrounded(dt) {
        this.#keepOnGround();
        const limits = this.xLimits;
        this.pos.x = clamp(this.pos.x, limits.min, limits.max);
        if (this.state === 'gum') {
            this.#updateGum();
        }
        if (this.state === 'game' || this.state === 'sleep') {
            this.#nextSideLine -= dt;
            if (this.#nextSideLine <= 0) {
                this.#nextSideLine = randomBetween(7, 14);
                if (this.state === 'sleep') {
                    this.say(pickLine('sleep'), { ms: 2600 });
                } else if (Math.random() < 0.5) {
                    this.say(pickLine('game'));
                }
            }
        }
        if (this.stateTime >= this.stateDuration) {
            this.#enterNextHabit();
        }
    }

    #updateGum() {
        const time = this.stateTime;
        if (time < 3.2) {
            this.moveContext.gumSize = clamp(time / 2.6, 0, 1);
            return;
        }
        if (this.moveContext.gumSize > 0 && Math.random() < 0.6) {
            this.say(pickLine('gumPop'));
        }
        this.moveContext.gumSize = 0;
        this.moveContext.gumPop = clamp(1 - (time - 3.2) / 0.45, 0, 1);
    }

    #keepOnGround() {
        if (this.pos.y < this.groundY - 3) {
            this.#enterFall();
        } else {
            this.pos.y = this.groundY;
        }
    }

    #updateChatter(dt) {
        if (this.state !== 'idle' && this.state !== 'smug') {
            return;
        }
        this.#nextChatter -= dt;
        if (this.#nextChatter > 0) {
            return;
        }
        this.#nextChatter = randomBetween(45, 120);
        const hour = new Date().getHours();
        const isSmallHours = hour >= 2 && hour < 5;
        this.say(pickLine(isSmallHours && Math.random() < 0.5 ? 'lateNight' : 'idle'));
    }

    #updateFacing(dt) {
        const facing = this.#lookAtCursor();
        const move = getMove(this.state);
        if (move && move.isFacingCursor) {
            this.targetYaw = facing;
        }
        if (this.state === 'spin') {
            // one full turn, eased in and out, ending where it began
            const progress = clamp(this.stateTime / SPIN_SECONDS, 0, 1);
            const turn = progress * progress * (3 - 2 * progress);
            this.yaw = turn >= 1 ? this.#spinFrom : this.#spinFrom + this.#spinDirection * turn * Math.PI * 2;
        } else {
            this.yaw += (this.targetYaw - this.yaw) * (1 - Math.exp(-dt * 9));
        }
    }

    #sendPosition() {
        const x = Math.round(this.pos.x);
        const y = Math.round(this.pos.y);
        if (x !== this.#lastSentPos.x || y !== this.#lastSentPos.y) {
            this.#lastSentPos = { x, y };
            this.host.setPosition(x, y);
        }
    }

    #clampToScreen() {
        const limits = this.xLimits;
        this.pos.x = clamp(this.pos.x, limits.min, limits.max);
        if (this.onGround) {
            this.pos.y = this.groundY;
        }
    }

    // Head and eyes follow the cursor; returns a gentle body yaw toward it.
    #lookAtCursor() {
        const metrics = this.metrics;
        if (!metrics) {
            return 0;
        }
        const look = this.moveContext.look;
        const headX = this.pos.x + this.size.width / 2;
        const headY = this.pos.y + this.size.height - (metrics.headY + 0.08 - VIEW_BOTTOM) * this.ppu;
        const dx = (this.cursor.x - headX) / this.ppu;
        const dy = (this.cursor.y - headY) / this.ppu;
        const isAttentive = Math.hypot(dx, dy) < 9 && this.#time - this.#cursorMovedAt < 6;
        if (!isAttentive) {
            look.yaw = 0;
            look.pitch = 0;
            this.lookPoint.set(Math.sin(this.yaw) * 3, metrics.headY + 0.05, Math.cos(this.yaw) * 3);
            return 0;
        }
        const worldYaw = clamp(Math.atan2(dx, 1.7), -1.0, 1.0);
        look.yaw = clamp(worldYaw - this.yaw, -0.85, 0.85);
        look.pitch = clamp(Math.atan2(dy, 2.2), -0.4, 0.45);
        this.lookPoint.set(clamp(dx, -3, 3), metrics.headY + 0.08 - clamp(dy, -2, 2), 2.2);
        return clamp(dx * 0.1, -0.3, 0.3);
    }
}
