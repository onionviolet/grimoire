import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { disposePreviewModel } from '../locker/useOwnedGltf';
import { bindNamedMotion } from '../../lib/forgeMotion';
import { mapPose, type NamedPose } from '../../lib/skowtNamedPose';
import { ForgeNamedPose } from './ForgeNamedPose';
import { neutral, pieceMatrix, type Adjustment } from '../../lib/forgeAccessory';
import { forgePieces, type ForgePiece } from '../../types/skinDoctor';
import { Input, Select } from '../common/forms';
import { accessoryContacts, defaultMotion, secondaryMotion } from '../../lib/forgePhysics';
import { Button, Toggle } from '../common/ui';

import type { ForgeRequest, ForgeResult } from '../../types/skinDoctor';
import { allHeroIdentities } from '../../lib/heroIdentity';

const roster = allHeroIdentities().filter(h => h.status !== 'unreleased').map(h => h.displayName);
const orbit = (yaw: number, elevation: number) =>
  new THREE.Euler(-elevation * Math.PI / 180, yaw * Math.PI / 180, 0, 'YXZ');

function rigOverlay(bones: THREE.Object3D[]) {
  const parentLinks: number[] = [];
  const index = new Map(bones.map((bone, i) => [bone, i]));
  bones.forEach((bone, i) => {
    let ancestor = bone.parent;
    while (ancestor && !index.has(ancestor)) ancestor = ancestor.parent;
    const parent = ancestor && index.get(ancestor);
    if (parent != null) parentLinks.push(parent, i);
  });
  const positions = new THREE.BufferAttribute(new Float32Array(bones.length * 3), 3);
  const style = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false };
  const links = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', positions).setIndex(parentLinks),
    new THREE.LineBasicMaterial({ ...style, color: new THREE.Color().setRGB(0.1, 0.85, 1) }),
  );
  const joints = new THREE.Points(
    new THREE.BufferGeometry().setAttribute('position', positions),
    new THREE.PointsMaterial({ ...style, size: 6, sizeAttenuation: false }),
  );
  links.frustumCulled = joints.frustumCulled = false;
  links.renderOrder = 11;
  joints.renderOrder = 12;
  const group = new THREE.Group().add(links, joints);
  const point = new THREE.Vector3();
  return {
    group,
    update() {
      bones.forEach((bone, i) => {
        point.setFromMatrixPosition(bone.matrixWorld);
        positions.setXYZ(i, point.x, point.y, point.z);
      });
      positions.needsUpdate = true;
    },
    dispose() {
      group.removeFromParent();
      links.geometry.dispose();
      links.material.dispose();
      joints.geometry.dispose();
      joints.material.dispose();
    },
  };
}

type MotionSelection = { frames: NamedPose[]; keys: string[] } | { index: number; name: string; duration: number };

export type ForgeViewDirection = { eye: [number, number, number]; target: [number, number, number] };

export default function ForgePreview({ file, hero, match, result, perform, editing, supplied, creature = false, captureRef, viewRef, onRendered, onFitHero }: {
  onFitHero?: (hero: string) => void;
  viewRef?: RefObject<((pose: ForgeViewDirection) => void) | null>;
  captureRef?: RefObject<(() => string) | null>;
  onRendered?: (file: string) => void;
  editing?:(dirty:boolean)=>void;
  creature?: boolean;
  supplied?: Uint8Array;
  file: string; hero: string; match: boolean; result?: ForgeResult; perform: (args: ForgeRequest) => Promise<void>;
}) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [model, setModel] = useState<GLTF>();
  const [error, setError] = useState(false);
  const [yaw, setYaw] = useState(20);
  const [elevation, setElevation] = useState(0);
  useImperativeHandle(viewRef, () => ({ eye, target }: ForgeViewDirection) => {
    // Share poses have their own scene origin and scale. Only apply the bearing.
    const [x, y, z] = eye.map((v, i) => v - target[i]);
    if (![x, y, z].every(Number.isFinite) || !(x || y || z)) return;
    setYaw(Math.atan2(x, z) * 180 / Math.PI);
    setElevation(Math.atan2(y, Math.hypot(x, z)) * 180 / Math.PI);
  }, []);
  const [changes,update] = useState<Partial<Record<ForgePiece,Adjustment>>>({});
  const [selected,pick]=useState<ForgePiece>();
  const [label,rename]=useState('Outfit');
  const pieces=forgePieces.filter(key=>model?.scene.getObjectByName(key) instanceof THREE.SkinnedMesh);
  const piece=selected ?? pieces[0];
  const current=changes[piece] ?? neutral;
  const drag=useRef<{x:number;y:number;start:Adjustment;factor:number}|undefined>(undefined);
  const radiusRef=useRef(0);
  const change=(edit:Partial<Adjustment>)=>{
    if(!editing || !piece) return;
    editing(true);
    update({...changes,[piece]:{...current,...edit}});
  };
  const offset=(start:Adjustment,dx:number,dy:number)=>{
    const cm=(n:number)=>Math.round(Math.min(50,Math.max(-50,n)));
    // Keep drag and keyboard offsets in the camera plane even from above.
    const delta = new THREE.Vector3(dx, -dy, 0).applyEuler(orbit(yaw, elevation));
    change({ x: cm(start.x + delta.x), y: cm(start.y + delta.y), z: cm(start.z + delta.z) });
  };
  const [crop, setCrop] = useState('full');
  const [pose, setPose] = useState(-1);
  const [back, setBack] = useState('#24303c');
  const [color, setColor] = useState('#99dfff');
  const [material, setMaterial] = useState(0);
  const [lookName, nameLook] = useState('');
  const [extra, setExtra] = useState('Vindicta');
  const materials: { name?: string }[] = model?.parser.json.materials ?? [];
  const [playing, play] = useState(false);
  const [motion, tune] = useState(defaultMotion);
  const [response,setResponse] = useState(0);
  const [follow,setFollow]=useState(0);
  const [surface,scope]=useState('');
  const [reactive,react]=useState(false);
  const [socket,attach]=useState('');
  const [shape,choose]=useState('gem');
  const [side,shift]=useState(0);
  const [depth,move]=useState(0);
  const [height,lift]=useState(12);
  const [scale,resize]=useState(8);
  const [selection, setSelection] = useState<MotionSelection>();
  const named = selection && 'frames' in selection ? selection.frames : undefined;
  const embedded = selection && 'index' in selection ? selection : undefined;
  const start = named?.[0].move?.time ?? 0;
  const end = named?.at(-1)?.move?.time ?? embedded?.duration ?? 0;
  const playhead = useRef(0);
  const seek = useRef<((time: number) => void) | null>(null);
  const scrubber = useRef<HTMLInputElement>(null);
  const elapsed = useRef<HTMLOutputElement>(null);
  function selectMotion(next?: MotionSelection) {
    play(false);
    playhead.current = next && 'frames' in next ? next.frames[0].move?.time ?? 0 : 0;
    setSelection(next);
  }
  const [showSkeleton, setShowSkeleton] = useState(false);
  const portrait = useRef<(() => string) | null>(null);
  const [allJoints, setAllJoints] = useState(false);
  const [hidden, setHidden] = useState<string[]>([]);
  const { bones, meshes, surfaceCount, morphs, layers } = useMemo(() => {
    const bones: THREE.Bone[] = [];
    const surfaces = new Set<THREE.Material>();
    const targets = new Set<string>();
    const layers: THREE.Mesh[] = [];
    model?.scene.traverse(node => {
      if (node instanceof THREE.Bone) bones.push(node);
      if (!(node instanceof THREE.Mesh)) return;
      layers.push(node);
      for (const material of [node.material].flat()) surfaces.add(material);
      for (const name of Object.keys(node.morphTargetDictionary ?? {})) targets.add(name);
    });
    return { bones, layers, meshes: layers.length, surfaceCount: surfaces.size, morphs: [...targets] };
  }, [model]);
  const bodyBones = useMemo(() => bones.filter(b => /^(?:pelvis|hips|spine(?:_\d+)?|chest|neck(?:_\d+)?|head|(?:clavicle|arm_upper|arm_lower|hand|leg_upper|leg_lower|ankle|shoulder|elbow|wrist|hip|knee)[_-][lr])$/i.test(b.name)), [bones]);
  const canSimplify = bones.length > 64 && bodyBones.length >= 12;
  const visibleBones = canSimplify && !allJoints ? bodyBones : bones;
  const [finish,setFinish] = useState('natural');
  const [contact,setContact] = useState(false);
  const clearance=useRef<HTMLOutputElement>(null);
  const stats = useRef<HTMLOutputElement>(null);
  const renderer = useRef<THREE.WebGLRenderer | null>(null);
  // The library keeps this canvas for one family. Never show or edit the old model
  // under the new filename, even if the next preview is slow or fails.
  const [activeFile, setActiveFile] = useState(file);
  const frames = useRef(new Map<string, { center: THREE.Vector3; radius: number }>());
  if (activeFile !== file) {
    setActiveFile(file);
    play(false);
    if (named?.length === 1 || result?.baked === file) setSelection(undefined);
    setHidden([]);
    setAllJoints(false);
    setModel(undefined);
    setError(false);
    pick(undefined);
    update({});
    rename('Outfit');
    nameLook('');
  }
  // Keep a paused instant across sibling swaps only when the same clip or
  // named joints are present. Never animate an unrelated track at that index.
  if (model && activeFile === file && selection) {
    if ('frames' in selection) {
      const mapped = new Set(mapPose(selection.frames[0], bones).values());
      if (!selection.keys.every(key => mapped.has(key))) setSelection(undefined);
    } else {
      const clip = model.animations[selection.index];
      if (clip?.name !== selection.name || clip.duration !== selection.duration) setSelection(undefined);
    }
  }
  useLayoutEffect(() => () => {
    drag.current = undefined;
    if (captureRef) captureRef.current = null;
    onRendered?.('');
  }, [file, onRendered, captureRef]);
  useEffect(() => () => {
    renderer.current?.dispose();
    renderer.current = null;
  }, []);
  useEffect(() => {
    let active = true;
    let loaded: GLTF | undefined;
    void (async () => {
      const { bytes } = supplied ? { bytes:supplied } : await window.electronAPI.forge({ action: 'preview', file });
      if (!active) return;
      if (!bytes) throw new Error('Missing model');
      const asset = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
      if (!active) { disposePreviewModel(asset); return; }
      loaded = asset;
      // Match only exports the body. Keep detached props out of the camera bounds too.
      if (match && !viewRef) {
        const props: THREE.Object3D[]=[];
        asset.scene.traverse(o=>{
          if ((o instanceof THREE.Mesh || o instanceof THREE.Group) && (/(^|[._ -])(gun|weapon|sword|bow|prop|baton)([._ -]|$)/i.test(o.name)
              || (o.userData.forge_port && o.name.endsWith('_kept')))) props.push(o);
        });
        for (const prop of props) prop.removeFromParent();
        if (props.length) asset.scenes.push(new THREE.Group().add(...props));
      }
      if (!renderer.current) {
        const view = new THREE.WebGLRenderer({ canvas: canvas.current!, alpha: !!captureRef, antialias: true, preserveDrawingBuffer: true });
        view.setSize(768, 768, false);
        renderer.current = view;
      }
      setMaterial(Math.max(0, asset.parser.json.materials?.findIndex((item: { name?: string }) =>
        /cloth|jacket|shirt|dress/i.test(item.name ?? '')) ?? 0));
      setModel(asset);
    })().catch(() => { if (active) setError(true); });
    return () => {
      active = false;
      if (loaded) disposePreviewModel(loaded);
    };
  }, [file, supplied, match, captureRef, viewRef]);
  useLayoutEffect(() => {
    const view = renderer.current;
    if (!model || !view) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(back);
    const light = new THREE.DirectionalLight(0xfff3df, 2);
    light.position.set(2, 4, 3);
    scene.add(model.scene, new THREE.HemisphereLight(0xffffff, 0xc2c9dd, 1.9), light);
    const muted = layers.filter(mesh => mesh.visible && hidden.includes(mesh.uuid));
    for (const mesh of muted) mesh.visible = false;
    const originals = new Map<THREE.MeshStandardMaterial,number[]>();
    model.scene.traverse(o=>{
      if (!(o instanceof THREE.Mesh)) return;
      for (const mat of [o.material].flat()) {
        if (!(mat instanceof THREE.MeshStandardMaterial) || originals.has(mat)) continue;
        if (surface && mat.name!==surface) continue;
        originals.set(mat,[mat.roughness,mat.metalness,mat.emissive.r,mat.emissive.g,mat.emissive.b]);
        if (finish !== 'natural') {
          mat.roughness = finish === 'wet' ? .09 : finish === 'metal' ? .32 : .55;
          mat.metalness = finish === 'metal' ? .76 : .04;
        }
      }
    });
    const mixer = new THREE.AnimationMixer(model.scene);
    const binding = named && bindNamedMotion(model.scene, bones, named);
    const clip = model.animations[embedded?.index ?? pose];
    const action = !named && clip ? mixer.clipAction(clip).play() : undefined;
    function sample(time: number) {
      playhead.current = time;
      if (binding) binding.seek(time);
      if (action) {
        // Direct sampling avoids wrapping the final key back to zero.
        action.time = time;
        mixer.update(0);
      }
      if (scrubber.current) scrubber.current.value = String(time);
      if (elapsed.current) elapsed.current.value = time.toFixed(2) + ' / ' + end.toFixed(2);
    }
    if (selection) sample(playhead.current);
    else if (action) mixer.setTime(clip.duration * 0.35);
    scene.updateMatrixWorld(true);
    const restore: (() => void)[] = [];
    model.scene.traverse(mesh => {
      if (!(mesh instanceof THREE.SkinnedMesh)) return;
      mesh.skeleton.update();
      // Cached rest bounds can leave the viewport while animated gear is in view.
      if (selection && mesh.frustumCulled) {
        mesh.frustumCulled = false;
        restore.push(() => { mesh.frustumCulled = true; });
      }
    });
    const bounds = new THREE.Box3().setFromObject(model.scene, true);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    let radius = Math.max(size.x, size.y, size.z, 0.001) * (socket ? 0.76 : 0.55);
    if (crop === 'face') {
      const head = model.scene.getObjectsByProperty('isBone', true).find(b => /head$|頭$/i.test(b.name));
      center.y += size.y * 0.32;
      if (head) head.getWorldPosition(center);
      radius = size.y * 0.19;
    } else if (crop === 'waist') radius = size.y * 0.23;
    // A hat or belt can change the bounds. Hold the first framing at each zoom
    // so swapping clothes never makes the whole character jump.
    if (editing) {
      const frame = frames.current.get(crop);
      if (frame) {
        center.copy(frame.center);
        radius = frame.radius;
      } else {
        frames.current.set(crop, { center: center.clone(), radius });
      }
    }
    radiusRef.current=radius;
    for (const name of forgePieces) {
      const edit=changes[name];
      const mesh=model.scene.getObjectByName(name);
      if (!edit || !(mesh instanceof THREE.SkinnedMesh)) continue;
      const original=mesh.geometry;
      const copy=original.clone();
      copy.computeBoundingBox();
      copy.applyMatrix4(pieceMatrix(copy.boundingBox!.getCenter(new THREE.Vector3()),edit));
      const sphere = mesh.boundingSphere;
      mesh.geometry = copy;
      mesh.boundingSphere = new THREE.Sphere();
      mesh.computeBoundingSphere();
      restore.push(() => { mesh.geometry = original; mesh.boundingSphere = sphere; copy.dispose(); });
    }
    const anchor=socket ? model.scene.getObjectByName(socket) : undefined;
    const charm=anchor ? new THREE.Mesh(shape==='halo' ? new THREE.TorusGeometry(1,.13,10,36)
      : shape==='orb' ? new THREE.SphereGeometry(1,24,16) : new THREE.OctahedronGeometry(),
      new THREE.MeshStandardMaterial({color,metalness:.32,roughness:.24})) : undefined;
    const span=Math.max(size.x,size.y,size.z);
    if (anchor && charm) {
      scene.add(charm);
      charm.scale.setScalar(scale*span/200);
    }
    const previous=new THREE.Vector3();
    let pulse=0;
    const driver=anchor ?? model.scene.getObjectsByProperty('isBone',true).find(b=>/head|spine|cog/i.test(b.name));
    function updateStyle(initial=false) {
      if (!driver) return;
      const pos=driver.getWorldPosition(new THREE.Vector3());
      if (charm) {
        driver.getWorldQuaternion(charm.quaternion);
        charm.position.copy(pos);
        charm.position.add(new THREE.Vector3(side,height,depth).multiplyScalar(span/100).applyQuaternion(model!.scene.quaternion));
      }
      if (!initial && reactive) {
        pulse=Math.max(.88*pulse,Math.min(1,pos.distanceTo(previous)*90/Math.max(span,.001)));
        const glow=new THREE.Color(color).multiplyScalar(pulse*.45);
        originals.forEach((v,mat)=>mat.emissive.setRGB(v[2],v[3],v[4]).add(glow));
        charm?.material.emissive.copy(glow);
      }
      previous.copy(pos);
    }
    updateStyle(true);
    if (charm && clearance.current) {
      charm.updateMatrixWorld();
      const {hits,samples}=accessoryContacts(model.scene,charm,shape);
      clearance.current.textContent=t('foundry.skin.doctor.overlap',{hits,samples});
    }
    const camera = new THREE.OrthographicCamera(-radius, radius, radius, -radius, 0.001, radius * 40);
    camera.rotation.copy(orbit(yaw, elevation));
    camera.position.copy(center).add(new THREE.Vector3(0, 0, radius * 15).applyQuaternion(camera.quaternion));
    const rig = showSkeleton && visibleBones.length ? rigOverlay(visibleBones) : undefined;
    if (rig) {
      scene.add(rig.group);
      rig.update();
    }
    view.render(scene, camera);
    const snapshot = (transparent: boolean) => {
      if (!rig && !transparent) return view.domElement.toDataURL('image/png');
      const background = scene.background;
      const alpha = view.getClearAlpha();
      try {
        if (rig) rig.group.visible = false;
        if (transparent) {
          scene.background = null;
          view.setClearAlpha(0);
        }
        view.render(scene, camera);
        return view.domElement.toDataURL('image/png');
      } finally {
        if (rig) rig.group.visible = true;
        scene.background = background;
        view.setClearAlpha(alpha);
        view.render(scene, camera);
      }
    };
    portrait.current = () => snapshot(false);
    if (captureRef) captureRef.current = () => snapshot(true);
    onRendered?.(file);
    const dots = new THREE.InstancedMesh(new THREE.SphereGeometry(radius*.014,8,6),
      new THREE.MeshBasicMaterial({color:0xff7044,depthTest:false}),128);
    dots.renderOrder = 10;
    dots.count = 0;
    dots.frustumCulled = false;
    if (contact) scene.add(dots);
    if (selection) seek.current = time => {
      sample(time);
      scene.updateMatrixWorld(true);
      rig?.update();
      view.render(scene, camera);
    };
    const dynamics = playing && !selection ? secondaryMotion(model.scene, motion,response,contact ? point=>{
      if (dots.count<128) dots.setMatrixAt(dots.count++,new THREE.Matrix4().setPosition(point));
    } : undefined,follow) : null;
    let frame = 0, last = performance.now(), buffer = 0;
    function draw(now: number) {
      if (!model || !renderer.current) return;
      if (!canvas.current?.getClientRects().length || document.hidden) {
        last = now;
        frame = requestAnimationFrame(draw);
        return;
      }
      const dt = Math.min(0.08, Math.max(0, (now - last) / 1000));
      last = now;
      if (selection && end > start) {
        const time = playhead.current + dt;
        seek.current?.(time >= end ? start + (time - start) % (end - start) : time);
        frame = requestAnimationFrame(draw);
        return;
      }
      if (!dynamics) return;
      buffer += dt;
      while (buffer >= 1 / 60) {
        dynamics.restore();
        mixer.update(1 / 60);
        dots.count = 0;
        const step = dynamics.step(1 / 60);
        updateStyle();
        dots.instanceMatrix.needsUpdate = true;
        if (stats.current) stats.current.textContent = t(creature || !dynamics.skirt ? 'foundry.skin.doctor.petStats' : 'foundry.skin.doctor.motionStats', {
          count: dynamics.count, hem: dynamics.skirt ? (step.hemAngle * 180 / Math.PI).toFixed(1) : 'n/a', contacts: step.contacts,
        });
        buffer -= 1 / 60;
      }
      if (rig) {
        model.scene.updateMatrixWorld(true);
        rig.update();
      }
      renderer.current.render(scene, camera);
      frame = requestAnimationFrame(draw);
    }
    if (playing) frame = requestAnimationFrame(draw);
    return () => {
      if (captureRef) captureRef.current = null;
      portrait.current = null;
      rig?.dispose();
      cancelAnimationFrame(frame);
      dynamics?.reset();
      restore.forEach(fn=>fn());
      dots.dispose();
      dots.geometry.dispose();
      dots.material.dispose();
      charm?.geometry.dispose();
      charm?.material.dispose();
      originals.forEach(([rough,metal,r,g,b],mat)=>{ mat.roughness=rough; mat.metalness=metal; mat.emissive.setRGB(r,g,b); });
      for (const mesh of muted) mesh.visible = true;
      seek.current = null;
      binding?.restore();
      mixer.stopAllAction();
      mixer.uncacheRoot(model.scene);
      if (selection) {
        model.scene.updateMatrixWorld(true);
        for (const mesh of layers) if (mesh instanceof THREE.SkinnedMesh) mesh.skeleton.update();
      }
      scene.remove(model.scene);
    };
  }, [model, file, bones, visibleBones, layers, hidden, named, selection, embedded, start, end, showSkeleton, editing, captureRef, onRendered, changes, yaw, elevation, crop, pose, back, playing, motion, response, follow, finish, contact, creature, surface, socket, shape, color, height, side, depth, scale, reactive, t]);
  return <div className="space-y-2">
    <canvas ref={canvas} aria-label={file} tabIndex={editing && piece ? 0 : undefined}
      className={`mx-auto aspect-square w-full max-w-sm rounded-md bg-surface ${model ? '' : 'invisible'} ${editing && piece?'touch-none cursor-move':''}`}
      onPointerDown={e=>{
        if (!editing || !piece || e.button!==0 || e.currentTarget.closest('fieldset:disabled')) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={x:e.clientX,y:e.clientY,start:current,factor:200*radiusRef.current/e.currentTarget.clientWidth};
      }}
      onPointerMove={e=>{
        const d=drag.current;
        if(d && e.currentTarget.hasPointerCapture(e.pointerId)) offset(d.start,(e.clientX-d.x)*d.factor,(e.clientY-d.y)*d.factor);
      }}
      onLostPointerCapture={()=>{drag.current=undefined;}}
      onKeyDown={e=>{
        if(!editing || !piece || !e.key.startsWith('Arrow') || e.currentTarget.closest('fieldset:disabled')) return;
        e.preventDefault();
        offset(current,Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft'),Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp'));
      }}/>
    {error ? <p role="alert">{t('foundry.skin.doctor.failed')}</p> : !model ? <p role="status">{t('foundry.skin.doctor.working')}</p> : <>
      <div className="flex flex-wrap gap-1">
        {(['full','waist','face'] as const).map(key => <Button key={key} size="sm" aria-pressed={crop === key}
          variant={crop === key ? 'primary' : 'secondary'} onClick={() => setCrop(key)}>{t(`foundry.skin.doctor.${key}`)}</Button>)}
      </div>
      <label className="flex items-center gap-2">{t('foundry.skin.doctor.angle')}
        <input type="range" className="min-w-0 flex-1" min="-180" max="180" value={Math.round(yaw)} onChange={e => setYaw(Number(e.target.value))} />
        <output>{Math.round(yaw)}°</output>
      </label>
      {viewRef && <>
        <label className="flex items-center gap-2">{t('foundry.skin.doctor.elevation')}
          <input type="range" className="min-w-0 flex-1" min="-90" max="90" value={Math.round(elevation)}
            onChange={e => setElevation(Number(e.target.value))} />
          <output>{Math.round(elevation)}°</output>
        </label>
        <Button size="sm" variant="secondary" onClick={() => { setYaw(20); setElevation(0); }}>
          {t('foundry.skin.doctor.resetAngle')}
        </Button>
      </>}

      {viewRef && !named && model.animations.length > 0 && <Select inputSize="sm"
        aria-label={t('foundry.skin.doctor.namedPose.clip')} value={embedded?.index ?? -1}
        onChange={e => {
          const index = Number(e.target.value);
          const clip = model.animations[index];
          selectMotion(clip && { index, name: clip.name, duration: clip.duration });
        }}>
        <option value={-1}>{t('foundry.skin.doctor.pose')}</option>
        {model.animations.map((clip, i) => <option key={clip.uuid} value={i}>{clip.name || i + 1}</option>)}
      </Select>}
      {viewRef && end > start && <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => play(!playing)}>
          {t(playing ? 'foundry.skin.doctor.namedPose.pause' : 'foundry.skin.doctor.namedPose.play')}
        </Button>
        <input type="range" ref={scrubber} className="min-w-0 flex-1" aria-label={t('foundry.skin.doctor.namedPose.time')}
          min={start} max={end} step="any" defaultValue={start} onChange={e => {
            play(false);
            seek.current?.(e.target.valueAsNumber);
          }} />
        <output ref={elapsed} className="tabular-nums" aria-live="off" />
      </div>}
      {!!bones.length && viewRef && <ForgeNamedPose key={file} bones={bones} active={named} change={frames =>
        selectMotion(frames && { frames, keys: [...mapPose(frames[0], bones).values()] })} />}
      {viewRef && <div className="flex flex-wrap items-center gap-2">
        {named && named.length > 1
          ? <Button size="sm" disabled={!!Object.keys(changes).length}
            onClick={() => void perform({ action: 'bakeMotion', file, text: JSON.stringify(named) })}>
            {t('foundry.skin.doctor.namedPose.bake')}
          </Button>
          : <Button size="sm" variant="secondary" disabled={!!Object.keys(changes).length}
            onClick={() => void perform({ action: 'exportModel', file })}>
            {t('foundry.skin.doctor.namedPose.export')}
          </Button>}
        {!named && result?.baked === file && <p role="status">{t('foundry.skin.doctor.namedPose.baked')}</p>}
        {result?.exported === file && <p role="status">{t('foundry.skin.doctor.namedPose.exported')}</p>}
      </div>}
      {!!bones.length && <Toggle checked={showSkeleton} onChange={setShowSkeleton} label={t('foundry.skin.doctor.showSkeleton')} />}
      {showSkeleton && canSimplify && <Toggle checked={allJoints} onChange={setAllJoints} label={t('foundry.skin.doctor.allJoints')} />}
      <details className="space-y-2">
        <summary className="cursor-pointer text-sm text-text-primary">{t('foundry.skin.doctor.modelDetails')}</summary>
        <p className="tabular-nums">{t('foundry.skin.doctor.modelStats', {
          bones: bones.length, meshes, materials: surfaceCount, clips: model.animations.length,
        })}</p>
        {viewRef && layers.length > 1 && <details>
          <summary className="cursor-pointer">{t('foundry.skin.doctor.previewLayers')}</summary>
          <div className="max-h-40 space-y-1 overflow-y-auto break-all">
            {layers.map((mesh, i) => <Toggle key={mesh.uuid} label={mesh.name || '#' + (i + 1)}
              checked={!hidden.includes(mesh.uuid)} onChange={show => setHidden(old =>
                show ? old.filter(id => id !== mesh.uuid) : [...old, mesh.uuid])} />)}
          </div>
        </details>}
        {bones.length ? <details>
          <summary className="cursor-pointer">{t('foundry.skin.doctor.joints')}</summary>
          <ul className="max-h-36 overflow-y-auto break-all" tabIndex={0}>
            {bones.map((bone, i) => <li key={bone.uuid}>
              {bone.parent instanceof THREE.Bone && bone.parent.name && <span>{bone.parent.name} → </span>}
              <span className="text-text-primary">{bone.name || i + 1}</span>
            </li>)}
          </ul>
        </details> : <p>{t('foundry.skin.doctor.noRig')}</p>}
        {!!morphs.length && <details>
          <summary className="cursor-pointer">{t('foundry.skin.doctor.morphs')} ({morphs.length})</summary>
          <p className="max-h-32 overflow-y-auto break-words" tabIndex={0}>{morphs.join(', ')}</p>
        </details>}
      </details>
      {editing ? <>
        {!!piece && <>
          <Select inputSize="sm" aria-label={t('foundry.skin.doctor.prepareGear')} value={piece} onChange={e=>pick(e.target.value as ForgePiece)}>
            {pieces.map(k=><option key={k} value={k}>{t(`foundry.skin.doctor.gear.${k}`)}</option>)}
          </Select>
          <p>{t('foundry.skin.doctor.dragGear')}</p>
          {(['x','y','z','angle','size'] as const).map(k=>{
            const max=k==='size'?300:k==='angle'?180:50;
            return <label key={k} className="flex items-center gap-2">{t(`foundry.skin.doctor.gear.${k}`)}
              <input type="range" className="min-w-0 flex-1" min={k==='size'?25:-max} max={max} value={current[k]} onChange={e=>change({[k]:+e.target.value})}/>
              <output className="w-14 text-right tabular-nums">{current[k]}{k==='size'?'%':k==='angle'?'°':' cm'}</output>
            </label>;
          })}
        </>}
        <label className="block">{t('foundry.skin.doctor.outfitName')}
          <input value={label} maxLength={57} onChange={e=>rename(e.target.value)} className="w-full rounded border border-border bg-surface p-2"/>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!/^[A-Za-z0-9_-][A-Za-z0-9_ -]{0,56}$/.test(label.trim())}
            onClick={()=>void perform({action:'adjust',file,label,edits:pieces.flatMap(p=>changes[p]?[{piece:p,...changes[p]}]:[])})}>
            {t('foundry.skin.doctor.saveOutfit')}
          </Button>
          {!!Object.keys(changes).length && <Button size="sm" variant="secondary" onClick={()=>{update({});editing(false);}}>
            {t('foundry.skin.doctor.resetGear')}
          </Button>}
        </div>
      </> : <>
      {!named && model.animations.length > 0 && <Select inputSize="sm" aria-label={t('foundry.skin.doctor.pose')} value={pose} onChange={e => setPose(Number(e.target.value))}>
        <option value={-1}>{t('foundry.skin.doctor.pose')}</option>
        {model.animations.map((clip,i) => <option key={clip.uuid} value={i}>{clip.name || i+1}</option>)}
      </Select>}
      <label className="block">{t('foundry.skin.doctor.finish')}
        <Select inputSize="sm" value={finish} onChange={e=>setFinish(e.target.value)}>
          {(['natural','wet','satin','metal'] as const).map(f=><option key={f} value={f}>{t(`foundry.skin.doctor.${f}`)}</option>)}
        </Select>
      </label>
      <details className="space-y-2">
        <summary className="cursor-pointer text-sm text-text-primary">{t('foundry.skin.doctor.charm')}</summary>
        <p>{t('foundry.skin.doctor.previewStyle')}</p>
        <Select inputSize="sm" aria-label={t('foundry.skin.doctor.surfaceScope')} value={surface} onChange={e=>scope(e.target.value)}>
          <option value="">{t('foundry.skin.doctor.allSurfaces')}</option>
          {materials.map((m,i)=>m.name && <option key={i} value={m.name}>{m.name}</option>)}
        </Select>
        <label className="block">{t('foundry.skin.doctor.socket')}
          <Select inputSize="sm" value={socket} onChange={e=>attach(e.target.value)}>
            <option value="">{t('foundry.skin.doctor.noSocket')}</option>
            {bones.map(b=><option key={b.uuid} value={b.name}>{b.name}</option>)}
          </Select>
        </label>
        {socket && <>
          <output className="block" ref={clearance}/>
          <Select aria-label={t('foundry.skin.doctor.charm')} value={shape} onChange={e=>choose(e.target.value)}>
            {(['gem','orb','halo'] as const).map(k=><option key={k} value={k}>{t(`foundry.skin.doctor.${k}`)}</option>)}
          </Select>
          <label className="flex gap-2">{t('foundry.skin.doctor.sizeCharm')}<input type="range" min="1" max="35" value={scale} onChange={e=>resize(+e.target.value)}/></label>
          <label className="flex gap-2">{t('foundry.skin.doctor.sideCharm')}<input type="range" min="-50" max="50" value={side} onChange={e=>shift(+e.target.value)}/></label>
          <label className="flex gap-2">{t('foundry.skin.doctor.depthCharm')}<input type="range" min="-50" max="50" value={depth} onChange={e=>move(+e.target.value)}/></label>
          <label className="flex gap-2">{t('foundry.skin.doctor.heightCharm')}<input type="range" min="-50" max="50" value={height} onChange={e=>lift(+e.target.value)}/></label>
        </>}
        <div className="flex items-center gap-2">
          <input type="color" value={color} aria-label={t('foundry.skin.doctor.tint')} onChange={e=>setColor(e.target.value)}/>
          <label className="flex items-center gap-2"><input type="checkbox" checked={reactive} onChange={e=>react(e.target.checked)}/>{t('foundry.skin.doctor.reaction')}</label>
        </div>
      </details>
      <details className="space-y-2" onToggle={e => { if (!e.currentTarget.open) play(false); }}>
        <summary className="cursor-pointer text-sm text-text-primary">{t('foundry.skin.doctor.studio')}</summary>
        <p>{t(creature ? 'foundry.skin.doctor.petMotion' : 'foundry.skin.doctor.motionHint')}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!!named} aria-pressed={playing} onClick={() => play(!playing)}>{t(playing ? 'foundry.skin.doctor.stopMotion' : 'foundry.skin.doctor.startMotion')}</Button>
          <Button size="sm" variant="secondary" onClick={() => { tune(defaultMotion); setResponse(0); setFollow(0); setContact(false); }}>{t('foundry.skin.doctor.resetMotion')}</Button>
        </div>
        <label className="flex items-center gap-2">{t('foundry.skin.doctor.bodyResponse')}
          <input type="range" className="min-w-0 flex-1" value={response} onChange={e=>setResponse(Number(e.target.value))}/>
          {response}
        </label>
        <label className="flex items-center gap-2">{t('foundry.skin.doctor.springBody')}
          <input type="range" className="min-w-0 flex-1" value={follow} onChange={e=>setFollow(+e.target.value)}/>{follow}
        </label>
        {!creature && <label className="flex items-center gap-2"><input type="checkbox" checked={contact} onChange={e=>setContact(e.target.checked)}/>{t('foundry.skin.doctor.contact')}</label>}
        {playing && <output ref={stats} aria-live="off" className="block tabular-nums" />}
        {(['hair','accessory','skirt','stiffness','damping','wind'] as const).filter(k=>!creature || (k!=='hair' && k!=='skirt' && (hero!=='Pocket' || (k!=='accessory' && k!=='wind')))).map(key =>
          <label key={key} className="flex items-center gap-2">
            <span className="w-20">{t(`foundry.skin.doctor.motion.${key}`)}</span>
            <input type="range" min="0" max="100" className="min-w-0 flex-1" value={motion[key]}
              onChange={e => tune({ ...motion, [key]: Number(e.target.value) })} />
            <span className="w-8 text-right tabular-nums">{motion[key]}</span>
          </label>)}
        {!creature && <label className="flex items-center gap-2"><input type="checkbox" checked={motion.collision}
          onChange={e => tune({ ...motion, collision: e.target.checked })} />{t('foundry.skin.doctor.collide')}</label>}
      </details>
      <div className="flex flex-wrap items-center gap-2">
        <input type="color" aria-label={t('foundry.skin.doctor.backdrop')} value={back} onChange={e => setBack(e.target.value)} />
        <Button variant="secondary" size="sm" onClick={() => void window.electronAPI.forge({ action: 'portrait',
          png: portrait.current!().split(',')[1] }).catch(() => setError(true))}>{t('foundry.skin.doctor.png')}</Button>
      </div>
      {result?.id && result.sha256 && result.report?.review?.image && <>
        <p>{t('foundry.skin.doctor.characterPackHint')}</p>
        <Button size="sm" variant="secondary" onClick={() => void perform({ action: 'pack', id: result.id!,
          sha256: result.sha256!, png: portrait.current!().split(',')[1], motion })}>
          {t('foundry.skin.doctor.savePack')}
        </Button>
      </>}
      </>}
      {match && <>
        {!!materials.length && <details className="space-y-2">
          <summary className="cursor-pointer text-sm text-text-primary">{t('foundry.skin.doctor.recolor')}</summary>
          {editing && <label className="block space-y-1">{t('foundry.skin.doctor.outfitName')}
            <Input inputSize="sm" maxLength={57} value={lookName} onChange={event => nameLook(event.target.value)} />
          </label>}
          <Select inputSize="sm" aria-label={t('foundry.skin.doctor.material')} value={material} onChange={e => setMaterial(Number(e.target.value))}>
            {materials.map((m,i) => <option key={i} value={i}>{m.name || i + 1}</option>)}
          </Select>
          <div className="flex items-center gap-2">
            <input type="color" aria-label={t('foundry.skin.doctor.tint')} value={color} onChange={e => setColor(e.target.value)} />
            <Button size="sm" variant="secondary"
              disabled={!!Object.keys(changes).length || (!!lookName.trim() && !/^[A-Za-z0-9_-][A-Za-z0-9_ -]{0,56}$/.test(lookName.trim()))}
              onClick={() => void perform({ action: 'tint', file, material, color, label: lookName.trim() || undefined })}>
              {t('foundry.skin.doctor.tintCopy')}
            </Button>
          </div>
        </details>}
        <details className="space-y-2">
          <summary className="cursor-pointer text-sm text-text-primary">{t('foundry.skin.doctor.compatibility')}</summary>
          <p>{t('foundry.skin.doctor.scoreHint',{ hero })}</p>
          <Select inputSize="sm" aria-label={t('foundry.skin.doctor.extraHero')} value={extra} onChange={e => setExtra(e.target.value)}>
            {roster.map(n => <option key={n}>{n}</option>)}
          </Select>
          <Button size="sm" variant="secondary" onClick={() => void perform({ action: 'rank', file,
            heroes: [...new Set([hero,extra,'Holliday','Vindicta','Lady Geist','Wraith','Abrams','Ivy','Pocket','Mirage','Paradox','McGinnis'])] })}>
            {t('foundry.skin.doctor.rank')}
          </Button>
          {result?.scores?.map(row => <div key={row.hero} className="flex flex-wrap justify-between gap-1 border-b border-border pb-1 tabular-nums">
            <strong className={row.hero === hero ? 'text-accent' : 'text-text-primary'}>{row.hero}</strong>
            <span>{row.score < 100 && t(`foundry.skin.doctor.proportion.${row.weakest}`)} {row.measured}/7</span>
            <strong>{row.score}/100</strong>
            {onFitHero && <Button size="sm" variant="secondary" onClick={() => onFitHero(row.hero)}>
              {t('foundry.skin.doctor.fitHero', { hero: row.hero })}
            </Button>}
          </div>)}
          {!!result?.skipped?.length && <p>{t('foundry.skin.doctor.skippedRigs',{ heroes: result.skipped.join(', ') })}</p>}
        </details>
      </>}
    </>}
  </div>;
}
