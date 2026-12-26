// @vitest-environment jsdom
import { act, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as THREE from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ForgeTools } from './ForgeTools';
import type { ForgeViewDirection } from './ForgePreview';

const preview = vi.hoisted(() => ({
  frames: [] as { x: number; y: number; width: number; transparent: boolean; points: number; links: number }[],
  rotate: undefined as ((pose: ForgeViewDirection) => void) | undefined,
  contexts: 0,
  dispose: vi.fn(),
  capture: null as RefObject<(() => string) | null> | null,
}));
vi.mock('../../stores/appStore', () => ({ useAppStore: {} }));
vi.mock('../../lib/heroIdentity', () => ({ allHeroIdentities: () => [] }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({
  t: (key: string, values?: object) => key.endsWith('.modelStats') ? JSON.stringify(values) : key,
}) }));
vi.mock('./ForgeSources', () => ({ default: ({ captureRef, onViewDirection }: {
  captureRef: RefObject<(() => string) | null>; onViewDirection?: (pose: ForgeViewDirection) => void;
}) => {
  preview.capture = captureRef;
  preview.rotate = onViewDirection;
  return null;
} }));
vi.mock('./ForgeLibrary', () => ({ default: () => null }));
vi.mock('../locker/useOwnedGltf', () => ({ disposePreviewModel: preview.dispose }));
vi.mock('three', async importOriginal => ({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer: class {
    alpha = 1;
    domElement: HTMLCanvasElement;
    constructor(options: { canvas: HTMLCanvasElement }) {
      this.domElement = options.canvas;
      preview.contexts++;
    }
    setSize() {}
    setClearAlpha(alpha: number) { this.alpha = alpha; }
    getClearAlpha() { return this.alpha; }
    render(scene: THREE.Scene, camera: THREE.OrthographicCamera) {
      let points = 0, links = 0;
      scene.traverseVisible(node => {
        if (node instanceof THREE.Points) points += node.geometry.getAttribute('position').count;
        if (node instanceof THREE.LineSegments) links += (node.geometry.index?.count ?? 0) / 2;
      });
      preview.frames.push({ points, links, x: camera.position.x, y: camera.position.y,
        width: camera.right - camera.left, transparent: !scene.background && !this.alpha });
    }
    dispose() { preview.contexts--; }
  },
}));
vi.mock('three/examples/jsm/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    async parseAsync(buffer: ArrayBuffer) {
      const scene = new THREE.Group();
      const size = new Uint8Array(buffer)[0];
      scene.add(new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshStandardMaterial()));
      const gear = new THREE.SkinnedMesh();
      gear.name = 'Forge_belt';
      gear.geometry.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
      gear.bind(new THREE.Skeleton([]));
      if (size === 1) {
        const spine = new THREE.Bone();
        const wrist = new THREE.Bone();
        spine.name = 'Spine';
        wrist.name = 'Wrist';
        wrist.position.set(0.2, 0.2, 0);
        scene.add(spine.add(wrist));
        gear.morphTargetDictionary = { Smile: 0 };
      }
      scene.add(gear);
      return { scene, scenes: [scene], parser: { json: {} }, animations: [] };
    }
  },
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const forge = vi.fn();
let host: HTMLDivElement;
let root: Root;
const button = (key: string) => Array.from(host.querySelectorAll('button'))
  .find(b => b.textContent === 'foundry.skin.doctor.' + key)!;
const select = (index: number, value: string) => act(async () => {
  const control = host.querySelectorAll('select')[index];
  control.value = value;
  control.dispatchEvent(new Event('change', { bubbles: true }));
});
const click = (key: string) => act(async () => { button(key).click(); });
const blue = { bytes: new Uint8Array([3]) };
beforeEach(async () => {
  await import('./ForgePreview');
  preview.frames.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: { forge } });
  forge.mockImplementation(async ({ action, file }) => {
    if (action === 'files') return {
      files: ['red.glb', 'other.glb', 'original.glb', 'blue.glb'],
      families: { 'red.glb': 'original.glb', 'blue.glb': 'original.glb' },
    };
    if (action === 'preview') return file === 'blue.glb' ? blue : { bytes: new Uint8Array([1]) };
    if (action === 'stage') return { id: 'job', sha256: 'hash', report: {}, status: { state: 'ready' } };
    return {};
  });
  await act(async () => root.render(<ForgeTools hero="Celeste" skins={[]} />));
  const details = host.querySelector('details')!;
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
  await select(0, 'library');
  await select(1, 'original.glb');
  await select(3, 'blue.glb');
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  forge.mockReset();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, 'electronAPI');
});
it('holds the exact crop and angle even when sibling bounds change, then fits only the active outfit', async () => {
  const canvas = host.querySelector('canvas')!;
  await click('face');
  const angle = host.querySelector('input[type=range]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(angle, '120');
    angle.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const frame = preview.frames.at(-1);
  await click('swapOutfits');
  expect(host.querySelector('canvas')).toBe(canvas);
  expect(preview.contexts).toBe(1);
  expect(preview.frames.at(-1)).toEqual(frame);
  expect(button('face').getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector('input[type=range]')?.getAttribute('value')).toBe('120');
  expect(host.querySelectorAll('select')[3].value).toBe('original.glb');
  expect(preview.dispose).toHaveBeenCalled();
  expect(forge.mock.calls.every(([request]) => ['files', 'preview'].includes(request.action))).toBe(true);
  await click('continueFit');
  await click('stage');
  expect(forge).toHaveBeenCalledWith(expect.objectContaining({ action: 'stage', file: 'blue.glb' }));
  expect(button('installFit')).toBeDefined();
  await select(1, 'red.glb');
  expect(button('installFit')).toBeUndefined();
});
it('carries a ranked hero through review and resets the target on file change', async () => {
  forge.mockResolvedValueOnce({ scores: [{ hero: 'Ivy', measured: 7, score: 92, weakest: 2 }] });
  await click('rank');
  await click('fitHero');
  expect(forge.mock.calls.some(([req]) => req.action === 'stage')).toBe(false);
  await click('stage');
  expect(forge).toHaveBeenCalledWith(expect.objectContaining({ action: 'stage', hero: 'Ivy', file: 'original.glb' }));
  await select(1, 'red.glb');
  expect(button('installFit')).toBeUndefined();
  await click('stage');
  expect(forge).toHaveBeenCalledWith(expect.objectContaining({ action: 'stage', hero: 'Celeste', file: 'red.glb' }));
});
it('clears capture during swaps and ignores a delayed preview after switching back', async () => {
  let resolve!: (value: typeof blue) => void;
  forge.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await click('swapOutfits');
  expect(preview.capture?.current).toBeNull();
  expect(button('continueFit').disabled).toBe(true);
  await click('swapOutfits');
  await act(async () => resolve(blue));
  expect(host.querySelector('canvas')?.getAttribute('aria-label')).toBe('original.glb');
  expect(button('continueFit').disabled).toBe(false);
  const snapshot = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,a');
  expect(preview.capture?.current?.()).toBe('data:image/png;base64,a');
  expect(snapshot).toHaveBeenCalledWith('image/png');
  expect(preview.frames.slice(-2).map(frame => frame.transparent)).toEqual([true, false]);
  snapshot.mockImplementation(() => { throw new Error('capture'); });
  expect(() => preview.capture?.current?.()).toThrow('capture');
  expect(preview.frames.at(-1)?.transparent).toBe(false);
});
it('blocks failed previews and unsaved edits, recovers and separates unrelated characters', async () => {
  forge.mockRejectedValueOnce(new Error('preview'));
  await click('swapOutfits');
  expect(button('continueFit').disabled).toBe(true);
  expect(preview.capture?.current).toBeNull();
  await click('swapOutfits');
  await act(async () => {
    host.querySelector('canvas')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(button('swapOutfits').disabled).toBe(true);
  expect(host.querySelector('select')!.disabled).toBe(true);
  await click('resetGear');
  expect(button('swapOutfits').disabled).toBe(false);
  await select(1, 'other.glb');
  expect(button('swapOutfits')).toBeUndefined();
});

it('uses only the shared camera direction, preserves local scale and resets without changing crop', async () => {
  await click('waist');
  const before = preview.frames.at(-1)!;
  await act(async () => preview.rotate!({ eye: [103, 204, -40], target: [100, 200, -40] }));
  const turned = preview.frames.at(-1)!;
  expect(turned.width).toBe(before.width);
  expect(turned.x).toBeCloseTo(0.6 * before.width * 7.5);
  expect(turned.y).toBeCloseTo(0.8 * before.width * 7.5);
  await act(async () => preview.rotate!({ eye: [2, 2, 2], target: [2, 2, 2] }));
  expect(preview.frames.at(-1)).toEqual(turned);
  await click('swapOutfits');
  expect(preview.frames.at(-1)).toEqual(turned);
  await click('resetAngle');
  expect(preview.frames.at(-1)).toEqual(before);
});

it('clears a pasted pose when switching outfits and coming back', async () => {
  const input = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input,
      JSON.stringify({ format: 'skowt.cc pose', version: 1, joints: { Wrist: [0, 0, 0, 1] } }));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('namedPose.apply');
  expect(host.textContent).toContain('Wrist → Wrist');
  await click('swapOutfits');
  await click('swapOutfits');
  expect(host.textContent).not.toContain('Wrist → Wrist');
  expect(host.querySelector('textarea')?.value).toBe('');
});

it('shows loaded joints, links and morph names, keeping overlays out of captures and unrigged siblings', async () => {
  expect(host.textContent).toContain('{"bones":2,"meshes":2,"materials":2,"clips":0}');
  expect(host.textContent).toContain('Spine → Wrist');
  expect(host.textContent).toContain('Smile');
  expect(preview.frames.at(-1)?.points).toBe(0);
  await act(async () => { host.querySelector<HTMLInputElement>('[role="switch"]')!.click(); });
  expect(preview.frames.at(-1)).toMatchObject({ points: 2, links: 1 });
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,a');
  preview.capture?.current?.();
  expect(preview.frames.slice(-2).map(frame => frame.points)).toEqual([0, 2]);
  await click('swapOutfits');
  expect(preview.frames.at(-1)).toMatchObject({ points: 0, links: 0 });
  expect(host.textContent).toContain('foundry.skin.doctor.noRig');
  expect(host.textContent).not.toContain('Wrist');
  expect(host.textContent).not.toContain('foundry.skin.doctor.showSkeleton');
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(2);
});
