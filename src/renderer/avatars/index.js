import { ChibiAvatar } from './chibi.js';

export const MODEL_EXTENSIONS = ['pmx', 'pmd', 'vrm', 'glb', 'gltf'];

/**
 * @param {{url: string, ext: string, name?: string} | null} spec
 *        null loads the built-in stand-in.
 */
export async function loadAvatar(spec) {
  if (!spec) return new ChibiAvatar();
  const ext = (spec.ext || '').toLowerCase();
  if (ext === 'pmx' || ext === 'pmd') {
    const { loadMMDAvatar } = await import('./mmd.js');
    return loadMMDAvatar(spec.url, spec.name);
  }
  if (ext === 'vrm' || ext === 'glb' || ext === 'gltf') {
    const { loadGLTFAvatar } = await import('./gltf.js');
    return loadGLTFAvatar(spec.url, spec.name);
  }
  throw new Error(`Unsupported model type ".${ext}" (use ${MODEL_EXTENSIONS.join(', ')})`);
}
