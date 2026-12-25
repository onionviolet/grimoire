import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { compareProfileHud, getProfiles, type Profile } from '../../lib/api';
import type { HudComparison } from '../../types/electron';
import type { Mod } from '../../types/mod';
import { Select } from '../common/forms';
import { Button } from '../common/ui';

export function ProfileHudComparison({ mods, busy, onIsolate }: {
  mods: Mod[]; busy: boolean; onIsolate?: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>();
  const [id, setId] = useState('');
  const [result, setResult] = useState<{ mods: Mod[]; report?: HudComparison }>();
  const report = result?.mods === mods ? result.report : undefined;
  const failed = result?.mods === mods && !result.report;

  function choose(value: string) {
    setResult(undefined);
    setId(value);
  }

  useEffect(() => {
    let stale = false;
    if (!open) return;
    const request = id
      ? compareProfileHud(id).then(value => { if (!stale) setResult({ mods, report: value }); })
      : getProfiles().then(value => { if (!stale) setProfiles(value); });
    request.catch(() => { if (!stale) setResult({ mods }); });
    return () => { stale = true; };
  }, [open, id, mods]);

  return <details className="rounded-lg border border-hl/10 p-3 text-sm"
    onToggle={event => { setOpen(event.currentTarget.open); if (!event.currentTarget.open) { choose(''); setProfiles(undefined); } }}>
    <summary className="cursor-pointer font-medium">{t('installed.issues.hudTitle')}</summary>
    {open && <div className="mt-3 space-y-2">
      <p>{t('installed.issues.hudHint')}</p>
      {profiles && (profiles.length ? <Select aria-label={t('installed.issues.hudChoose')} value={id}
        disabled={busy} onChange={event => choose(event.currentTarget.value)}>
        <option value="">{t('installed.issues.hudChoose')}</option>
        {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
      </Select> : <p>{t('installed.issues.hudEmpty')}</p>)}
      <div aria-live="polite" className="space-y-2">
        {failed ? t('installed.issues.hudFailed') : (!profiles || (id && !report)) && t('installed.issues.hudLoading')}
        {report && <>
          {!!report.unresolved && <p>{t('installed.issues.hudPartial', { count: report.unresolved })}</p>}
          <p>{t('installed.issues.hudCount', { shown: report.changes.length, total: report.total })}</p>
          <ul className="max-h-52 overflow-auto">
            {report.changes.map(row => <li className="py-1 [overflow-wrap:anywhere]" key={row.path}>
              <code className="text-text-secondary">{row.path}</code>
              <div>{t('installed.issues.hudPair', { saved: row.saved ?? t('installed.issues.hudBase'),
                current: row.current ?? t('installed.issues.hudBase') })}</div>
              {row.changedFile && <strong>{t('installed.issues.hudChanged')}</strong>}
            </li>)}
          </ul>
          {onIsolate && <Button className="min-h-10" disabled={busy} variant="secondary" onClick={onIsolate}>{t('recovery.tools.isolationTitle')}</Button>}
        </>}
      </div>
    </div>}
  </details>;
}
