// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as THREE from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ForgePreview, { type ForgeViewDirection } from './ForgePreview';

const preview = vi.hoisted(() => ({ roots: [] as THREE.Group[], contexts: 0, jointX: 0 }));
vi.mock('../../lib/heroIdentity', () => ({ allHeroIdentities: () => [] }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../locker/useOwnedGltf', () => ({ disposePreviewModel: vi.fn() }));
vi.mock('three', async importOriginal => ({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer: class {
    constructor() { preview.contexts++; }
    setSize() {}
    render(scene: THREE.Scene) {
      scene.traverseVisible(node => {
        if (node instanceof THREE.Points) preview.jointX = node.geometry.getAttribute('position').getX(0);
      });
    }
    dispose() { preview.contexts--; }
  },
}));
vi.mock('three/examples/jsm/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    async parseAsync(buffer: ArrayBuffer) {
      const scene = new THREE.Group();
      const other = new Uint8Array(buffer)[0] === 3;
      const bone = new THREE.Bone();
      bone.name = other ? 'shoulder' : 'pelvis';
      bone.position.y = 1;
      scene.add(bone.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())));
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 0], 3));
      geometry.setAttribute('skinIndex', new THREE.Float32BufferAttribute([0, 0, 0, 0], 4));
      geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0], 4));
      const gear = new THREE.SkinnedMesh(geometry);
      gear.name = 'Forge_belt';
      scene.add(gear);
      scene.updateMatrixWorld(true);
      gear.bind(new THREE.Skeleton([bone]));
      preview.roots.push(scene);
      const track = new THREE.NumberKeyframeTrack(bone.name + '.position[x]', [0, 1], [0, 2]);
      const clip = new THREE.AnimationClip(other ? 'Jump' : 'Slide', 1, [track]);
      return { scene, parser: { json: {} }, animations: [clip] };
    }
  },
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const prefix = 'foundry.skin.doctor.namedPose.';
const viewRef: { current: ((pose: ForgeViewDirection) => void) | null } = { current: null };
let host: HTMLDivElement, root: Root, draw: FrameRequestCallback | undefined;
const show = (id: number) => act(async () => {
  root.render(<ForgePreview file={String(id)} hero="Test" match editing={vi.fn()} supplied={new Uint8Array([id])}
    viewRef={viewRef} perform={vi.fn()} />);
});
const button = (key: string) => Array.from(host.querySelectorAll('button')).find(b => b.textContent === prefix + key)!;
const click = (key: string) => act(async () => { button(key).click(); });
const slider = () => host.querySelector<HTMLInputElement>('[aria-label="' + prefix + 'time"]')!;
const setValue = (input: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const bone = () => preview.roots.at(-1)!.children[0];
beforeEach(async () => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { draw = fn; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { draw = undefined; });
  vi.spyOn(HTMLCanvasElement.prototype, 'getClientRects').mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  await show(1);
});
afterEach(async () => {
  await act(async () => root.unmount());
  expect(draw).toBeUndefined();
  expect(preview.contexts).toBe(0);
  host.remove();
  preview.roots.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('plays on one canvas, pauses and scrubs, carries the pose across compatible outfits and restores on cleanup', async () => {
  const frames = [0, 1].map(offset => ({
    format: 'skowt.cc pose', version: 1, character: 'Test', move: { name: 'Slide', time: 2 + offset },
    joints: { hips: [0, 0, 0, 1] }, hips: [offset, 0, 0],
  }));
  await setValue(host.querySelector('textarea')!, JSON.stringify(frames));
  await click('apply');
  await act(async () => { host.querySelector<HTMLButtonElement>('[role="switch"]')!.click(); });
  await click('play');
  await act(async () => draw!(performance.now() + 50));
  expect(bone().position.x).toBeGreaterThan(0);
  expect(preview.jointX).toBeCloseTo(bone().position.x);
  const paused = bone().position.x;
  await click('pause');
  expect(draw).toBeUndefined();
  expect(bone().position.x).toBeCloseTo(paused);
  await click('play');
  await setValue(slider(), '2.6');
  expect(draw).toBeUndefined();
  expect(preview.jointX).toBeCloseTo(.6);
  const original = bone();
  const belt = preview.roots.at(-1)!.getObjectByName('Forge_belt') as THREE.SkinnedMesh;
  expect(belt.getVertexPosition(0, new THREE.Vector3()).x).toBeCloseTo(.6);
  expect(belt.frustumCulled).toBe(false);
  belt.computeBoundingSphere();
  const bounds = belt.boundingSphere;
  const center = bounds.center.clone();
  await act(async () => {
    host.querySelector('canvas')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(belt.boundingSphere).not.toBe(bounds);
  expect(belt.boundingSphere.center.distanceTo(center)).toBeGreaterThan(0);
  await act(async () => {
    Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'foundry.skin.doctor.resetGear')!.click();
  });
  expect(belt.boundingSphere).toBe(bounds);
  expect(bounds.center).toEqual(center);
  await show(2);
  expect(belt.frustumCulled).toBe(true);
  expect(belt.getVertexPosition(0, new THREE.Vector3()).x).toBe(0);
  expect(original.position.x).toBe(0);
  expect(bone().position.x).toBeCloseTo(.6);
  expect(slider().valueAsNumber).toBeCloseTo(2.6);
  expect(preview.contexts).toBe(1);
  await click('reset');
  expect(bone().position.x).toBe(0);
  expect(slider()).toBeNull();
});

it('drops a sequence when a replacement rig has no matching joints', async () => {
  const frames = [0, 1].map(time => ({
    format: 'skowt.cc pose', version: 1, character: 'Test', move: { name: 'Slide', time },
    joints: { hips: [0, 0, 0, 1] }, hips: [time, 0, 0],
  }));
  await setValue(host.querySelector('textarea')!, JSON.stringify(frames));
  await click('apply');
  await click('play');
  await show(3);
  expect(slider()).toBeNull();
  expect(draw).toBeUndefined();
  await show(1);
  expect(slider()).toBeNull();
  expect(bone().position.x).toBe(0);
});

it('samples an embedded clip up to its last key, then rejects an unrelated clip in the same slot', async () => {
  const select = host.querySelector<HTMLSelectElement>('[aria-label="' + prefix + 'clip"]')!;
  await act(async () => {
    select.value = '0';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await setValue(slider(), '1');
  expect(bone().position.x).toBe(2);
  await setValue(slider(), '.25');
  await show(2);
  expect(bone().position.x).toBeCloseTo(.5);
  await click('play');
  const original = bone();
  await show(3);
  expect(original.position.x).toBe(0);
  expect(draw).toBeUndefined();
  expect(slider()).toBeNull();
  expect(bone().position.x).toBe(0);
});
