// Small props that work with any avatar: they are placed from bone world
// positions each frame instead of being parented into a model's skeleton.
import * as THREE from 'three';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _f = new THREE.Vector3();

function basic(color, extra = {}) {
    const m = new THREE.MeshBasicMaterial({ color, ...extra });
    m.userData.outlineParameters = { visible: false };
    return m;
}

function holoTexture() {
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 64;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(40,120,255,0.28)';
    ctx.fillRect(0, 0, 96, 64);
    ctx.strokeStyle = '#7fe9ff';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, 94, 62);
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 8; y < 58; y += 6) {
        let x = 6 + Math.floor(rnd() * 3) * 6;
        while (x < 84) {
            const w = 4 + Math.floor(rnd() * 16);
            ctx.fillStyle = rnd() < 0.2 ? '#ff7be0' : rnd() < 0.5 ? '#bff6ff' : '#5ce1ff';
            ctx.fillRect(x, y, Math.min(w, 88 - x), 2);
            x += w + 4;
        }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
}

/**
 * Hand-held and floating props (game console, bubble gum, holo panel) that
 * follow the avatar's hands and fade with the animator's prop layers.
 */
export class Props {
    constructor(scene) {
        this.group = new THREE.Group();
        scene.add(this.group);

        // handheld console
        this.console = new THREE.Group();
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.062, 0.014),
                new THREE.MeshToonMaterial({ color: 0x25212f }));
        this.console.add(body);
        this.screen = new THREE.Mesh(new THREE.PlaneGeometry(0.082, 0.046), basic(0x7fe9ff));
        this.screen.position.z = 0.0075;
        this.console.add(this.screen);
        const gripL = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.062, 0.016),
                new THREE.MeshToonMaterial({ color: 0x5ce1ff }));
        gripL.position.x = -0.062;
        const gripR = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.062, 0.016),
                new THREE.MeshToonMaterial({ color: 0xff5fd2 }));
        gripR.position.x = 0.062;
        this.console.add(gripL, gripR);
        this.group.add(this.console);

        // bubble gum
        this.gum = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14),
                new THREE.MeshToonMaterial({ color: 0xff8fc7, transparent: true, opacity: 0.86 }));
        this.gum.material.userData.outlineParameters = { visible: false };
        this.gumShine = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6),
                basic(0xffffff, { transparent: true, opacity: 0.8 }));
        this.gumShine.position.set(-0.45, 0.5, 0.62);
        this.gum.add(this.gumShine);
        this.group.add(this.gum);

        // holo panel
        this.holoTex = holoTexture();
        this.holo = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.2),
                basic(0xffffff, {
                    map: this.holoTex, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false,
                }));
        this.group.add(this.holo);

        this.console.visible = this.gum.visible = this.holo.visible = false;
    }

    /**
     * Places and fades the props for this frame.
     *
     * @param {Avatar} avatar The current avatar (props follow its hands and head).
     * @param {{console: number, gum: number, holo: number}} layers Prop weights, 0..1.
     * @param {number} T Animator time in seconds.
     */
    update(avatar, layers, T) {
        const yaw = avatar.yaw || 0;
        _f.set(Math.sin(yaw), 0, Math.cos(yaw));
        const m = avatar.metrics;
        const headSize = 1 - m.headY;

        // console between the hands
        const showConsole = layers.console > 0.02
      && avatar.boneWorldPosition('leftHand', _a) && avatar.boneWorldPosition('rightHand', _b);
        this.console.visible = Boolean(showConsole);
        if (showConsole) {
            const width = THREE.MathUtils.clamp(_a.distanceTo(_b) * 1.15, 0.1, 0.22);
            this.console.position.copy(_a).add(_b).multiplyScalar(0.5).addScaledVector(_f, 0.035);
            this.console.position.y += 0.012;
            this.console.rotation.set(-0.5, yaw, 0, 'YXZ');
            this.console.scale.setScalar((width / 0.15) * layers.console);
            const flicker = 0.75 + 0.25 * Math.sin(T * 23) * Math.sin(T * 7.3);
            this.screen.material.color.setRGB(0.45 * flicker, 0.92 * flicker, 1.0 * flicker);
        }

        // bubble gum in front of the mouth
        const showGum = layers.gum > 0.01 && avatar.boneWorldPosition('head', _a);
        this.gum.visible = Boolean(showGum);
        if (showGum) {
            const mouth = m.mouth || [0.2, 0.42];
            const r = headSize * (0.05 + 0.17 * layers.gum) * (1 + 0.03 * Math.sin(T * 9));
            this.gum.position.copy(_a).addScaledVector(_f, headSize * mouth[1] + r * 0.85);
            this.gum.position.y += headSize * mouth[0];
            this.gum.scale.setScalar(r);
        }

        // holo panel near the right hand
        const showHolo = layers.holo > 0.02 && avatar.boneWorldPosition('rightHand', _a);
        this.holo.visible = Boolean(showHolo);
        if (showHolo) {
            this.holo.position.copy(_a).addScaledVector(_f, 0.07);
            this.holo.position.y += 0.1;
            this.holo.rotation.set(-0.12, yaw + 0.25, 0, 'YXZ');
            this.holo.scale.set(layers.holo, layers.holo * (0.94 + 0.06 * Math.sin(T * 31)), 1);
            this.holoTex.offset.y = (T * 0.25) % 1;
            this.holo.material.opacity = 0.75 + 0.2 * Math.sin(T * 17);
        }
    }
}
