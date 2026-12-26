import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { disposePreviewModel } from '../locker/useOwnedGltf';
import { neutral, pieceMatrix, type Adjustment } from '../../lib/forgeAccessory';
import { forgePieces, type ForgePiece } from '../../types/skinDoctor';
import { Input, Select } from '../common/forms';
import { accessoryContacts, defaultMotion, secondaryMotion } from '../../lib/forgePhysics';
import { Button } from '../common/ui';

import type { ForgeRequest, ForgeResult } from '../../types/skinDoctor';
import { allHeroIdentities } from '../../lib/heroIdentity';

const roster = allHeroIdentities().filter(h => h.status !== 'unreleased').map(h => h.displayName);
export default function ForgePreview({ file, hero, match, result, perform, editing, supplied, creature = false }: {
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
    const angle=yaw*Math.PI/180;
    const cm=(n:number)=>Math.round(Math.min(50,Math.max(-50,n)));
    change({x:cm(start.x+dx*Math.cos(angle)),z:cm(start.z-dx*Math.sin(angle)),y:cm(start.y-dy)});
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
  const bones=model?.scene.getObjectsByProperty('isBone',true)??[];
  const [finish,setFinish] = useState('natural');
  const [contact,setContact] = useState(false);
  const clearance=useRef<HTMLOutputElement>(null);
  const stats = useRef<HTMLOutputElement>(null);
  const renderer = useRef<THREE.WebGLRenderer | null>(null);
  useEffect(() => {
    let active = true;
    let loaded: GLTF | undefined;
    void (async () => {
      const { bytes } = supplied ? { bytes:supplied } : await window.electronAPI.forge({ action: 'preview', file });
      if (!active || !bytes) return;
      const asset = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
      if (!active) { disposePreviewModel(asset); return; }
      loaded = asset;
      // Match only exports the body. Keep detached props out of the camera bounds too.
      if (match) {
        const props: THREE.Object3D[]=[];
        asset.scene.traverse(o=>{
          if ((o instanceof THREE.Mesh || o instanceof THREE.Group) && (/(^|[._ -])(gun|weapon|sword|bow|prop|baton)([._ -]|$)/i.test(o.name)
              || (o.userData.forge_port && o.name.endsWith('_kept')))) props.push(o);
        });
        for (const prop of props) prop.removeFromParent();
        if (props.length) asset.scenes.push(new THREE.Group().add(...props));
      }
      const view = new THREE.WebGLRenderer({ canvas: canvas.current!, antialias: true, preserveDrawingBuffer: true });
      view.setSize(768, 768, false);
      renderer.current = view;
      setMaterial(Math.max(0, asset.parser.json.materials?.findIndex((item: { name?: string }) =>
        /cloth|jacket|shirt|dress/i.test(item.name ?? '')) ?? 0));
      setModel(asset);
    })().catch(() => { if (active) setError(true); });
    return () => {
      active = false;
      if (loaded) disposePreviewModel(loaded);
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [file,supplied,match]);
  useEffect(() => {
    if (!model || !renderer.current) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(back);
    const light = new THREE.DirectionalLight(0xfff3df, 2);
    light.position.set(2, 4, 3);
    scene.add(model.scene, new THREE.HemisphereLight(0xffffff, 0xc2c9dd, 1.9), light);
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
    let radius = Math.max(size.x, size.y, size.z, 0.001) * (socket ? 0.76 : 0.55);
    if (crop === 'face') {
      const head = model.scene.getObjectsByProperty('isBone', true).find(b => /head$|頭$/i.test(b.name));
      center.y += size.y * 0.32;
      if (head) head.getWorldPosition(center);
      radius = size.y * 0.19;
    } else if (crop === 'waist') radius = size.y * 0.23;
    radiusRef.current=radius;
    const restore: (()=>void)[]=[];
    for (const name of forgePieces) {
      const edit=changes[name];
      const mesh=model.scene.getObjectByName(name);
      if (!edit || !(mesh instanceof THREE.SkinnedMesh)) continue;
      const original=mesh.geometry;
      const copy=original.clone();
      copy.computeBoundingBox();
      copy.applyMatrix4(pieceMatrix(copy.boundingBox!.getCenter(new THREE.Vector3()),edit));
      mesh.geometry=copy;
      mesh.computeBoundingSphere();
      restore.push(()=>{mesh.geometry=original;mesh.computeBoundingSphere();copy.dispose();});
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
    const angle = yaw * Math.PI / 180;
    camera.position.copy(center).addScaledVector(new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle)), radius * 15);
    camera.lookAt(center);
    renderer.current.render(scene, camera);
    const dots = new THREE.InstancedMesh(new THREE.SphereGeometry(radius*.014,8,6),
      new THREE.MeshBasicMaterial({color:0xff7044,depthTest:false}),128);
    dots.renderOrder = 10;
    dots.count = 0;
    dots.frustumCulled = false;
    if (contact) scene.add(dots);
    const dynamics = playing ? secondaryMotion(model.scene, motion,response,contact ? point=>{
      if (dots.count<128) dots.setMatrixAt(dots.count++,new THREE.Matrix4().setPosition(point));
    } : undefined,follow) : null;
    let frame = 0, last = performance.now(), buffer = 0;
    function draw(now: number) {
      if (!dynamics || !model || !renderer.current) return;
      if (!canvas.current?.getClientRects().length || document.hidden) {
        last = now;
        frame = requestAnimationFrame(draw);
        return;
      }
      buffer += Math.min(0.08, (now - last) / 1000);
      last = now;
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
      renderer.current.render(scene, camera);
      frame = requestAnimationFrame(draw);
    }
    if (playing) frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      dynamics?.reset();
      restore.forEach(fn=>fn());
      dots.dispose();
      dots.geometry.dispose();
      dots.material.dispose();
      charm?.geometry.dispose();
      charm?.material.dispose();
      originals.forEach(([rough,metal,r,g,b],mat)=>{ mat.roughness=rough; mat.metalness=metal; mat.emissive.setRGB(r,g,b); });
      mixer.stopAllAction();
      mixer.uncacheRoot(model.scene);
      scene.remove(model.scene);
    };
  }, [model, changes, yaw, crop, pose, back, playing, motion, response, follow, finish, contact, creature, surface, socket, shape, color, height, side, depth, scale, reactive, t]);
  return <div className="space-y-2">
    <canvas ref={canvas} aria-label={file} tabIndex={editing && piece ? 0 : undefined}
      className={`mx-auto aspect-square w-full max-w-sm rounded-md bg-surface ${editing && piece?'touch-none cursor-move':''}`}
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
        if(!editing || !piece || !e.key.startsWith('Arrow')) return;
        e.preventDefault();
        offset(current,Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft'),Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp'));
      }}/>
    {error ? <p role="alert">{t('foundry.skin.doctor.failed')}</p> : !model ? <p role="status">{t('foundry.skin.doctor.working')}</p> : <>
      <div className="flex flex-wrap gap-1">
        {(['full','waist','face'] as const).map(key => <Button key={key} size="sm" aria-pressed={crop === key}
          variant={crop === key ? 'primary' : 'secondary'} onClick={() => setCrop(key)}>{t(`foundry.skin.doctor.${key}`)}</Button>)}
      </div>
      <label className="flex items-center gap-2">{t('foundry.skin.doctor.angle')}
        <input type="range" className="min-w-0 flex-1" min="-180" max="180" value={yaw} onChange={e => setYaw(Number(e.target.value))} />
        <output>{yaw}°</output>
      </label>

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
      {model.animations.length > 0 && <Select inputSize="sm" aria-label={t('foundry.skin.doctor.pose')} value={pose} onChange={e => setPose(Number(e.target.value))}>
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
          <Button size="sm" aria-pressed={playing} onClick={() => play(!playing)}>{t(playing ? 'foundry.skin.doctor.stopMotion' : 'foundry.skin.doctor.startMotion')}</Button>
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
          png: canvas.current!.toDataURL().split(',')[1] }).catch(() => setError(true))}>{t('foundry.skin.doctor.png')}</Button>
      </div>
      {result?.id && result.sha256 && result.report?.review?.image && <>
        <p>{t('foundry.skin.doctor.characterPackHint')}</p>
        <Button size="sm" variant="secondary" onClick={() => void perform({ action: 'pack', id: result.id!,
          sha256: result.sha256!, png: canvas.current!.toDataURL().split(',')[1], motion })}>
          {t('foundry.skin.doctor.savePack')}
        </Button>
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
          </div>)}
          {!!result?.skipped?.length && <p>{t('foundry.skin.doctor.skippedRigs',{ heroes: result.skipped.join(', ') })}</p>}
        </details>
      </>}
      </>}
    </>}
  </div>;
}
