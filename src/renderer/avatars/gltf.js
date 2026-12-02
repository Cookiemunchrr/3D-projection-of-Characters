// VRM and generic glTF / GLB avatars.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { Avatar, BONES, fitToUnitHeight, metricsFromJoints } from './base.js';
import { RetargetRig, mapGenericBones } from './rig.js';

const _v = new THREE.Vector3();

/**
 * Loads a VRM / GLB / glTF file as an avatar.
 *
 * @param {string} url Model URL.
 * @param {string} [label] Name to show for it.
 * @return {Promise<Avatar>} A VRM avatar when the file is VRM, otherwise a glTF avatar.
 */
export async function loadGLTFAvatar(url, label) {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.loadAsync(url);
    const vrm = gltf.userData.vrm;
    const avatar = vrm ? new VRMAvatar(vrm) : new GLTFAvatar(gltf);
    avatar.label = label || avatar.label;
    return avatar;
}

/**
 * A VRM model: humanoid bones, expressions, eye look-at and spring bones come
 * from three-vrm.
 */
class VRMAvatar extends Avatar {
    constructor(vrm) {
        super();
        this.kind = 'vrm';
        this.vrm = vrm;
        this.label = (vrm.meta && (vrm.meta.name || vrm.meta.title)) || 'VRM model';
        // VRM 0.x models face -Z; after rotateVRM0 their local frame is turned
        // 180° about Y relative to ours, so x/z components flip.
        this.flip = vrm.meta && vrm.meta.metaVersion === '0' ? -1 : 1;

        VRMUtils.removeUnnecessaryVertices(vrm.scene);
        VRMUtils.combineSkeletons(vrm.scene);
        VRMUtils.rotateVRM0(vrm);
        vrm.scene.traverse((o) => {
            o.frustumCulled = false;
        });

        const { fit, scale, halfWidth } = fitToUnitHeight(vrm.scene, { x: 0, z: 0 }, true);
        this.scale = scale;
        this.halfWidth = halfWidth;
        this.root.add(fit);
        this.root.updateMatrixWorld(true);

        this.nodes = {};
        this.restHips = new THREE.Vector3();
        for (const name of BONES) {
            this.nodes[name] = vrm.humanoid.getNormalizedBoneNode(name);
        }
        if (this.nodes.hips) {
            this.restHips.copy(this.nodes.hips.position);
        }
        const jointPosition = (name) => {
            return this.nodes[name] ? this.nodes[name].getWorldPosition(new THREE.Vector3()) : null;
        };
        this.metrics = metricsFromJoints(jointPosition);

        this.lookTarget = new THREE.Object3D();
        this.root.add(this.lookTarget);
        this.lookTarget.position.set(0, this.metrics.headY, 3);
        if (vrm.lookAt) {
            vrm.lookAt.target = this.lookTarget;
        }
        // MToon draws its own outlines; skip the screen-space pass.
        this.wantsOutline = false;
    }

    /** {@inheritDoc} */
    applyPose(pose) {
        const f = this.flip;
        for (const name of BONES) {
            const node = this.nodes[name];
            if (!node) {
                continue;
            }
            const q = pose.q[name];
            node.quaternion.set(q.x * f, q.y, q.z * f, q.w);
        }
        if (this.nodes.hips) {
            this.nodes.hips.position.set(
                    this.restHips.x + (pose.hips.x * f) / this.scale,
                    this.restHips.y + pose.hips.y / this.scale,
                    this.restHips.z + (pose.hips.z * f) / this.scale,
            );
        }
        const em = this.vrm.expressionManager;
        if (em) {
            const e = pose.expr;
            const joy = e.joy;
            em.setValue('happy', joy);
            em.setValue('blink', joy > 0.5 ? 0 : Math.max(e.blink, e.sleepy));
            em.setValue('surprised', e.surprised);
            em.setValue('aa', Math.max(e.mouth, e.surprised * 0.4));
            em.setValue('relaxed', joy > 0.5 ? 0 : e.smug * 0.6);
        }
    }

    /** {@inheritDoc} */
    setLookTarget(point) {
        this.lookTarget.position.copy(this.root.worldToLocal(_v.copy(point)));
    }

    /** {@inheritDoc} */
    boneWorldPosition(name, out) {
        const node = this.vrm.humanoid.getRawBoneNode(name);
        if (!node) {
            return false;
        }
        node.getWorldPosition(out);
        return true;
    }

    /** {@inheritDoc} */
    update(dt) {
        this.vrm.update(dt);
    }

    /** {@inheritDoc} */
    dispose() {
        VRMUtils.deepDispose(this.vrm.scene);
    }
}

/**
 * A plain glTF / GLB model, posed through name-matched bones (or bobbing
 * gently when it has no humanoid skeleton).
 */
class GLTFAvatar extends Avatar {
    constructor(gltf) {
        super();
        this.kind = 'gltf';
        this.label = 'glTF model';
        const scene = gltf.scene;
        scene.traverse((o) => {
            o.frustumCulled = false;
        });
        const { fit, halfWidth } = fitToUnitHeight(scene);
        this.halfWidth = halfWidth;
        this.root.add(fit);
        this.root.updateMatrixWorld(true);

        const rig = new RetargetRig(this.root, mapGenericBones(scene));
        if (rig.complete) {
            this.rig = rig;
            this.metrics = rig.metrics;
        } else {
            // Not a humanoid we recognise: bob the whole body and, if the file
            // ships its own animation, loop that.
            this.humanoid = false;
            this.body = fit;
            this.bodyRest = fit.position.clone();
            if (gltf.animations && gltf.animations.length) {
                this.mixer = new THREE.AnimationMixer(scene);
                const clip = gltf.animations.find((c) => /idle/i.test(c.name)) || gltf.animations[0];
                this.mixer.clipAction(clip).play();
            }
        }
    }

    /** {@inheritDoc} */
    applyPose(pose) {
        if (this.rig) {
            this.rig.apply(pose);
        } else {
            this.body.position.copy(this.bodyRest).add(pose.hips);
            this.body.quaternion.copy(pose.q.hips).multiply(pose.q.spine);
        }
    }

    /** {@inheritDoc} */
    boneWorldPosition(name, out) {
        return this.rig ? this.rig.boneWorldPosition(name, out) : false;
    }

    /** {@inheritDoc} */
    update(dt) {
        if (this.mixer) {
            this.mixer.update(dt);
        }
    }
}
