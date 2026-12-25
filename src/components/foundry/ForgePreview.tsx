import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { disposePreviewModel } from '../locker/useOwnedGltf';
import { Select } from '../common/forms';
import { Button } from '../common/ui';

export default function ForgePreview({ file }: { file: string }) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [model, setModel] = useState<GLTF>();
  const [error, setError] = useState(false);
  const [yaw, setYaw] = useState(20);
  const [crop, setCrop] = useState('full');
  const [pose, setPose] = useState(-1);
  const [back, setBack] = useState('#24303c');
  const renderer = useRef<THREE.WebGLRenderer | null>(null);
  useEffect(() => {
    let active = true;
    let loaded: GLTF | undefined;
    void (async () => {
      const { bytes } = await window.electronAPI.forge({ action: 'preview', file });
      if (!active || !bytes) return;
      const asset = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
      if (!active) { disposePreviewModel(asset); return; }
      loaded = asset;
      const view = new THREE.WebGLRenderer({ canvas: canvas.current!, antialias: true, preserveDrawingBuffer: true });
      view.setSize(768, 768, false);
      renderer.current = view;
      setModel(asset);
    })().catch(() => { if (active) setError(true); });
    return () => {
      active = false;
      if (loaded) disposePreviewModel(loaded);
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [file]);
  useEffect(() => {
    if (!model || !renderer.current) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(back);
    const light = new THREE.DirectionalLight(0xfff3df, 2);
    light.position.set(2, 4, 3);
    scene.add(model.scene, new THREE.HemisphereLight(0xffffff, 0xc2c9dd, 1.9), light);
    const mixer = new THREE.AnimationMixer(model.scene);
    const clip = model.animations[pose];
    if (clip) {
      mixer.clipAction(clip).play();
      mixer.setTime(clip.duration * 0.35);
    }
    scene.updateMatrixWorld(true);
    model.scene.traverse(o => { if (o instanceof THREE.SkinnedMesh) o.skeleton.update(); });
    const bounds = new THREE.Box3().setFromObject(model.scene, true);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    let radius = Math.max(size.x, size.y, size.z, 0.001) * 0.55;
    if (crop === 'face') {
      const head = model.scene.getObjectsByProperty('isBone', true).find(b => /head$|頭$/i.test(b.name));
      center.y += size.y * 0.32;
      if (head) head.getWorldPosition(center);
      radius = size.y * 0.19;
    } else if (crop === 'waist') radius = size.y * 0.23;
    const camera = new THREE.OrthographicCamera(-radius, radius, radius, -radius, 0.001, radius * 40);
    const angle = yaw * Math.PI / 180;
    camera.position.copy(center).addScaledVector(new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle)), radius * 15);
    camera.lookAt(center);
    renderer.current.render(scene, camera);
    return () => { mixer.stopAllAction(); mixer.uncacheRoot(model.scene); scene.remove(model.scene); };
  }, [model, yaw, crop, pose, back]);
  return <div className="space-y-2">
    <canvas ref={canvas} aria-label={file} className="mx-auto aspect-square w-full max-w-sm rounded-md bg-surface" />
    {error ? <p role="alert">{t('foundry.skin.doctor.failed')}</p> : !model ? <p role="status">{t('foundry.skin.doctor.working')}</p> : <>
      <div className="flex flex-wrap gap-1">
        {(['full','waist','face'] as const).map(key => <Button key={key} size="sm" aria-pressed={crop === key}
          variant={crop === key ? 'primary' : 'secondary'} onClick={() => setCrop(key)}>{t(`foundry.skin.doctor.${key}`)}</Button>)}
      </div>
      {model.animations.length > 0 && <Select inputSize="sm" aria-label={t('foundry.skin.doctor.pose')} value={pose} onChange={e => setPose(Number(e.target.value))}>
        <option value={-1}>{t('foundry.skin.doctor.pose')}</option>
        {model.animations.map((clip,i) => <option key={clip.uuid} value={i}>{clip.name || i+1}</option>)}
      </Select>}
      <label className="flex items-center gap-2">{t('foundry.skin.doctor.angle')}
        <input type="range" className="min-w-0 flex-1" min="-180" max="180" value={yaw} onChange={e => setYaw(Number(e.target.value))} />
        <output>{yaw}°</output>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input type="color" aria-label={t('foundry.skin.doctor.backdrop')} value={back} onChange={e => setBack(e.target.value)} />
        <Button variant="secondary" size="sm" onClick={() => void window.electronAPI.forge({ action: 'portrait',
          png: canvas.current!.toDataURL().split(',')[1] }).catch(() => setError(true))}>{t('foundry.skin.doctor.png')}</Button>
      </div>
    </>}
  </div>;
}
