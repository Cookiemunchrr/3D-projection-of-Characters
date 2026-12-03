// The composition root: builds every component, connects them to the host
// window and runs the frame loop.
//
// Per frame: the agent updates her feelings and carries out what her mind
// asked for → the brain decides what she does → the animator turns that into
// a pose → the motion director may override it with a .vmd motion → the
// avatar poses its skeleton (and simulates hair / cloth) → the stage renders.
import * as THREE from 'three';
import { Agent } from '../agent/agent.js';
import { RemoteMind } from '../agent/minds/remote-mind.js';
import { Animator } from '../animation/animator.js';
import { loadAvatar } from '../avatars/index.js';
import { Brain } from '../behavior/brain.js';
import { buildMoveMenu, findCharacter } from '../characters/index.js';
import { createHost } from '../host/host.js';
import { Props } from '../scene/props.js';
import { Stage } from '../scene/stage.js';
import { Bubble } from '../speech/bubble.js';
import { fillLine, pickLine, setVoice } from '../speech/lines.js';
import { createAgentBody } from './agent-body.js';
import { ChatInput } from './chat-input.js';
import { MotionDirector } from './motion-director.js';
import { PointerInput } from './pointer-input.js';
import { Toast } from './toast.js';

const OPAQUE_ALPHA = 16;
const MAX_FRAME_SECONDS = 0.05;
const SPAWN_SECONDS = 0.55;
const DANCING_MIN_HALF_WIDTH = 0.62; // body heights: room for arms flung out mid-dance
const DEFAULT_FPS = 60; // drawing every frame on a 120 Hz display doubles the cost of a pet on screen all day
const LOW_POWER_FPS = 30;
const DROWSY_ENERGY = 0.25; // below this energy her eyelids start to droop
const TALK_NOD_DEGREES = 1.6;
const FEELINGS_CHECK_SECONDS = 2; // how often her feelings are compared with what the host last heard

/**
 * Returns the ease-out-back curve used for the "materialize" pop.
 *
 * @param {number} t Progress, 0..1.
 * @return {number} Eased value (overshoots 1 slightly).
 */
function easeOutBack(t) {
    const overshoot = 1.9;
    const u = t - 1;
    return 1 + (overshoot + 1) * u * u * u + overshoot * u * u;
}

/**
 * Returns a readable message for an error-like value.
 *
 * @param {unknown} error What was thrown.
 * @return {string} Its message.
 */
function describeError(error) {
    return error && error.message ? error.message : String(error);
}

/**
 * The desktop pet application in the renderer.
 */
export class PetApp {
    /**
     * Builds the app on the page's elements.
     *
     * @param {Document} document The pet page.
     */
    constructor(document) {
        this.#canvas = document.getElementById('stage');
        this.host = createHost();
        this.stage = new Stage(this.#canvas);
        this.animator = new Animator();
        this.bubble = new Bubble(document.getElementById('bubble'));
        this.toast = new Toast(document.getElementById('toast'));
        this.props = new Props(this.stage.scene);
        this.brain = new Brain({
            host: this.host,
            animator: this.animator,
            bubble: this.bubble,
            onEvent: (type, payload) => this.agent.bus.emit(type, payload),
            weighHabit: (meanings) => this.agent.weighHabit(meanings),
        });
        const speak = (situation, values) => fillLine(pickLine(situation), values);
        /** Her mind: feelings, memory and the mind that answers (see agent/). */
        this.agent = new Agent({
            body: createAgentBody({ brain: this.brain, speak, getCharacter: () => this.#character }),
            store: { load: () => this.host.loadAgentState(), save: (data) => this.host.saveAgentState(data) },
            speak,
            getCharacterName: () => this.#character.name,
        });
        this.chat = new ChatInput({
            form: document.getElementById('chat'),
            input: document.getElementById('chat-input'),
            onSubmit: (text) => this.agent.handleMessage(text),
            onClose: () => this.host.chatClosed(),
        });
        this.motions = new MotionDirector({
            brain: this.brain,
            toast: this.toast,
            getAvatar: () => this.avatar,
            getSettings: () => this.#settings,
            onExtentChanged: () => this.#reportModelStatus(),
        });
        new PointerInput({
            canvas: this.#canvas,
            dropHint: document.getElementById('drop-hint'),
            brain: this.brain,
            stage: this.stage,
            host: this.host,
            toast: this.toast,
            onLeave: () => this.#setInteractive(false),
        });
        /** The avatar on screen (null until the first model has loaded). */
        this.avatar = null;
        this.#character = findCharacter('', 'builtin');
    }

    #canvas;
    #character;
    #settings = {};
    #spawnProgress = 1; // 0 → 1 while she materializes
    #zoom = 1; // user scale for models whose bounding box misjudges their height
    #frameInterval = 0; // seconds between frames; 0 = every display frame
    #isPaused = false;
    #carriedTime = 0;
    #loadToken = 0;
    #isInteractive = null;
    #clock = new THREE.Clock();
    #headWorld = new THREE.Vector3();
    #lastPose = null;
    #talkNod = new THREE.Quaternion();
    #axisX = new THREE.Vector3(1, 0, 0);
    #feelingsCheckIn = 0; // seconds until the next feelings check
    #reportedFeelings = '';
    #scriptedMind = null; // the offline mind, kept while a language model answers

    /**
     * Connects to the host, loads the first model and starts the frame loop.
     *
     * @return {Promise<void>} Settles once she is on screen.
     */
    async start() {
        const init = await this.host.init();
        this.#settings = init.settings;
        this.#layout(init.bounds);
        this.brain.configure({ bounds: init.bounds, workArea: init.workArea, settings: this.#settings });
        this.motions.configure(init.motion || null, init.idleMotions);
        this.host.onTick((tick) => this.brain.tick(tick));
        this.host.onCommand((command) => this.#handleCommand(command));
        window.addEventListener('beforeunload', () => this.agent.flush());
        await this.agent.load();
        await this.setModel(init.model, false);
        this.#applySettings(this.#settings);
        if (init.fresh !== false) {
            this.brain.pos.y = Math.min(this.brain.pos.y, this.brain.groundY);
        }
        this.#requestFrame();
        setTimeout(() => this.brain.greet(), 700);
    }

    /**
     * Loads and shows a model; falls back to the built-in one when it fails.
     *
     * @param {{url: string, ext: string, name?: string} | null} spec The model; null for the built-in one.
     * @param {boolean} shouldAnnounce Let her comment on the new look.
     * @return {Promise<void>} Settles once the model is on screen (or has failed).
     */
    async setModel(spec, shouldAnnounce = true) {
        const token = ++this.#loadToken;
        if (spec) {
            this.toast.show(`Loading ${spec.name || 'model'}…`, false, 60000);
        }
        try {
            const next = await loadAvatar(spec);
            if (token !== this.#loadToken) {
                next.dispose();
                return;
            }
            this.#useAvatar(next);
            this.toast.hide();
            this.#reportModelStatus();
            if (shouldAnnounce) {
                this.brain.say(pickLine('model'));
            }
            this.motions.loadForAvatar();
            if (spec && !next.humanoid) {
                this.toast.show('No humanoid skeleton found — showing the model with simple motion only.', false, 6000);
            }
            this.#reportMissingTextures(next);
        } catch (error) {
            console.error('[pet] model failed to load', error);
            if (token !== this.#loadToken) {
                return;
            }
            this.host.modelStatus({ ok: false, error: describeError(error) });
            this.toast.show(`Could not load ${spec && spec.name ? spec.name : 'model'}: ${describeError(error)}`,
                    true, 8000);
            if (!this.avatar || spec) {
                this.#useAvatar(await loadAvatar(null));
                this.#reportModelStatus(); // tell the menu who is on screen now
                this.brain.say(pickLine('modelError'), { force: true });
            }
        }
    }

    #reportMissingTextures(avatar) {
        if (!avatar.missingFiles) {
            return;
        }
        avatar.missingFiles.then((files) => {
            if (!files.length || avatar !== this.avatar) {
                return;
            }
            const shown = files.slice(0, 3).join(', ') + (files.length > 3 ? '…' : '');
            const plural = files.length > 1 ? 's' : '';
            console.warn('[pet] model files not found:', files.join(', '));
            this.toast.show(`${files.length} texture${plural} missing (${shown}). `
                    + 'Keep the model in its original folder with the original file names.', true, 12000);
        });
    }

    #useAvatar(next) {
        if (this.avatar) {
            this.stage.scene.remove(this.avatar.root);
            this.avatar.dispose();
        }
        this.avatar = next;
        // who is this? Her own moves, voice and colours sit on top of the neutral ones
        this.#character = findCharacter(next.label, next.kind);
        setVoice(this.#character.lines);
        this.brain.character = this.#character;
        for (const [key, value] of Object.entries(this.#character.theme)) {
            document.documentElement.style.setProperty(`--${key}`, value);
        }
        this.motions.resetForNewAvatar();
        this.stage.setLighting(next.lighting);
        this.stage.scene.add(next.root);
        this.#spawnProgress = 0;
        this.brain.configure({ metrics: next.metrics });
        this.#applySettings({});
    }

    // Tells the host who is on screen, how wide she is and what she can do.
    #reportModelStatus() {
        const avatar = this.avatar;
        if (!avatar) {
            return;
        }
        // while dancing the body travels: ask for a window wide enough for that too
        const halfWidth = this.motions.isPlaying
            ? Math.max(avatar.halfWidth, DANCING_MIN_HALF_WIDTH) + this.motions.reach
            : avatar.halfWidth;
        const character = this.#character;
        this.host.modelStatus({
            ok: true,
            label: avatar.label,
            kind: avatar.kind,
            halfWidth,
            character: { id: character.id, name: character.name, moves: character.moves },
            moveMenu: buildMoveMenu(character),
        });
    }

    // Offline rules, or a language model behind the host (only Electron has one).
    #chooseMind(companionMind) {
        const wantsRemote = Boolean(companionMind) && companionMind !== 'scripted'
                && typeof this.host.askCompanion === 'function';
        if (wantsRemote === (this.agent.mind instanceof RemoteMind)) {
            return;
        }
        this.#scriptedMind ??= this.agent.mind;
        this.agent.mind = wantsRemote
            ? new RemoteMind({
                    ask: (request) => this.host.askCompanion(request),
                    cancel: (requestId) => this.host.cancelCompanion(requestId),
                    fallback: this.#scriptedMind,
                })
            : this.#scriptedMind;
    }

    #applySettings(changes) {
        const settings = { ...this.#settings, ...changes };
        this.#settings = settings;
        this.#chooseMind(settings.companionMind);
        this.bubble.enabled = settings.chatter !== false;
        if (!this.bubble.enabled) {
            this.bubble.hide();
        }
        this.stage.outlineEnabled = settings.outline !== false && (!this.avatar || this.avatar.wantsOutline);
        this.stage.hologram = Boolean(settings.hologram);
        this.stage.emitter.visible = this.stage.hologram;
        this.#zoom = THREE.MathUtils.clamp(Number(settings.zoom) || 1, 0.4, 2.2);
        let fps = settings.fps === undefined ? DEFAULT_FPS : Number(settings.fps);
        if (settings.lowPower) {
            fps = LOW_POWER_FPS;
        }
        this.#frameInterval = fps > 0 ? 1 / fps : 0;
        if (this.avatar) {
            this.avatar.setOptions({ physics: settings.physics !== false });
        }
        this.brain.configure({ settings, ppu: this.stage.pixelsPerUnit * this.#zoom });
    }

    #layout(bounds) {
        this.stage.resize(bounds.width, bounds.height);
        this.brain.configure({ ppu: this.stage.pixelsPerUnit * this.#zoom });
    }

    #setInteractive(isInteractive) {
        if (isInteractive === this.#isInteractive) {
            return;
        }
        this.#isInteractive = isInteractive;
        this.host.setInteractive(isInteractive);
    }

    #handleCommand(command) {
        switch (command.type) {
            case 'model':
                this.setModel(command.model);
                break;
            case 'motion':
                this.motions.setDance(command.motion, Boolean(command.play));
                break;
            case 'idle-motions':
                this.motions.setIdleClips(command.motions);
                break;
            case 'settings':
                if (command.bounds && (command.bounds.width !== this.stage.width
                    || command.bounds.height !== this.stage.height)) {
                    this.brain.resized(command.bounds);
                    this.#layout(command.bounds);
                }
                this.#applySettings(command.settings);
                break;
            case 'action':
                if (command.name === 'dance') {
                    this.motions.requestDanceWithSound();
                }
                this.brain.act(command.name);
                break;
            case 'reset-position':
                this.brain.resetPosition();
                break;
            case 'chat':
                if (command.toggle && this.chat.isOpen) {
                    this.chat.close();
                } else {
                    this.chat.open();
                }
                break;
            case 'chat-message':
                if (typeof command.text === 'string') {
                    this.agent.handleMessage(command.text);
                }
                break;
            case 'agent-reset':
                this.agent.reset();
                this.brain.say(pickLine('chatForgot'), { force: true });
                break;
            case 'pause':
                this.#isPaused = Boolean(command.paused);
                // the frame loop stops while hidden, so the music has to be told now
                if (this.#isPaused) {
                    this.motions.suspend();
                } else {
                    this.motions.resume();
                }
                break;
            default:
                console.warn('[pet] unknown command', command.type);
                break;
        }
    }

    // ---- frame loop ---------------------------------------------------------

    #requestFrame() {
        requestAnimationFrame(() => this.#runFrame());
    }

    #runFrame() {
        this.#requestFrame();
        if (this.#isPaused || !this.avatar) {
            this.#clock.getDelta();
            return;
        }
        if (this.#frameInterval > 0) {
            // frame-rate cap: skip display frames until one interval has accumulated
            this.#carriedTime += this.#clock.getDelta();
            if (this.#carriedTime < this.#frameInterval - 0.002) {
                return;
            }
        } else {
            this.#carriedTime = this.#clock.getDelta();
        }
        const dt = Math.min(this.#carriedTime, MAX_FRAME_SECONDS);
        this.#carriedTime = 0;
        this.#updateCharacter(dt);
        this.#updateScene();
        this.#renderAndProbe();
    }

    #updateCharacter(dt) {
        const { avatar, brain } = this;
        this.agent.update(dt, { isAsleep: brain.state === 'sleep', isQuiet: !this.bubble.enabled });
        this.#reportFeelings(dt);
        brain.update(dt);
        const pose = this.animator.update(dt, brain.moveContext);
        if (brain.joyBoost > 0 && pose.expr.sleepy < 0.5) {
            pose.expr.joy = Math.max(pose.expr.joy, Math.min(1, brain.joyBoost * 2));
        }
        if (this.bubble.isSpeaking()) {
            this.#addTalking(pose);
        }
        // a very tired pet looks it: heavy eyelids
        const drowsiness = Math.max(0, DROWSY_ENERGY - this.agent.state.energy) * 2;
        pose.expr.sleepy = Math.max(pose.expr.sleepy, Math.min(0.5, drowsiness));
        this.motions.update();
        avatar.setYaw(brain.yaw);
        avatar.applyPose(pose);
        avatar.setWindowVelocity(brain.motion.x, brain.motion.y);
        avatar.setLookTarget(brain.lookPoint);
        this.#updateSpawn(dt);
        avatar.update(dt);
        this.props.update(avatar, this.animator.layers, this.animator.T);
        this.#lastPose = pose;
    }

    // Tells the host how she feels (tray tooltip and menu) whenever the words for
    // it change; values hovering at a boundary are reported at most every few seconds.
    #reportFeelings(dt) {
        this.#feelingsCheckIn -= dt;
        if (this.#feelingsCheckIn > 0) {
            return;
        }
        this.#feelingsCheckIn = FEELINGS_CHECK_SECONDS;
        const { mood, energy } = this.agent.state.describe();
        const key = `${mood}|${energy}`;
        if (key !== this.#reportedFeelings) {
            this.#reportedFeelings = key;
            this.host.reportFeelings({ mood, energy });
        }
    }

    // While a line is spoken: the mouth opens and closes in syllable-like beats
    // and the head moves a little with the words.
    #addTalking(pose) {
        const time = this.animator.T;
        const beat = Math.sin(time * 15) * 0.6 + Math.sin(time * 23.7 + 1.3) * 0.4;
        pose.expr.mouth = Math.max(pose.expr.mouth, 0.12 + 0.5 * Math.max(0, beat));
        const nod = Math.sin(time * 6.3) * TALK_NOD_DEGREES * THREE.MathUtils.DEG2RAD;
        pose.q.head.premultiply(this.#talkNod.setFromAxisAngle(this.#axisX, nod));
    }

    // Materialize: pop up out of the floor with a little overshoot.
    #updateSpawn(dt) {
        const root = this.avatar.root;
        if (this.#spawnProgress < 1) {
            this.#spawnProgress = Math.min(1, this.#spawnProgress + dt / SPAWN_SECONDS);
            const scale = easeOutBack(this.#spawnProgress);
            const bulge = 1 + (1 - scale) * 0.35;
            root.scale.set(bulge, Math.max(0.001, scale), bulge).multiplyScalar(this.#zoom);
        } else if (root.scale.y !== this.#zoom) {
            root.scale.setScalar(this.#zoom);
        }
    }

    // Shadow, hologram emitter and the speech bubble's anchor.
    #updateScene() {
        const { stage, brain, avatar } = this;
        const pose = this.#lastPose;
        const airborne = brain.onGround ? Math.max(0, pose.hips.y) * 3 : 1;
        stage.shadow.material.opacity = 0.55 * Math.max(0, 1 - airborne);
        stage.shadow.visible = brain.state !== 'drag' && !stage.hologram;
        if (stage.hologram) {
            const pulse = 1 + 0.06 * Math.sin(this.animator.T * 5);
            stage.emitter.scale.setScalar(pulse * this.#zoom);
            stage.emitter.material.opacity = brain.onGround ? 0.9 : 0.25;
        }
        const head = this.#headWorld;
        if (avatar.boneWorldPosition('head', head)) {
            head.y += (1 - avatar.metrics.headY) * 0.95 * this.#zoom;
        } else {
            head.set(0, (1 + pose.hips.y) * this.#zoom, 0);
        }
        const top = stage.toScreen(head);
        this.bubble.anchor(top.x, top.y, stage.width, stage.height);
    }

    // Click-through: only the pet's opaque pixels take the mouse.
    #renderAndProbe() {
        const { stage, brain } = this;
        const x = brain.cursor.x - brain.pos.x;
        const y = brain.cursor.y - brain.pos.y;
        const isInside = x >= 0 && y >= 0 && x < stage.width && y < stage.height;
        if (isInside) {
            stage.probeAt(x, y);
        }
        stage.render();
        if (!isInside) {
            stage.probe.alpha = 0;
        }
        const isOverPet = isInside && stage.probe.alpha > OPAQUE_ALPHA;
        this.#setInteractive(Boolean(brain.drag) || isOverPet || this.chat.isOpen);
    }
}
