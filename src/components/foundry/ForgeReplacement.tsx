import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { shouldBlurNsfw } from '../../lib/appSettings';
import { forgeFileLabel, forgeSelectionMismatch, forgeSelectionName } from '../../lib/forgeIdentity';
import { useAppStore } from '../../stores/appStore';
import type { ForgeResult } from '../../types/skinDoctor';
import ModThumbnail from '../ModThumbnail';
import type { ForgeSkin } from './ForgeTools';

type Picture = ComponentProps<typeof ModThumbnail>;

function SensitivePicture(props: Picture) {
  const hideNsfw = useAppStore(state => shouldBlurNsfw(state.settings));
  return <ModThumbnail {...props} hideNsfw={hideNsfw} />;
}

function Preview(props: Picture) {
  return props.nsfw ? <SensitivePicture {...props} /> : <ModThumbnail {...props} />;
}

type Card = {
  hero: string; label: string; name: string; thumbnailUrl?: string; nsfw?: boolean; skin?: ForgeSkin;
};

export function ForgeReplacementCard({ hero, label, name, thumbnailUrl, nsfw, skin }: Card) {
  // In generated names, keep the outfit prominent and place technical
  // metadata on its own line. Preserve arbitrary names exactly as supplied.
  const segments = name.split(' · ');
  const title = segments.length >= 4 && segments[0] === hero ? segments.slice(0, -2).join(' · ') : name;
  const portrait = <ModThumbnail heroPortrait={hero} alt="" imageFit="contain"
    enableImageContextMenu={false} className="h-full w-full" />;
  return <div className="flex min-w-0 items-center gap-3">
    <div className="h-20 w-20 shrink-0 overflow-hidden rounded-md bg-bg-sunken">
      <Preview src={thumbnailUrl || skin?.thumbnailUrl} alt="" nsfw={nsfw || skin?.nsfw}
        mergedSources={skin?.merged?.sources} forgeInstalled={!!skin?.forgeInstall} fallback={portrait}
        enableImageContextMenu={false} width={80} height={80} imageFit="contain" className="h-full w-full" />
    </div>
    <div className="min-w-0 break-words">
      <p>{label}</p>
      <p className="text-sm font-medium text-text-primary">{title}</p>
      {title !== name && <p className="text-xs"><span className="sr-only"> · </span>{segments.slice(-2).join(' · ')}</p>}
    </div>
  </div>;
}

type Props = {
  mode: string; hero: string; skins: ForgeSkin[]; body: string; weapon: string;
  file: string; family?: string; result?: ForgeResult;
};

export default function ForgeReplacement(props: Props) {
  const { mode, hero, skins, body, weapon, file, family, result } = props;
  const { t } = useTranslation();
  const match = mode === 'match', mix = mode === 'mix';
  const skin = match ? undefined : skins.find(item => item.id === body);
  const gun = mix ? skins.find(item => item.id === weapon) : undefined;
  const model = mix ? undefined : file;
  const expected = forgeSelectionName(props);
  const before = result?.status;
  const proposed = result?.report?.replacement;
  if (!expected && !proposed) return null;
  const installed = !!result?.installedHash;
  const expectedPart = match ? 'body' : 'both';
  const mismatch = forgeSelectionMismatch(props);
  const part = proposed?.part ?? expectedPart;
  const enabled = skins.filter(item => item.enabled && !item.activationDormant && item.mountOrder !== -1 &&
    (item.lockerHero === hero || (!match && !item.lockerHero)));
  const sensitive = !!(skin?.nsfw || gun?.nsfw || proposed?.nsfw);
  // A ready native-materials build has already verified its winning skin.
  // Before that check, enabled mods are only candidates.
  const native = before?.state === 'ready' && !match && !mix ? skin : undefined;
  const current = before?.replacement;
  return <section className="min-w-0 space-y-2 border-t border-border pt-3"
    aria-label={t('foundry.skin.doctor.reviewHero', { hero })}>
    {!installed && <>
      {before?.state === 'ready' || before?.state === 'installed' || current ?
        <ForgeReplacementCard hero={hero} label={t('foundry.skin.doctor.replacement.current')}
          name={current?.name ?? native?.name ?? (before?.state === 'installed'
            ? t('foundry.skin.doctor.replacement.existing', { hero })
            : t('foundry.skin.doctor.replacement.stock', { hero }))}
          thumbnailUrl={current?.thumbnailUrl} nsfw={current?.nsfw} skin={current ? undefined : native} />
        : <>
          {!!enabled.length && <p className="break-words">
            {t('foundry.skin.doctor.replacement.enabled')} · {enabled.map(item => item.name).join(', ')}
          </p>}
          {!before && <p>{t('foundry.skin.doctor.replacement.unverified')}</p>}
        </>}
      {before?.state === 'conflict' && <p role="alert" className="text-state-warning">{t('foundry.skin.doctor.modelConflict')}</p>}
    </>}
    <ForgeReplacementCard hero={hero} label={t(installed
      ? 'foundry.skin.doctor.replacement.installed' : 'foundry.skin.doctor.replacement.proposed')}
      name={proposed?.name ?? expected!} thumbnailUrl={proposed?.thumbnailUrl} nsfw={sensitive}
      skin={!mix && !mismatch ? skin : undefined} />
    {mismatch && <p role="alert" className="text-state-warning">{t('foundry.skin.doctor.replacement.mismatch')}</p>}
    {!mismatch && !installed && <>
      {mix && skin && <ForgeReplacementCard hero={hero} label={t('foundry.skin.doctor.body')} name={skin.name} skin={skin} />}
      {gun && <ForgeReplacementCard hero={hero} label={t('foundry.skin.doctor.gun')} name={gun.name} skin={gun} />}
      {!!model && <p className="break-words">{t('foundry.skin.doctor.replacement.outfit')} · {forgeFileLabel(model, family)}</p>}
    </>}
    <p>{t(part === 'body' ? 'foundry.skin.doctor.replacement.bodyOnly' : part === 'gun'
      ? 'foundry.skin.doctor.replacement.gunOnly' : 'foundry.skin.doctor.replacement.both')}</p>
    {result?.comparisonPng && <Preview src={'data:image/png;base64,' + result.comparisonPng}
      alt={t('foundry.skin.doctor.replacement.comparison', { hero })} nsfw={sensitive}
      imageFit="contain" enableImageContextMenu={false} className="aspect-video w-full rounded-sm bg-bg-sunken" />}
  </section>;
}
