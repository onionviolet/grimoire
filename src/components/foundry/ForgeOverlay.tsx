import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../common/ui';
import { frame, outline } from './forgeOutline';

const size = 640;
const defaults = { opacity: 50, zoom: 100, x: 0, y: 0 };
async function layer(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  const ratio = size / Math.max(image.width, image.height);
  canvas.width = Math.max(1, Math.round(image.width * ratio));
  canvas.height = Math.max(1, Math.round(image.height * ratio));
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const box = outline(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
  return { canvas, box };
}
type Layer = Awaited<ReturnType<typeof layer>>;

function paint(ctx: CanvasRenderingContext2D, layer: Layer, aligned: boolean, settings = defaults) {
  const { canvas, box } = layer;
  const bounds = aligned && box ? box : { x: 0, y: 0, width: canvas.width, height: canvas.height };
  const { x, y, scale } = frame(bounds, size, settings.zoom, settings.x, settings.y);
  ctx.drawImage(canvas, x, y, canvas.width * scale, canvas.height * scale);
}

export function ForgeOverlay({ reference, preview }: { reference: string; preview: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [layers, setLayers] = useState<[Layer, Layer]>();
  const [error, setError] = useState(false);
  const [diff, setDiff] = useState(false);
  const [controls, setControls] = useState(defaults);
  const canvas = useRef<HTMLCanvasElement>(null);
  const aligned = !!(layers?.[0].box && layers[1].box);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void Promise.all([layer(preview), layer(reference)]).then(pair => {
      if (active) setLayers(pair);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [open, preview, reference]);

  useEffect(() => {
    if (!layers || !open) return;
    const tick = requestAnimationFrame(() => {
      const ctx = canvas.current?.getContext('2d');
      if (!ctx) return;
      const [model, photo] = layers;
      ctx.clearRect(0, 0, size, size);
      ctx.save();
      paint(ctx, model, aligned);
      if (diff && aligned) {
        const style = getComputedStyle(ctx.canvas);
        ctx.globalCompositeOperation = 'source-in';
        ctx.fillStyle = style.getPropertyValue('--color-state-info');
        ctx.fillRect(0, 0, size, size);
        const mask = document.createElement('canvas');
        mask.width = mask.height = size;
        const other = mask.getContext('2d')!;
        paint(other, photo, aligned, controls);
        other.globalCompositeOperation = 'source-in';
        other.fillStyle = style.getPropertyValue('--color-state-update');
        other.fillRect(0, 0, size, size);
        ctx.globalCompositeOperation = 'xor';
        ctx.drawImage(mask, 0, 0);
        ctx.globalCompositeOperation = 'destination-over';
        ctx.globalAlpha = 0.32;
        paint(ctx, model, aligned);
      } else {
        ctx.globalAlpha = controls.opacity / 100;
        paint(ctx, photo, aligned, controls);
      }
      ctx.restore();
    });
    return () => cancelAnimationFrame(tick);
  }, [open, layers, aligned, controls, diff]);

  function slider(key: keyof typeof defaults, label: string, min: number, max: number) {
    return <label className="grid gap-1 text-sm">
      <span className="flex justify-between gap-2">{label}<span className="tabular-nums">{controls[key]}%</span></span>
      <input type="range" className="w-full accent-accent" min={min} max={max} value={controls[key]}
        onChange={e => setControls({ ...controls, [key]: e.currentTarget.valueAsNumber })} />
    </label>;
  }
  return <section className="mt-3 space-y-3">
    <Button size="sm" variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
      {t('foundry.skin.doctor.sources.overlay')}
    </Button>
    {open && (error ? <p role="alert">{t('foundry.skin.doctor.sources.previewFailed')}</p> :
      <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <canvas width={size} height={size} ref={canvas} aria-label={t('foundry.skin.doctor.sources.overlay')}
          className="mx-auto aspect-square w-full max-w-[60vh] rounded-sm bg-bg-sunken" />
        <div className="space-y-3">
          <p className="text-sm text-text-secondary">{!layers ? t('foundry.skin.doctor.working') :
            aligned ? t('foundry.skin.doctor.sources.aligned') : t('foundry.skin.doctor.sources.manual')}</p>
          {aligned && <Button size="sm" variant={diff ? 'primary' : 'secondary'} aria-pressed={diff}
            onClick={() => setDiff(!diff)}>{t('foundry.skin.doctor.sources.difference')}</Button>}
          {diff && aligned ? <p className="text-sm">{t('foundry.skin.doctor.sources.differenceHint')}</p> :
            slider('opacity', t('foundry.skin.doctor.sources.opacity'), 0, 100)}
          {slider('zoom', t('foundry.skin.doctor.sources.zoom'), 25, 400)}
          {slider('x', t('foundry.skin.doctor.sources.horizontal'), -150, 150)}
          {slider('y', t('foundry.skin.doctor.sources.vertical'), -150, 150)}
          <Button size="sm" variant="ghost" onClick={() => setControls(defaults)}>{t('foundry.skin.doctor.sources.reset')}</Button>
        </div>
      </div>)}
  </section>;
}
