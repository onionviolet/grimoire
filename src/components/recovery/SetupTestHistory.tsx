import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { compareSetups } from '../../lib/setupComparison';
import { getSetupTestHistory, recordSetupTest } from '../../lib/api';
import type { SetupTestHistory as History } from '../../types/setupTestHistory';
import { Button } from '../common/ui';
import { Textarea } from '../common/forms';
import { SectionHeader } from '../common/PageComponents';

export default function SetupTestHistory() {
  const { t } = useTranslation();
  const [history, setHistory] = useState<History | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const refresh = async () => {
    setBusy(true); setFailed(false);
    try { setHistory(await getSetupTestHistory()); }
    catch { setHistory(null); setFailed(true); }
    finally { setBusy(false); }
  };
  const record = async (result: import('../../types/setupTestHistory').SetupResult) => {
    if (!history) return;
    setBusy(true); setFailed(false);
    try {
      await recordSetupTest(history.current.reviewToken, result, note);
      setNote(''); setHistory(await getSetupTestHistory());
    } catch { setHistory(null); setFailed(true); }
    finally { setBusy(false); }
  };
  const lastGood = history?.records.find(record => record.result === 'works');
  const diff = lastGood && history && !lastGood.current ? compareSetups(lastGood, history.current) : null;
  return <section className="space-y-3 rounded-sm border border-border bg-bg-secondary p-4">
    <SectionHeader>{t('setupTests.title')}</SectionHeader>
    <p className="text-sm text-text-secondary">{t('setupTests.description')}</p>
    <Button variant="secondary" disabled={busy} isLoading={busy} onClick={refresh}>{t('setupTests.review')}</Button>
    {failed && <p role="alert" className="text-sm text-state-danger">{t('setupTests.failed')}</p>}
    {history && <>
      <p className="text-xs text-text-secondary">{t('setupTests.identity', { build: history.current.baseFingerprint.slice(0, 12), count: history.current.modCount, managed: history.current.managedFileCount ?? 0 })}</p>
      {lastGood && <div className="space-y-1 text-sm">
        <p className="font-medium">{t('player.lastGood', { date: new Date(lastGood.testedAt).toLocaleString() })}</p>
        {!diff ? <p>{t('player.same')}</p> : <>
          {diff.build && <p>{t('player.changedBuild')}</p>}
          {diff.config && <p>{t('player.changedConfig')}</p>}
          {diff.locker && <p>{t('player.changedLocker')}</p>}
          {diff.legacy && <p>{t('player.legacy')}</p>}
          {([['added', t('player.added')], ['removed', t('player.removed')], ['moved', t('player.moved')], ['changed', t('player.changed')]] as const)
            .map(([key, label]) => diff[key].length > 0 && <details key={key} open={diff[key].length < 5}>
              <summary className="cursor-pointer">{label} ({diff[key].length})</summary>
              <p className="break-words text-text-secondary">{diff[key].join(', ')}</p>
            </details>)}
        </>}
      </div>}
      <label htmlFor="setup-test-note" className="block text-sm text-text-secondary">{t('setupTests.note')}</label>
      <Textarea id="setup-test-note" rows={2} maxLength={300} value={note} disabled={busy} onChange={event => setNote(event.target.value)} />
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" disabled={busy} onClick={() => void record('works')}>{t('setupTests.works')}</Button>
        {(['startup', 'gameplay', 'shutdown'] as const).map(result =>
          <Button key={result} variant="secondary" disabled={busy} onClick={() => void record(result)}>{t(`setupTests.result.${result}`)}</Button>)}
        <Button variant="secondary" disabled={busy} onClick={() => void record('crashes')}>{t('setupTests.crashes')}</Button>
      </div>
      {!history.records.length && <p className="text-sm text-text-secondary">{t('setupTests.empty')}</p>}
      <ul className="divide-y divide-border" aria-live="polite">
        {history.records.map(record => <li key={record.id} className="space-y-1 py-3 text-sm">
          <p>{t(`setupTests.result.${record.result}`)} · {new Date(record.testedAt).toLocaleString()}</p>
          <p className="text-xs text-text-secondary">{t(record.current ? 'setupTests.current' : record.sameBuild ? 'setupTests.setupChanged' : 'setupTests.buildChanged')}</p>
          {record.note && <p className="break-words text-text-secondary">{record.note}</p>}
        </li>)}
      </ul>
    </>}
  </section>;
}
