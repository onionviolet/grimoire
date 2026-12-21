import { FilterItem } from '../../common/FilteredContent';
import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import { ArrowDownCircle, Download, RefreshCw, Sparkles } from 'lucide-react';
import DOMPurify from 'dompurify';
import { Badge, Button, Card, ModalHeader, Toggle } from '../../common/ui';
import { Modal, ModalBody, ModalFooter } from '../../common/Modal';
import Tx from '../../translation/Tx';
import { Select } from '../../common/forms';
import { useAppStore } from '../../../stores/appStore';
import type { UpdateStatus } from '../../../types/electron';

// GitHub Releases is the source of truth for changelogs. When we have local
// release notes (an update is pending) we show them in-app; otherwise we link
// out to the release page so users can read "what's new" even when up to date.
const GITHUB_RELEASES_URL = 'https://github.com/onionviolet/grimoire/releases';
const releaseTagUrl = (version?: string | null) =>
  version ? `${GITHUB_RELEASES_URL}/tag/v${version}` : GITHUB_RELEASES_URL;

// A version number that links to its GitHub release notes. Renders nothing when
// there's no version to point at.
function ReleaseVersionLink({ version, className = '' }: { version?: string | null; className?: string }) {
  const { t } = useTranslation();
  if (!version) return null;
  return (
    <a
      href={releaseTagUrl(version)}
      target="_blank"
      rel="noopener noreferrer"
      title={t('settings.updates.releaseNotesTitle', { version })}
      className={`underline decoration-dotted underline-offset-2 transition-colors hover:text-accent ${className}`}
    >
      v{version}
    </a>
  );
}

export default function UpdatesSection() {
  const { t } = useTranslation();
  const settings = useAppStore(state => state.settings);
  const saveSettings = useAppStore(state => state.saveSettings);
  const [appVersion, setAppVersion] = useState<string>('');
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [showChangelog, setShowChangelog] = useState(false);
  const changelogTitleId = useId();
  const closeChangelog = useCallback(() => setShowChangelog(false), []);
  const [installSource, setInstallSource] = useState<'managed' | 'appimage' | 'standard' | 'fork' | 'manual'>('standard');
  // See UpdateModal: 'managed' defers to the package manager, 'manual' (ad-hoc
  // signed macOS) can check but cannot apply an update in place.
  const canSelfInstall = installSource !== 'managed' && installSource !== 'manual' && window.electronAPI.platform !== 'darwin';

  // Derived, not state: a check in flight sets `checking`, so this falls back
  // to false on its own while one runs.
  const upToDate = updateStatus?.checked === true && !updateStatus.checking && !updateStatus.available && !updateStatus.error;

  useEffect(() => {
    window.electronAPI.updater.getVersion().then(setAppVersion);
    window.electronAPI.updater.getStatus().then(setUpdateStatus);
    window.electronAPI.updater.getInstallSource().then(setInstallSource);
    const unsub = window.electronAPI.updater.onStatus(setUpdateStatus);
    return unsub;
  }, []);

  const handleCheckForUpdates = useCallback(async () => {
    try {
      await window.electronAPI.updater.checkForUpdates();
    } catch (err) {
      console.error('Update check failed:', err);
    }
  }, []);

  const handleDownloadUpdate = useCallback(async () => {
    try {
      await window.electronAPI.updater.downloadUpdate();
    } catch (err) {
      console.error('Update download failed:', err);
    }
  }, []);

  const handleInstallUpdate = useCallback(() => {
    window.electronAPI.updater.installUpdate();
  }, []);

  // "What's New" entry point that works in every state. If an update is pending
  // we have its release notes locally, so open the in-app changelog. Otherwise
  // (up to date, or a package-managed install) send users to this build's
  // GitHub release page so they can always read the notes.
  const handleViewWhatsNew = useCallback(() => {
    if (updateStatus?.updateInfo?.releaseNotes) {
      setShowChangelog(true);
    } else {
      window.open(releaseTagUrl(appVersion), '_blank', 'noopener,noreferrer');
    }
  }, [updateStatus, appVersion]);

  return (
    <>
      <Card id="settings-updates-settings-sections-updates-card" title={<Tx k="settings.sections.updates" fallback="Updates" />} icon={Download}>
        <div className="space-y-4">
          {installSource !== 'managed' && <FilterItem id="settings-update-channel" className="space-y-2">
            <label htmlFor="update-release-channel" className="block text-sm text-text-secondary">{t('settings.updates.channel')}</label>
            <Select id="update-release-channel" value={settings?.updateReleaseChannel ?? 'stable'} className="max-w-80"
              disabled={!settings || !!updateStatus?.checking || !!updateStatus?.downloading || !!updateStatus?.downloaded}
              onChange={event => { if (settings) void saveSettings({ ...settings, updateReleaseChannel: event.target.value as 'stable' | 'preview' }); setUpdateStatus(null); }}>
              <option value="stable">{t('settings.updates.stable')}</option>
              <option value="preview">{t('settings.updates.preview')}</option>
            </Select>
            <p className="text-xs text-text-secondary">{t('settings.updates.channelHelp')}</p>
            <Toggle id="settings-updates-startupCheck-toggle" checked={settings?.checkUpdatesOnStartup ?? false} disabled={!settings} onChange={checked => { if (settings) void saveSettings({ ...settings, checkUpdatesOnStartup: checked }); }}
              label={t('settings.updates.startupCheck')} description={t('settings.updates.startupCheckHelp')} />
          </FilterItem>}
          <FilterItem id="settings-update-version" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">
                  <Tx k="settings.updates.currentVersion" fallback="Current Version" />
                </span>
                <Badge variant="info">v{appVersion || '...'}</Badge>
              </div>
              {updateStatus?.available && !updateStatus.downloaded && (
                <span className="text-xs text-accent">
                  <ReleaseVersionLink version={updateStatus.updateInfo?.version} />{' '}
                  <Tx k="settings.updates.available" fallback="available!" />
                </span>
              )}
              {updateStatus?.downloaded && (
                <span className="text-xs text-state-success inline-flex items-center gap-1">
                  <Sparkles className="w-3 h-3" />
                  <ReleaseVersionLink version={updateStatus.updateInfo?.version} />{' '}
                  <Tx k="settings.updates.readyToInstall" fallback="ready to install" />
                </span>
              )}
              {upToDate && !updateStatus?.available && !updateStatus?.checking && (
                <span className="text-xs text-state-success">
                  <Tx k="settings.updates.upToDate" fallback="✓ You're up to date!" />
                </span>
              )}
              {updateStatus?.error && (
                <span className="text-xs text-state-danger basis-full">{updateStatus.error === 'UPDATE_CHANNEL_CHANGED' ? t('settings.updates.channelChanged') : updateStatus.error}</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {/* Always present so release notes are reachable in any state,
                  including when up to date or on a package-managed install. */}
              <Button
                onClick={handleViewWhatsNew}
                variant="secondary"
                icon={Sparkles}
              >
                <Tx k="settings.updates.whatsNew" fallback="What's New" />
              </Button>
              {installSource === 'managed' ? null : canSelfInstall && updateStatus?.downloaded ? (
                <Button
                  onClick={handleInstallUpdate}
                  icon={ArrowDownCircle}
                >
                  <Tx k="settings.updates.installRestart" fallback="Install & Restart" />
                </Button>
              ) : canSelfInstall && updateStatus?.available && !updateStatus.downloading ? (
                <Button
                  onClick={handleDownloadUpdate}
                  icon={Download}
                >
                  <Tx k="settings.updates.downloadUpdate" fallback="Download Update" />
                </Button>
              ) : (
                <Button
                  onClick={handleCheckForUpdates}
                  disabled={updateStatus?.checking || updateStatus?.downloading}
                  isLoading={updateStatus?.checking}
                  variant="secondary"
                  icon={RefreshCw}
                >
                  {updateStatus?.checking ? (
                    <Tx k="common.status.checking" fallback="Checking..." />
                  ) : (
                    <Tx k="settings.updates.checkForUpdates" fallback="Check for Updates" />
                  )}
                </Button>
              )}
            </div>
          </FilterItem>

          {installSource === 'fork' && (
            <div className="rounded-lg bg-bg-tertiary border border-hl/10 p-3 text-sm text-text-secondary space-y-2">
              <p className="text-text-primary font-medium">
                <Tx k="settings.updates.forkBuild" fallback="This is a custom build." />
              </p>
              <p>
                <Tx
                  k="settings.updates.forkBuildInstructions"
                  fallback="In-app updates are delivered from this fork's GitHub Releases. Check for updates here at any time."
                />
              </p>
            </div>
          )}

          {installSource === 'managed' && (
            <div className="rounded-lg bg-bg-tertiary border border-hl/10 p-3 text-sm text-text-secondary space-y-2">
              <p className="text-text-primary font-medium">
                <Tx k="settings.updates.managed" fallback="Updates are managed by your package manager." />
              </p>
              <p>
                <Trans
                  i18nKey="settings.updates.managedInstructions"
                  components={{
                    arch: <code className="font-mono text-text-primary" />,
                    apt: <code className="font-mono text-text-primary" />,
                    dnf: <code className="font-mono text-text-primary" />,
                  }}
                />
              </p>
              <p>
                <Trans
                  i18nKey="settings.updates.installedDeb"
                  components={{
                    deb: <code className="font-mono text-text-primary" />,
                    rpm: <code className="font-mono text-text-primary" />,
                    url: <code className="font-mono text-text-primary" />,
                  }}
                />
              </p>
              <p>
                <Trans
                  i18nKey="settings.updates.managedNix"
                  components={{
                    ref: <code className="font-mono text-text-primary" />,
                    cmd: <code className="font-mono text-text-primary" />,
                  }}
                />
              </p>
            </div>
          )}

          {(installSource === 'manual' || window.electronAPI.platform === 'darwin') && (
            <div className="rounded-lg bg-bg-tertiary border border-hl/10 p-3 text-sm text-text-secondary space-y-2">
              <p className="text-text-primary font-medium">
                <Tx k="settings.updates.manual" fallback="Updates have to be downloaded manually." />
              </p>
              <p>
                {window.electronAPI.platform === 'darwin' ? (
                  <Tx
                    k="settings.updates.manualUnsignedExplanation"
                    fallback="The macOS build is ad-hoc signed rather than notarized, so macOS will not let Grimoire replace itself in place. Grimoire can still tell you when a new version is out."
                  />
                ) : (
                  <Tx
                    k="settings.updates.manualPortableExplanation"
                    fallback="You are running the portable version, which cannot replace its own file. Download the new portable .exe and use it instead of this one."
                  />
                )}
              </p>
              <a
                href={updateStatus?.available ? releaseTagUrl(updateStatus.updateInfo?.version) : `${GITHUB_RELEASES_URL}/latest`}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-block font-mono text-text-primary underline underline-offset-2 hover:text-accent transition-colors"
              >
                <Tx k="settings.updates.manualDownloadLink" fallback="Download the latest release" />
              </a>
            </div>
          )}

          {updateStatus?.downloading && (
            <div className="animate-fade-in">
              <div className="flex justify-between text-xs text-text-secondary mb-1">
                <span><Tx k="settings.updates.downloading" fallback="Downloading update..." /></span>
                <span>{Math.round(updateStatus.progress)}%</span>
              </div>
              <div className="w-full bg-bg-tertiary rounded-sm h-1.5 overflow-hidden">
                <div
                  className="bg-accent h-full rounded-sm transition-all duration-300 ease-out"
                  style={{ width: `${updateStatus.progress}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </Card>

      {showChangelog && updateStatus?.updateInfo && (
        <Modal onClose={closeChangelog} labelledBy={changelogTitleId} size="lg">
          <ModalHeader
            titleId={changelogTitleId}
            title={
              <>
                <Tx k="settings.updates.whatsNewIn" fallback="What's New in" />{' '}
                <ReleaseVersionLink version={updateStatus.updateInfo.version} />
              </>
            }
            subtitle={updateStatus.updateInfo.releaseDate && (
              <Tx
                k="settings.updates.released"
                values={{ date: new Date(updateStatus.updateInfo.releaseDate).toLocaleDateString() }}
                fallback={`Released ${new Date(updateStatus.updateInfo.releaseDate).toLocaleDateString()}`}
              />
            )}
            onClose={closeChangelog}
          />
          <ModalBody>
            {typeof updateStatus.updateInfo.releaseNotes === 'string' ? (
              <div
                className="prose prose-invert prose-sm max-w-none"
                dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(updateStatus.updateInfo.releaseNotes) }}
              />
            ) : Array.isArray(updateStatus.updateInfo.releaseNotes) ? (
              <div className="space-y-4">
                {updateStatus.updateInfo.releaseNotes.map((note, idx) => (
                  <div key={idx}>
                    <h3 className="font-semibold text-accent">
                      <ReleaseVersionLink version={note.version} />
                    </h3>
                    {note.note && (
                      <div
                        className="prose prose-invert prose-sm max-w-none mt-1"
                        dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(note.note) }}
                      />
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-text-secondary">
                <Tx k="settings.updates.noReleaseNotes" fallback="No release notes available." />
              </p>
            )}
          </ModalBody>
          <ModalFooter>
            <Button onClick={closeChangelog} variant="secondary">
              <Tx k="common.actions.close" fallback="Close" />
            </Button>
            <Button
              onClick={() => {
                setShowChangelog(false);
                handleDownloadUpdate();
              }}
              icon={Download}
            >
              <Tx k="settings.updates.downloadUpdate" fallback="Download Update" />
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </>
  );
}
