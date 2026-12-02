// three.js stage: transparent canvas, camera framing a 1-unit-tall avatar,
// toon outline, and a per-frame alpha probe used for click-through.
import * as THREE from 'three';
import { OutlineEffect } from 'three/examples/jsm/effects/OutlineEffect.js';
import petConfig from '../../../shared/pet-config.cjs';

// Visible vertical span in body heights. Headroom is for jumps and the bubble.
export const VIEW_BOTTOM = -0.04;
export const VIEW_HEIGHT = petConfig.VIEW_HEIGHT;
const FOV = 20;

/**
 * The three.js scene, camera, lights and renderer of the pet window, plus the
 * floor shadow, hologram emitter and per-pixel probing for click-through.
 */
export class Stage {
    constructor(canvas) {
        this.canvas = canvas;
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true });
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.outline = new OutlineEffect(this.renderer, {
            defaultThickness: 0.004,
            defaultColor: [0.09, 0.07, 0.14],
            defaultAlpha: 1,
        });
        this.outlineEnabled = true;

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 50);
        const dist = (VIEW_HEIGHT / 2) / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
        const cy = VIEW_BOTTOM + VIEW_HEIGHT / 2;
        this.camera.position.set(0, cy, dist);
        this.camera.lookAt(0, cy, 0);
        this.cameraDistance = dist;

        this.fill = new THREE.HemisphereLight(0xffffff, 0x9a94c8, 1.25);
        this.scene.add(this.fill);
        this.key = new THREE.DirectionalLight(0xffffff, 1.5);
        this.key.position.set(1.2, 2.2, 3);
        this.scene.add(this.key);
        this.rim = new THREE.DirectionalLight(0x8fd8ff, 0.8);
        this.rim.position.set(-2, 1.5, -2.5);
        this.scene.add(this.rim);

        // soft contact shadow so the pet reads as standing on the screen edge
        const shadowTex = new THREE.CanvasTexture(Stage.#shadowCanvas());
        this.shadow = new THREE.Mesh(
                new THREE.PlaneGeometry(0.62, 0.2),
                new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.55 }),
        );
        this.shadow.material.userData.outlineParameters = { visible: false };
        this.shadow.rotation.x = -Math.PI / 2;
        this.shadow.position.y = 0.002;
        this.shadow.renderOrder = -1;
        this.scene.add(this.shadow);

        // projector ring shown instead of the shadow in hologram mode
        this.emitter = new THREE.Mesh(
                new THREE.RingGeometry(0.2, 0.26, 48),
                new THREE.MeshBasicMaterial({ color: 0x9ff3ff, transparent: true, opacity: 0.9,
                    side: THREE.DoubleSide, depthWrite: false }),
        );
        this.emitter.material.userData.outlineParameters = { visible: false };
        this.emitter.rotation.x = -Math.PI / 2;
        this.emitter.position.y = 0.004;
        this.emitter.visible = false;
        this.scene.add(this.emitter);

        // Optional "holographic projection" look: a full-screen pass that multiplies
        // what was drawn (colour and alpha) by a tinted, drifting scanline pattern.
        this.hologram = false;
        this.holoUniforms = { time: { value: 0 } };
        this.holoScene = new THREE.Scene();
        this.holoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        const holoMaterial = new THREE.ShaderMaterial({
            uniforms: this.holoUniforms,
            depthTest: false,
            depthWrite: false,
            blending: THREE.CustomBlending,
            blendEquation: THREE.AddEquation,
            blendSrc: THREE.ZeroFactor,
            blendDst: THREE.SrcColorFactor,
            blendSrcAlpha: THREE.ZeroFactor,
            blendDstAlpha: THREE.SrcAlphaFactor,
            vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
            fragmentShader: `
        uniform float time;
        varying vec2 vUv;
        void main() {
          float line = 0.74 + 0.26 * sin(gl_FragCoord.y * 1.7 + time * 9.0);
          float sweep = 1.0 - 0.35 * smoothstep(0.06, 0.0, abs(fract(vUv.y * 0.9 - time * 0.22) - 0.5));
          float flicker = 0.94 + 0.06 * sin(time * 41.0) * sin(time * 12.7);
          float fade = smoothstep(0.0, 0.1, vUv.y);
          float k = line * sweep * flicker * mix(0.55, 1.0, fade);
          gl_FragColor = vec4(vec3(0.5, 0.92, 1.0) * k, 0.9 * k);
        }`,
        });
        this.holoScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), holoMaterial));

        this.probe = { x: -1, y: -1, pending: false, alpha: 0 };
        this.pixel = new Uint8Array(4);
        this.width = 1;
        this.height = 1;
    }

    static #shadowCanvas() {
        const c = document.createElement('canvas');
        c.width = 128;
        c.height = 64;
        const ctx = c.getContext('2d');
        const g = ctx.createRadialGradient(64, 32, 2, 64, 32, 62);
        g.addColorStop(0, 'rgba(10,8,30,0.75)');
        g.addColorStop(0.6, 'rgba(10,8,30,0.28)');
        g.addColorStop(1, 'rgba(10,8,30,0)');
        ctx.setTransform(1, 0, 0, 0.5, 0, 16);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 128, 64);
        return c;
    }

    /**
     * 'studio': soft tinted three-point rig for the built-in pet and glTF models.
     * 'mmd': one white light at exactly the strength that makes a toon material
     * show its texture unchanged where it is lit — what MMD models are painted for.
     */
    setLighting(mode) {
        const mmd = mode === 'mmd';
        this.fill.intensity = mmd ? 0 : 1.25;
        this.rim.intensity = mmd ? 0 : 0.8;
        this.key.intensity = mmd ? Math.PI : 1.5;
    }

    /**
     * Resizes the canvas and camera to the window.
     *
     * @param {number} width Pixels.
     * @param {number} height Pixels.
     */
    resize(width, height) {
        this.width = Math.max(1, width);
        this.height = Math.max(1, height);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.setSize(this.width, this.height, false);
        this.outline.setSize(this.width, this.height);
        this.camera.aspect = this.width / this.height;
        this.camera.updateProjectionMatrix();
    }

    /** CSS pixels per body height. */
    get pixelsPerUnit() {
        return this.height / VIEW_HEIGHT;
    }

    /** Ask for the canvas alpha under a client-space point on the next frame. */
    probeAt(x, y) {
        this.probe.x = x;
        this.probe.y = y;
        this.probe.pending = true;
    }

    /**
     * Draws the scene (with the toon outline when enabled).
     */
    render() {
        if (this.outlineEnabled) {
            this.outline.render(this.scene, this.camera);
        } else {
            this.renderer.render(this.scene, this.camera);
        }

        if (this.hologram) {
            this.holoUniforms.time.value = performance.now() / 1000;
            const autoClear = this.renderer.autoClear;
            this.renderer.autoClear = false;
            this.renderer.render(this.holoScene, this.holoCamera);
            this.renderer.autoClear = autoClear;
        }

        if (this.probe.pending) {
            this.probe.pending = false;
            const gl = this.renderer.getContext();
            const ratio = this.renderer.getPixelRatio();
            const px = Math.floor(this.probe.x * ratio);
            const py = Math.floor((this.height - this.probe.y) * ratio);
            if (px < 0 || py < 0 || px >= gl.drawingBufferWidth || py >= gl.drawingBufferHeight) {
                this.probe.alpha = 0;
            } else {
                gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel);
                this.probe.alpha = this.pixel[3];
            }
        }
    }

    /** Render now and return the canvas alpha (0-255) at a client-space point. */
    alphaAt(x, y) {
        this.probeAt(x, y);
        this.render();
        return this.probe.alpha;
    }

    /** Project a world point to client-space pixels. */
    toScreen(world, out = { x: 0, y: 0 }) {
        const v = world.clone().project(this.camera);
        out.x = (v.x * 0.5 + 0.5) * this.width;
        out.y = (1 - (v.y * 0.5 + 0.5)) * this.height;
        return out;
    }
}
