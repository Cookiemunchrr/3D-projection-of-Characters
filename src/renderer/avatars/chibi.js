// Built-in stand-in: a procedural chibi styled after Silver Wolf LV.999.
// It is made from primitives so the pet works out of the box with no asset
// downloads; drop in a real PMX / VRM / GLB to replace it.
import * as THREE from 'three';
import { Avatar, BONES, PARENT, metricsFromJoints } from './base.js';

const C = {
    skin: 0xffdfd0,
    hair: 0xa7abc0,
    hairDark: 0x8d91a9,
    tipCyan: 0x7fe3ff,
    tipBlue: 0x4f8dff,
    black: 0x1f1c2a,
    blackSoft: 0x2c2838,
    purple: 0x7a4dff,
    lavender: 0xb9a4ff,
    white: 0xf6f6fb,
    silver: 0xc9cfdc,
    cyan: 0x5ce1ff,
    pink: 0xff5fd2,
    yellow: 0xffd84a,
    red: 0xff4d7a,
    navy: 0x1b1f4a,
};

// Rest joint positions in normalized space (height = 1, feet at y = 0).
const JOINTS = {
    hips: [0, 0.3, 0],
    spine: [0, 0.335, 0],
    chest: [0, 0.4, 0],
    neck: [0, 0.505, 0],
    head: [0, 0.535, 0],
    leftUpperArm: [0.092, 0.478, 0],
    leftLowerArm: [0.187, 0.478, 0],
    leftHand: [0.272, 0.478, 0],
    rightUpperArm: [-0.092, 0.478, 0],
    rightLowerArm: [-0.187, 0.478, 0],
    rightHand: [-0.272, 0.478, 0],
    leftUpperLeg: [0.056, 0.285, 0],
    leftLowerLeg: [0.056, 0.16, 0],
    leftFoot: [0.056, 0.045, 0],
    rightUpperLeg: [-0.056, 0.285, 0],
    rightLowerLeg: [-0.056, 0.16, 0],
    rightFoot: [-0.056, 0.045, 0],
};

let gradientMap = null;
function toonGradient() {
    if (gradientMap) {
        return gradientMap;
    }
    const data = new Uint8Array([150, 150, 150, 255, 215, 215, 215, 255, 255, 255, 255, 255]);
    gradientMap = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
    gradientMap.minFilter = gradientMap.magFilter = THREE.NearestFilter;
    gradientMap.needsUpdate = true;
    return gradientMap;
}

function toon(color, extra = {}) {
    return new THREE.MeshToonMaterial({ color, gradientMap: toonGradient(), ...extra });
}

function glow(color, intensity = 1, extra = {}) {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), ...extra });
    m.userData.outlineParameters = { visible: false };
    return m;
}

function noOutline(material) {
    material.userData.outlineParameters = { visible: false };
    return material;
}

function mesh(geometry, material, parent, pos, rot, scale) {
    const m = new THREE.Mesh(geometry, material);
    if (pos) {
        m.position.set(pos[0], pos[1], pos[2]);
    }
    if (rot) {
        m.rotation.set(rot[0], rot[1], rot[2]);
    }
    if (scale) {
        m.scale.set(scale[0], scale[1], scale[2]);
    }
    if (parent) {
        parent.add(m);
    }
    return m;
}

function canvasTexture(w, h, draw, pixelated = false) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    draw(ctx, w, h);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    if (pixelated) {
        tex.minFilter = tex.magFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
    }
    return tex;
}

const css = (hex) => `#${hex.toString(16).padStart(6, '0')}`;

/**
 * The built-in stand-in: a procedural chibi styled after Silver Wolf LV.999,
 * built from primitives so the pet runs with zero downloads.
 */
export class ChibiAvatar extends Avatar {
    constructor() {
        super();
        this.kind = 'builtin';
        this.label = 'Silver Wolf LV.999 (built-in stand-in)';
        this.bones = {};
        this.rest = {};
        this.time = 0;
        this.motion = new THREE.Vector2();
        this.sway = new THREE.Vector2();
        this.swayVel = new THREE.Vector2();
        this.lastYaw = 0;
        this.yawVel = 0;
        this.faceState = '';
        this.#buildSkeleton();
        this.#buildBody();
        this.#buildHead();
        this.#buildWings();
        this.metrics = metricsFromJoints((n) => new THREE.Vector3(...JOINTS[n]));
        this.drawFace({ blink: 0, joy: 0, surprised: 0, sleepy: 0, smug: 0, mouth: 0 });
    }

    #buildSkeleton() {
        for (const name of BONES) {
            const g = new THREE.Group();
            g.name = name;
            const parent = PARENT[name];
            const p = JOINTS[name];
            if (parent) {
                const pp = JOINTS[parent];
                g.position.set(p[0] - pp[0], p[1] - pp[1], p[2] - pp[2]);
                this.bones[parent].add(g);
            } else {
                g.position.set(p[0], p[1], p[2]);
                this.root.add(g);
            }
            this.bones[name] = g;
            this.rest[name] = g.position.clone();
        }
    }

    #buildBody() {
        const b = this.bones;
        const skin = toon(C.skin);
        const black = toon(C.black);
        const white = toon(C.white);
        const purple = toon(C.purple);
        const silver = toon(C.silver);

        // -- hips: shorts, belt, waist cape
        mesh(new THREE.SphereGeometry(0.082, 20, 14), black, b.hips, [0, -0.012, 0], null, [1.0, 0.72, 0.84]);
        mesh(new THREE.TorusGeometry(0.075, 0.011, 8, 24), toon(C.blackSoft), b.hips, [0, 0.024, 0],
                [Math.PI / 2, 0, 0], [1, 0.86, 1]);
        mesh(new THREE.BoxGeometry(0.026, 0.02, 0.012), glow(C.red, 1.1), b.hips, [0.012, 0.024, 0.066], [0, 0, 0.78]);
        mesh(new THREE.BoxGeometry(0.036, 0.03, 0.01), silver, b.hips, [0.012, 0.024, 0.061], [0, 0, 0.78]);

        const capeTex = canvasTexture(48, 48, (ctx, w, h) => {
            const g = ctx.createLinearGradient(0, 0, 0, h);
            g.addColorStop(0, '#241f3a');
            g.addColorStop(0.3, '#6a3df0');
            g.addColorStop(0.72, '#5a7dff');
            g.addColorStop(1, '#7fe3ff');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
            // pixel dissolve along the hem
            let seed = 7;
            const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
            for (let y = Math.floor(h * 0.62); y < h; y += 3) {
                for (let x = 0; x < w; x += 3) {
                    const p = (y - h * 0.62) / (h * 0.38);
                    if (rnd() < p * p * 1.25) {
                        ctx.clearRect(x, y, 3, 3);
                    }
                }
            }
            ctx.fillStyle = '#c9b6ff';
            ctx.fillRect(0, 0, w, 2);
        }, true);
        const capeMat = noOutline(new THREE.MeshToonMaterial({
            map: capeTex, gradientMap: toonGradient(), side: THREE.DoubleSide, alphaTest: 0.5, transparent: false,
        }));
        this.cape = new THREE.Group();
        this.cape.position.set(0, 0.02, 0);
        b.hips.add(this.cape);
        mesh(new THREE.CylinderGeometry(0.08, 0.158, 0.215, 28, 1, true, 0.95, Math.PI * 2 - 1.9), capeMat,
                this.cape, [0, -0.107, -0.004]);

        // -- spine: bare midriff
        mesh(new THREE.CylinderGeometry(0.058, 0.064, 0.085, 18), skin, b.spine, [0, 0.02, 0], null, [1, 1, 0.82]);

        // -- chest: white crop top, logo, cropped jacket with purple lining
        mesh(new THREE.SphereGeometry(0.074, 20, 14), white, b.chest, [0, 0.045, 0.002], null, [1.02, 0.86, 0.86]);
        const logo = canvasTexture(64, 48, (ctx) => {
            ctx.fillStyle = css(C.pink);
            ctx.beginPath();
            ctx.moveTo(10, 8);
            ctx.lineTo(52, 8);
            ctx.lineTo(31, 34);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = css(C.cyan);
            ctx.fillRect(14, 38, 36, 5);
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.moveTo(22, 12);
            ctx.lineTo(40, 12);
            ctx.lineTo(31, 24);
            ctx.closePath();
            ctx.fill();
        }, true);
        mesh(new THREE.PlaneGeometry(0.052, 0.039),
                noOutline(new THREE.MeshBasicMaterial({ map: logo, transparent: true })), b.chest, [0, 0.05,
                    0.0665], [-0.12, 0, 0]);

        const jacketGeo = new THREE.CylinderGeometry(0.083, 0.09, 0.092, 24, 1, true, 0.62, Math.PI * 2 - 1.24);
        mesh(jacketGeo, black, b.chest, [0, 0.05, 0], null, [1.04, 1, 0.9]);
        mesh(jacketGeo,
                new THREE.MeshToonMaterial({ color: C.purple, gradientMap: toonGradient(), side: THREE.BackSide }),
                b.chest, [0, 0.05, 0], null, [1.02, 0.99, 0.88]);
        // hood / collar bunched behind the neck
        mesh(new THREE.TorusGeometry(0.066, 0.026, 10, 20, Math.PI * 1.25), purple, b.chest,
                [0, 0.098, -0.012], [Math.PI / 2, 0, Math.PI * 0.875 + Math.PI], [1, 0.8, 0.8]);
        mesh(new THREE.TorusGeometry(0.07, 0.016, 8, 20, Math.PI * 1.1), black, b.chest,
                [0, 0.088, -0.02], [Math.PI / 2, 0, Math.PI * 0.95 + Math.PI], [1.05, 0.85, 1]);

        // -- neck
        mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.05, 12), skin, b.neck, [0, 0.012, 0]);
        mesh(new THREE.TorusGeometry(0.028, 0.006, 6, 16), black, b.neck, [0, 0.006, 0], [Math.PI / 2, 0, 0]);

        // -- arms (built along ±X in T-pose)
        for (const side of [1, -1]) {
            const S = side === 1 ? 'left' : 'right';
            const upper = b[`${S}UpperArm`];
            const lower = b[`${S}LowerArm`];
            const hand = b[`${S}Hand`];
            mesh(new THREE.SphereGeometry(0.034, 14, 10), skin, upper, [0, 0, 0]); // bare shoulder
            // slipped-off puffy sleeve
            mesh(new THREE.CapsuleGeometry(0.036, 0.05, 6, 14), black, upper, [side * 0.058, -0.002, 0],
                    [0, 0, Math.PI / 2]);
            mesh(new THREE.TorusGeometry(0.037, 0.008, 6, 16), purple, upper, [side * 0.024, 0, 0],
                    [0, Math.PI / 2, 0]);
            mesh(new THREE.TorusGeometry(0.034, 0.008, 6, 16), silver, upper, [side * 0.092, 0, 0],
                    [0, Math.PI / 2, 0]);

            if (side === 1) {
                // left: bare forearm, fingerless glove
                mesh(new THREE.CapsuleGeometry(0.023, 0.05, 6, 12), skin, lower, [side * 0.04, 0, 0],
                        [0, 0, Math.PI / 2]);
                mesh(new THREE.SphereGeometry(0.031, 14, 10), black, hand, [side * 0.012, 0, 0], null, [1.05, 0.9, 1]);
                mesh(new THREE.SphereGeometry(0.02, 10, 8), skin, hand, [side * 0.034, -0.002, 0.004], null,
                        [1, 0.8, 1]);
                mesh(new THREE.TorusGeometry(0.024, 0.006, 6, 14), black, lower, [side * 0.074, 0, 0],
                        [0, Math.PI / 2, 0]);
            } else {
                // right: the LV.999 mech gauntlet
                const dark = toon(C.blackSoft);
                mesh(new THREE.CylinderGeometry(0.034, 0.042, 0.082, 6), dark, lower, [side * 0.045, 0, 0],
                        [0, 0, side * Math.PI / 2]);
                mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.012, 6), silver, lower, [side * 0.006, 0, 0],
                        [0, 0, Math.PI / 2]);
                mesh(new THREE.BoxGeometry(0.05, 0.006, 0.05), glow(C.cyan, 1.0), lower, [side * 0.05, 0.036, 0]);
                mesh(new THREE.BoxGeometry(0.056, 0.05, 0.062), dark, hand, [side * 0.022, 0, 0]);
                this.gauntletCore = mesh(new THREE.OctahedronGeometry(0.02, 0), glow(C.yellow, 1.2), hand,
                        [side * 0.022, 0.03, 0]);
                for (let i = -1; i <= 1; i += 1) {
                    mesh(new THREE.BoxGeometry(0.034, 0.016, 0.015), black, hand,
                            [side * 0.064, -0.004, i * 0.021], [0, 0, side * -0.25]);
                }
            }
        }

        // -- legs
        for (const side of [1, -1]) {
            const S = side === 1 ? 'left' : 'right';
            const upper = b[`${S}UpperLeg`];
            const lower = b[`${S}LowerLeg`];
            const foot = b[`${S}Foot`];
            mesh(new THREE.CapsuleGeometry(0.037, 0.075, 6, 14), skin, upper, [0, -0.06, 0]);
            if (side === 1) {
                // thigh strap with a little pouch
                mesh(new THREE.TorusGeometry(0.039, 0.009, 6, 18), toon(C.lavender), upper, [0, -0.062, 0],
                        [Math.PI / 2, 0, 0]);
                mesh(new THREE.BoxGeometry(0.022, 0.03, 0.014), black, upper, [0.03, -0.064, 0.022], [0, 0.7, 0]);
                mesh(new THREE.BoxGeometry(0.01, 0.01, 0.004), glow(C.pink), upper, [0.036, -0.064, 0.03], [0, 0.7, 0]);
            } else {
                mesh(new THREE.TorusGeometry(0.038, 0.005, 6, 18), black, upper, [0, -0.085, 0], [Math.PI / 2, 0, 0]);
            }
            // mech boots
            mesh(new THREE.CylinderGeometry(0.043, 0.034, 0.118, 12), black, lower, [0, -0.056, 0]);
            mesh(new THREE.SphereGeometry(0.034, 12, 10), silver, lower, [0, -0.004, 0.022], null, [1, 1.1, 0.7]);
            mesh(new THREE.BoxGeometry(0.008, 0.07, 0.006), glow(C.cyan), lower, [0, -0.064, 0.039], [0.07, 0, 0]);
            mesh(new THREE.SphereGeometry(0.04, 14, 10), black, foot, [0, -0.014, 0.022], null, [0.98, 0.72, 1.6]);
            mesh(new THREE.BoxGeometry(0.064, 0.008, 0.112), glow(C.cyan, 0.9), foot, [0, -0.04, 0.022]);
            mesh(new THREE.BoxGeometry(0.02, 0.012, 0.012), glow(C.cyan), foot, [0, -0.004, 0.078]);
        }
    }

    #buildHead() {
        const head = this.bones.head;
        const R = 0.19;
        const skull = new THREE.Group();
        skull.position.set(0, 0.175, 0.004);
        skull.scale.set(1.04, 0.96, 1.0);
        head.add(skull);
        this.skull = skull;

        mesh(new THREE.SphereGeometry(R, 36, 28), toon(C.skin), skull);

        // face decal (canvas-drawn so expressions are cheap)
        this.faceCanvas = document.createElement('canvas');
        this.faceCanvas.width = this.faceCanvas.height = 256;
        this.faceTex = new THREE.CanvasTexture(this.faceCanvas);
        this.faceTex.colorSpace = THREE.SRGBColorSpace;
        this.faceTex.anisotropy = 4;
        const faceMat = noOutline(new THREE.MeshBasicMaterial({
            map: this.faceTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
        }));
        const face = mesh(new THREE.SphereGeometry(R * 1.006, 32, 24, Math.PI / 2 - 1.0, 2.0, 0.9, 1.45),
                faceMat, skull);
        face.renderOrder = 2;

        // ---- hair
        const hair = toon(C.hair);
        const hairDark = toon(C.hairDark);
        // cap covering top, sides and back
        mesh(new THREE.SphereGeometry(0.2, 32, 22), hair, skull, [0, 0.02, -0.026], null, [1.07, 1.0, 1.06]);

        const lockGeo = new THREE.ConeGeometry(1, 1, 10, 1);
        lockGeo.translate(0, -0.5, 0); // pivot at the root of the lock, tip pointing down
        const lock = (azimuth, elevation, length, width, tiltOut, roll, material = hair, thickness = 0.4) => {
            const pivot = new THREE.Group();
            pivot.rotation.set(0, azimuth, 0);
            skull.add(pivot);
            const y = Math.sin(elevation) * 0.2;
            const z = Math.cos(elevation) * 0.2;
            const m = mesh(lockGeo, material, pivot, [0, y, z], [tiltOut, 0, roll], [width, length, width * thickness]);
            return m;
        };
        // fringe: long centre lock between the eyes, flanked by swept bangs
        lock(0.0, 0.66, 0.135, 0.026, -0.6, 0.05);
        lock(0.24, 0.66, 0.085, 0.05, -0.62, -0.3);
        lock(-0.24, 0.66, 0.085, 0.05, -0.62, 0.3);
        lock(0.56, 0.6, 0.095, 0.052, -0.52, -0.3);
        lock(-0.56, 0.6, 0.095, 0.052, -0.52, 0.3);
        lock(0.86, 0.5, 0.11, 0.05, -0.4, -0.2, hairDark);
        lock(-0.86, 0.5, 0.11, 0.05, -0.4, 0.2, hairDark);
        // long sidelocks framing the face
        lock(1.12, 0.3, 0.25, 0.034, -0.1, -0.05, hair, 0.6);
        lock(-1.12, 0.3, 0.25, 0.034, -0.1, 0.05, hair, 0.6);

        // high ponytail: a chain of blobs sweeping out to her left, fading from
        // silver into cyan / blue curls at the tip
        const tail = new THREE.Group();
        tail.position.set(0.03, 0.18, -0.08);
        tail.rotation.set(-0.45, 0, -0.55);
        skull.add(tail);
        mesh(new THREE.TorusGeometry(0.036, 0.014, 8, 16), toon(C.black), tail, [0, 0.012, 0], [Math.PI / 2, 0, 0]);
        this.tail = [];
        const radii = [0.05, 0.062, 0.07, 0.074, 0.072, 0.066, 0.056, 0.045, 0.033, 0.022];
        const bendZ = [0, -0.3, -0.45, -0.5, -0.48, -0.4, -0.2, 0.4, 0.85, 1.0];
        const bendX = [0, -0.1, -0.12, -0.1, -0.05, 0.05, 0.1, 0.1, 0, 0];
        const hairCol = new THREE.Color(C.hair);
        const cyan = new THREE.Color(C.tipCyan);
        const blue = new THREE.Color(C.tipBlue);
        let parent = tail;
        for (let i = 0; i < radii.length; i += 1) {
            const seg = new THREE.Group();
            seg.position.set(0, i === 0 ? 0.01 : radii[i - 1] * 1.0, 0);
            seg.rotation.set(bendX[i], 0, bendZ[i]);
            parent.add(seg);
            const t = i / (radii.length - 1);
            const col = t < 0.4 ? hairCol.clone() : t < 0.72
                ? hairCol.clone().lerp(cyan, (t - 0.4) / 0.32)
                : cyan.clone().lerp(blue, (t - 0.72) / 0.28);
            mesh(new THREE.SphereGeometry(radii[i], 16, 12), toon(col), seg, [0, radii[i] * 0.6, 0], null,
                    [1, 1.15, 0.9]);
            this.tail.push({ seg, base: seg.rotation.clone(), k: (i + 1) / radii.length });
            parent = seg;
        }

        // visor pushed up into the hair
        const visorTex = canvasTexture(64, 16, (ctx, w, h) => {
            const g = ctx.createLinearGradient(0, 0, w, h);
            g.addColorStop(0, '#62e6ff');
            g.addColorStop(0.5, '#4f7dff');
            g.addColorStop(1, '#9a5cff');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = 'rgba(255,255,255,0.55)';
            ctx.fillRect(4, 2, 22, 2);
        });
        const visor = new THREE.Group();
        visor.position.set(0, 0.02, -0.024);
        visor.rotation.set(-0.16, 0, 0);
        skull.add(visor);
        mesh(new THREE.SphereGeometry(0.228, 24, 6, Math.PI / 2 - 0.74, 1.48, 0.78, 0.3),
                noOutline(new THREE.MeshBasicMaterial({ map: visorTex, transparent: true, opacity: 0.92,
                    side: THREE.DoubleSide })), visor);
        mesh(new THREE.SphereGeometry(0.224, 24, 6, Math.PI / 2 - 0.8, 1.6, 0.74, 0.38),
                toon(C.black, { side: THREE.DoubleSide }), visor);

        // hair clip + antenna on her right
        const clip = new THREE.Group();
        clip.position.set(-0.165, 0.11, 0.035);
        clip.rotation.set(0, 0, 0.5);
        skull.add(clip);
        mesh(new THREE.BoxGeometry(0.03, 0.05, 0.05), toon(C.black), clip);
        mesh(new THREE.BoxGeometry(0.008, 0.02, 0.02), glow(C.cyan), clip, [-0.017, 0, 0]);
        this.antenna = mesh(new THREE.CylinderGeometry(0.004, 0.006, 0.17, 6), glow(C.lavender, 1.0), clip,
                [0.0, 0.1, 0]);
    }

    #buildWings() {
    // Floating blade "wings" with pixel shards, hovering behind the shoulders.
        this.wings = new THREE.Group();
        this.wings.position.set(0, 0.06, -0.13);
        this.bones.chest.add(this.wings);
        this.blades = [];
        this.pixels = [];
        const bladeGeo = new THREE.ConeGeometry(1, 1, 4, 1);
        bladeGeo.translate(0, 0.5, 0);
        const dark = toon(C.navy);
        const edge = glow(C.cyan, 0.95, { transparent: true, opacity: 0.9 });
        const specs = [
            { angle: 0.5, len: 0.3, w: 0.03, r: 0.13 },
            { angle: 0.05, len: 0.25, w: 0.026, r: 0.15 },
            { angle: -0.5, len: 0.19, w: 0.022, r: 0.14 },
        ];
        for (const side of [1, -1]) {
            specs.forEach((s, i) => {
                const g = new THREE.Group();
                const a = s.angle;
                g.position.set(side * Math.cos(a) * s.r, Math.sin(a) * s.r, -0.01 * i);
                g.rotation.z = side * (a - Math.PI / 2);
                this.wings.add(g);
                mesh(bladeGeo, dark, g, null, null, [s.w, s.len, s.w * 0.28]);
                mesh(bladeGeo, edge, g, [0, s.len * 0.12, 0.004], null, [s.w * 0.36, s.len * 0.7, s.w * 0.12]);
                this.blades.push({ g, base: g.position.clone(), rot: g.rotation.z,
                    phase: i * 1.7 + (side > 0 ? 0 : 0.9), side });
            });
            const cols = [C.cyan, C.pink, C.tipBlue, C.lavender, C.cyan];
            for (let i = 0; i < 5; i += 1) {
                const size = 0.012 + (i % 3) * 0.005;
                const p = mesh(new THREE.BoxGeometry(size, size, size), glow(cols[i]), this.wings,
                        [side * (0.17 + i * 0.045), -0.1 + ((i * 37) % 9) * 0.03, 0.01]);
                this.pixels.push({ p, base: p.position.clone(), phase: i * 2.1 + side });
            }
        }
    }

    /**
     * Redraws the face texture for the current expression.
     *
     * @param {object} e Expression weights (see EXPRESSIONS in base.js).
     */
    drawFace(e) {
        const q = (v) => Math.round((v || 0) * 12);
        const key = `${q(e.blink)}|${q(e.joy)}|${q(e.surprised)}|${q(e.sleepy)}|${q(e.smug)}|${q(e.mouth)}`;
        if (key === this.faceState) {
            return;
        }
        this.faceState = key;
        const ctx = this.faceCanvas.getContext('2d');
        ctx.clearRect(0, 0, 256, 256);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const lash = '#2a2636';
        const joy = e.joy > 0.5;
        const closed = Math.max(e.blink, e.sleepy);
        const open = Math.max(0, 1 - closed) * (1 + 0.16 * e.surprised) * (1 - 0.3 * e.smug);

        ctx.fillStyle = `rgba(255,120,150,${0.26 + 0.26 * e.joy})`;
        for (const s of [-1, 1]) {
            ctx.beginPath();
            ctx.ellipse(128 + s * 78, 184, 19, 9, 0, 0, Math.PI * 2);
            ctx.fill();
        }

        for (const s of [-1, 1]) {
            const cx = 128 + s * 50;
            const cy = 142;
            ctx.strokeStyle = lash;
            if (joy) {
                ctx.lineWidth = 6;
                ctx.beginPath();
                ctx.moveTo(cx - 20, cy + 6);
                ctx.quadraticCurveTo(cx, cy - 22, cx + 20, cy + 6);
                ctx.stroke();
            } else if (open < 0.16) {
                ctx.lineWidth = 5;
                ctx.beginPath();
                ctx.moveTo(cx - 20, cy + 2);
                ctx.quadraticCurveTo(cx, cy + 12, cx + 20, cy + 2);
                ctx.stroke();
            } else {
                const w = 21;
                const h = 29 * open;
                ctx.save();
                ctx.beginPath();
                ctx.ellipse(cx, cy, w, h, 0, 0, Math.PI * 2);
                ctx.clip();
                const g = ctx.createLinearGradient(0, cy - h, 0, cy + h);
                g.addColorStop(0, '#4f536b');
                g.addColorStop(0.55, '#8d92aa');
                g.addColorStop(1, '#d9dcec');
                ctx.fillStyle = g;
                ctx.fillRect(cx - w, cy - h, w * 2, h * 2);
                ctx.fillStyle = '#2b2c3c';
                ctx.beginPath();
                ctx.ellipse(cx, cy + 1, 9, Math.min(13, h * 0.5), 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = '#ffffff';
                ctx.beginPath();
                ctx.arc(cx - 7, cy - h * 0.42, 6, 0, Math.PI * 2);
                ctx.fill();
                ctx.beginPath();
                ctx.arc(cx + 6, cy + h * 0.42, 2.4, 0, Math.PI * 2);
                ctx.fill();
                if (e.smug > 0.3 || closed > 0.2) {
                    // half-lid
                    ctx.fillStyle = css(C.skin);
                    ctx.fillRect(cx - w, cy - h - 2, w * 2, h * (0.25 + 0.4 * Math.max(e.smug * 0.8, closed)));
                }
                ctx.restore();
                // upper lash line
                const isLidDown = e.smug > 0.3 || closed > 0.2;
                const lidY = cy - h + (isLidDown ? h * (0.25 + 0.4 * Math.max(e.smug * 0.8, closed)) - 2 : 0);
                ctx.lineWidth = 6;
                ctx.beginPath();
                ctx.moveTo(cx - w - 2, cy - h * 0.15);
                ctx.quadraticCurveTo(cx - w * 0.6, lidY - 3, cx, lidY - 2);
                ctx.quadraticCurveTo(cx + w * 0.6, lidY - 3, cx + w + 2, cy - h * 0.15);
                ctx.stroke();
                ctx.lineWidth = 3.5;
                ctx.beginPath();
                ctx.moveTo(cx + s * (w + 1), cy - h * 0.2);
                ctx.lineTo(cx + s * (w + 8), cy - h * 0.48);
                ctx.stroke();
            }
            // brow
            ctx.lineWidth = 3;
            ctx.strokeStyle = '#8f93aa';
            const by = cy - 42 - 7 * e.surprised + 3 * e.sleepy;
            ctx.beginPath();
            ctx.moveTo(cx - s * 16, by + 5 * e.smug + 2);
            ctx.quadraticCurveTo(cx, by - 3, cx + s * 16, by + 1 - 2 * e.smug);
            ctx.stroke();
        }

        // tiny mark under her left eye (screen right)
        ctx.strokeStyle = '#c98a9a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(180, 180);
        ctx.lineTo(184, 174);
        ctx.stroke();

        // mouth
        const mx = 128;
        const my = 212;
        const mouth = Math.max(e.mouth, e.surprised * 0.8);
        if (mouth > 0.25) {
            ctx.fillStyle = '#8a3246';
            ctx.beginPath();
            ctx.ellipse(mx, my + 2, joy ? 11 : 7, 3 + 9 * mouth, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#ff9aa9';
            ctx.beginPath();
            ctx.ellipse(mx, my + 4 + 5 * mouth, 4, 2 + 2 * mouth, 0, 0, Math.PI * 2);
            ctx.fill();
        } else if (joy) {
            ctx.fillStyle = '#8a3246';
            ctx.beginPath();
            ctx.moveTo(mx - 12, my - 3);
            ctx.quadraticCurveTo(mx, my + 16, mx + 12, my - 3);
            ctx.closePath();
            ctx.fill();
        } else {
            ctx.strokeStyle = '#7a3142';
            ctx.lineWidth = 3;
            ctx.beginPath();
            if (e.sleepy > 0.5) {
                ctx.moveTo(mx - 5, my);
                ctx.lineTo(mx + 5, my);
            } else {
                // default smirk, pulled up on one side
                ctx.moveTo(mx - 10, my + 1);
                ctx.quadraticCurveTo(mx + 1, my + 7, mx + 12, my - 3 - 3 * e.smug);
            }
            ctx.stroke();
        }
        this.faceTex.needsUpdate = true;
    }

    /** {@inheritDoc} */
    applyPose(pose) {
        for (const name of BONES) {
            this.bones[name].quaternion.copy(pose.q[name]);
        }
        this.bones.hips.position.copy(this.rest.hips).add(pose.hips);
        this.drawFace(pose.expr);
    }

    /** {@inheritDoc} */
    setWindowVelocity(vx, vy) {
        this.motion.set(vx, vy);
    }

    /** {@inheritDoc} */
    boneWorldPosition(name, out) {
        const b = this.bones[name];
        if (!b) {
            return false;
        }
        b.getWorldPosition(out);
        return true;
    }

    /** {@inheritDoc} */
    update(dt) {
        this.time += dt;
        const t = this.time;

        // Cheap secondary motion: a damped spring chasing the body's screen
        // velocity and turn rate drives ponytail, cape and antenna.
        const yaw = this.root.rotation.y;
        const yawRate = dt > 0 ? (yaw - this.lastYaw) / dt : 0;
        this.lastYaw = yaw;
        const targetX = THREE.MathUtils.clamp(-this.motion.x * 0.5 - yawRate * 0.12, -1, 1);
        const targetY = THREE.MathUtils.clamp(this.motion.y * 0.35, -1, 1);
        const k = 60;
        const d = 9;
        this.swayVel.x += ((targetX - this.sway.x) * k - this.swayVel.x * d) * dt;
        this.swayVel.y += ((targetY - this.sway.y) * k - this.swayVel.y * d) * dt;
        this.sway.addScaledVector(this.swayVel, dt);

        for (const s of this.tail) {
            s.seg.rotation.z = s.base.z + this.sway.x * 0.34 * s.k + Math.sin(t * 1.7 + s.k * 3) * 0.035 * s.k;
            s.seg.rotation.x = s.base.x + this.sway.y * 0.25 * s.k + Math.sin(t * 1.3 + s.k * 4) * 0.03 * s.k;
        }
        this.cape.rotation.z = this.sway.x * 0.22;
        this.cape.rotation.x = -Math.abs(this.sway.x) * 0.1 + this.sway.y * 0.2 + Math.sin(t * 1.5) * 0.015;
        this.antenna.rotation.z = this.sway.x * 0.4 + Math.sin(t * 2.3) * 0.03;

        for (const b of this.blades) {
            b.g.position.y = b.base.y + Math.sin(t * 1.4 + b.phase) * 0.012 - this.sway.y * 0.03;
            b.g.position.x = b.base.x + this.sway.x * 0.03;
            b.g.rotation.z = b.rot + Math.sin(t * 1.1 + b.phase) * 0.07 * b.side;
        }
        for (const p of this.pixels) {
            p.p.position.y = p.base.y + Math.sin(t * 2 + p.phase) * 0.02;
            p.p.rotation.set(t * 0.9 + p.phase, t * 1.3, 0);
            const s = 0.7 + 0.3 * Math.sin(t * 3 + p.phase * 2);
            p.p.scale.setScalar(s);
        }
        this.gauntletCore.rotation.y = t * 2.2;
    }

    /** {@inheritDoc} */
    dispose() {
        super.dispose();
        this.faceTex.dispose();
    }
}
