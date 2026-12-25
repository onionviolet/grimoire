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
  const [report, setReport] = useState<HudComparison>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stale = false;
    setReport(undefined);
    setFailed(false);
    if (!open) return;
    const request = id
      ? compareProfileHud(id).then(value => { if (!stale) setReport(value); })
      : getProfiles().then(value => { if (!stale) setProfiles(value); });
    request.catch(() => { if (!stale) setFailed(true); });
    return () => { stale = true; };
  }, [open, id, mods]);

  return <details className="rounded-lg border border-white/10 p-3 text-sm"
    onToggle={event => { setOpen(event.currentTarget.open); if (!event.currentTarget.open) setId(''); }}>
    <summary className="cursor-pointer font-medium">{t('installed.issues.hudTitle')}</summary>
    {open && <div className="mt-3 space-y-2">
      <p>{t('installed.issues.hudHint')}</p>
      {profiles && (profiles.length ? <Select aria-label={t('installed.issues.hudChoose')} value={id}
        disabled={busy} onChange={event => setId(event.currentTarget.value)}>
        <option value="">{t('installed.issues.hudChoose')}</option>
        {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
      </Select> : <p>{t('installed.issues.hudEmpty')}</p>)}
      <div aria-live="polite">
        {failed ? t('installed.issues.hudFailed') : (!profiles || (id && !report)) && t('installed.issues.hudLoading')}
        {report && <>
          {!!report.unresolved && <p>{t('installed.issues.hudPartial', { count: report.unresolved })}</p>}
          <p>{t('installed.issues.hudCount', { shown: report.changes.length, total: report.total })}</p>
          <ul className="max-h-52 overflow-auto">
            {report.changes.map(row => <li className="break-all py-1" key={row.path}>
              <code>{row.path}</code>
              <div>{t('installed.issues.hudPair', { saved: row.saved ?? t('installed.issues.hudBase'),
                current: row.current ?? t('installed.issues.hudBase') })}</div>
              {row.changedFile && <strong>{t('installed.issues.hudChanged')}</strong>}
            </li>)}
          </ul>
          {onIsolate && <Button disabled={busy} variant="secondary" onClick={onIsolate}>{t('recovery.tools.isolationTitle')}</Button>}
        </>}
      </div>
    </div>}
  </details>;
}
