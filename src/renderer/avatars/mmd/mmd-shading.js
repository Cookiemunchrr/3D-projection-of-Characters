// Shade MMD materials the way MMD does.
//
// MMD shades a surface as  texture × min(1, ambient + diffuse × light)  — for
// nearly every model that is just the texture. MMDLoader instead turns the
// ambient colour into an emissive glow that is *added* on top, which lifts
// blacks to grey and washes every colour out. This folds ambient back into the
// colour the texture is multiplied by (see Stage.setLighting('mmd')).
import * as THREE from 'three';

const MMD_LIGHT = 154 / 255; // MMD's default light colour
const TEXTURED_EMISSIVE_SCALE = 5; // the loader scaled ambient by 0.2 on textured materials

const scratchDiffuse = { r: 0, g: 0, b: 0 };
const scratchAmbient = { r: 0, g: 0, b: 0 };
const scratchColor = new THREE.Color();

/**
 * Returns one channel lit the MMD way.
 *
 * @param {number} diffuse Diffuse channel, 0..1.
 * @param {number} ambient Ambient channel, 0..1.
 * @return {number} Lit channel, 0..1.
 */
function lightChannel(diffuse, ambient) {
    return Math.min(1, ambient + diffuse * MMD_LIGHT);
}

/**
 * Converts an MMDToonMaterial from MMDLoader's emissive-ambient shading to
 * MMD's own. Other materials are left alone.
 *
 * @param {THREE.Material} material A material of an MMD mesh.
 */
export function applyMMDShading(material) {
    if (!material.isMMDToonMaterial || !material.emissive) {
        return;
    }
    const undo = material.map ? TEXTURED_EMISSIVE_SCALE : 1;
    const emissive = material.emissive;
    scratchColor.setRGB(Math.min(1, emissive.r * undo), Math.min(1, emissive.g * undo), Math.min(1, emissive.b * undo));
    scratchColor.getRGB(scratchAmbient, THREE.SRGBColorSpace);
    material.color.getRGB(scratchDiffuse, THREE.SRGBColorSpace);
    material.color.setRGB(
            lightChannel(scratchDiffuse.r, scratchAmbient.r),
            lightChannel(scratchDiffuse.g, scratchAmbient.g),
            lightChannel(scratchDiffuse.b, scratchAmbient.b),
            THREE.SRGBColorSpace);
    material.emissive.setRGB(0, 0, 0);
}
