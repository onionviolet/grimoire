import { useEffect, useId, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Download, ArrowDownCircle, RefreshCw, Sparkles, AlertTriangle, Package, ExternalLink } from 'lucide-react';
import { GithubIcon } from './common/BrandIcons';
import DOMPurify from 'dompurify';
import { Button, ModalHeader } from './common/ui';
import { Modal, ModalBody, ModalFooter } from './common/Modal';
import type { UpdateStatus } from '../types/electron';

type InstallSource = 'managed' | 'appimage' | 'standard' | 'fork' | 'manual';

// Duplicated rather than hoisted to a shared constants module: this repo has
// no shared app-constants file, and SupportSection.tsx's own FORK_REPO is
// local to that file too. Inventing a shared module for two call sites is a
// larger change than this decision warrants. See docs/fork-maintenance.md.
const FORK_ISSUES = 'https://github.com/onionviolet/grimoire/issues';

const RELEASES_URL = 'https://github.com/Slush97/grimoire/releases';
const releaseTagUrl = (version: string) => `${RELEASES_URL}/tag/v${encodeURIComponent(version)}`;

interface Props {
    onClose: () => void;
}

export default function UpdateModal({ onClose }: Props) {
    const { t } = useTranslation();
    const titleId = useId();
    const [appVersion, setAppVersion] = useState('');
    const [status, setStatus] = useState<UpdateStatus | null>(null);
    const [checkedOnce, setCheckedOnce] = useState(false);
    const [installSource, setInstallSource] = useState<InstallSource>('standard');
    // 'managed' hands the whole lifecycle to the package manager; 'manual'
    // (ad-hoc signed macOS) can report an update but cannot apply one. Both
    // hide the download/install actions, but they say different things.
    const canSelfInstall = installSource !== 'managed' && installSource !== 'manual';

    useEffect(() => {
        window.electronAPI.updater.getVersion().then(setAppVersion);
        window.electronAPI.updater.getStatus().then(setStatus);
        window.electronAPI.updater.getInstallSource().then(setInstallSource);
        const unsub = window.electronAPI.updater.onStatus((s) => {
            setStatus(s);
            if (!s.checking) setCheckedOnce(true);
        });
        return unsub;
    }, []);

    const handleCheck = async () => {
        setCheckedOnce(false);
        try {
            await window.electronAPI.updater.checkForUpdates();
        } catch (err) {
            console.error('Update check failed:', err);
        }
    };

    const handleDownload = async () => {
        try {
            await window.electronAPI.updater.downloadUpdate();
        } catch (err) {
            console.error('Update download failed:', err);
        }
    };

    const handleInstall = () => {
        window.electronAPI.updater.installUpdate();
    };

    const releaseNotes = status?.updateInfo?.releaseNotes;
    const releaseUrl = status?.updateInfo
        ? releaseTagUrl(status.updateInfo.version)
        : `${RELEASES_URL}/latest`;
    const title = status?.downloaded
        ? t('updateModal.titleReady', { version: status.updateInfo?.version })
        : status?.available
            ? t('updateModal.titleAvailable', { version: status.updateInfo?.version })
            : t('updateModal.appUpdates');
    const hasNotes = Array.isArray(releaseNotes) ? releaseNotes.length > 0 : Boolean(releaseNotes);

    return (
        <Modal onClose={onClose} labelledBy={titleId} size="lg">
                <ModalHeader
                    title={
                        status?.updateInfo && (status.available || status.downloaded) ? (
                            <a
                                href={releaseUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={t('settings.updates.releaseNotesTitle', { version: status.updateInfo.version })}
                                className="underline decoration-dotted underline-offset-2 transition-colors hover:text-accent"
                            >
                                {title}
                            </a>
                        ) : title
                    }
                    titleId={titleId}
                    subtitle={
                        <>
                            <Trans
                                i18nKey="updateModal.youReOn"
                                values={{ version: appVersion || '...' }}
                                components={{ ver: <span className="font-mono text-text-primary" /> }}
                            />
                            {status?.updateInfo?.releaseDate && status.available && (
                                <> {t('updateModal.releasedOn', { date: new Date(status.updateInfo.releaseDate).toLocaleDateString() })}</>
                            )}
                        </>
                    }
                    onClose={onClose}
                    closeLabel={t('common.actions.close')}
                />

                {/* Outside the scrolling body so it stays in view over long release notes. */}
                {status?.downloading && (
                    <div className="flex-shrink-0 border-b border-border px-5 py-4">
                        <div className="flex justify-between text-xs text-text-secondary mb-1">
                            <span>{t('updateModal.downloadingUpdate')}</span>
                            <span className="tabular-nums">{Math.round(status.progress)}%</span>
                        </div>
                        <div className="w-full bg-bg-tertiary rounded-full h-1.5 overflow-hidden">
                            <div
                                className="bg-accent h-full rounded-full transition-all duration-300 ease-out"
                                style={{ width: `${status.progress}%` }}
                            />
                        </div>
                    </div>
                )}

                <ModalBody>
                    {installSource === 'fork' && (
                        <div className="flex items-start gap-3 p-4 rounded-lg bg-bg-tertiary border border-hl/10 mb-4">
                            <Package className="w-5 h-5 flex-shrink-0 mt-0.5 text-accent" />
                            <div className="text-sm text-text-secondary space-y-2">
                                <p className="text-text-primary font-medium">
                                    {t('updateModal.forkBuild', 'Custom build')}
                                </p>
                                <p>
                                    {t(
                                        'updateModal.forkBuildDetail',
                                        'This fork checks the Onionviolet Grimoire release channel. Updates stay on this fork and will not install an official Grimoire release.'
                                    )}
                                </p>
                            </div>
                        </div>
                    )}
                    {installSource === 'managed' && (
                        <div className="flex items-start gap-3 p-4 rounded-lg bg-bg-tertiary border border-hl/10 mb-4">
                            <Package className="w-5 h-5 flex-shrink-0 mt-0.5 text-accent" />
                            <div className="text-sm text-text-secondary space-y-2">
                                <p className="text-text-primary font-medium">{t('updateModal.managedByPackageManager')}</p>
                                <p>
                                    <Trans
                                        i18nKey="updateModal.managedDistroTools"
                                        components={{
                                            arch: <code className="font-mono text-text-primary" />,
                                            apt: <code className="font-mono text-text-primary" />,
                                            dnf: <code className="font-mono text-text-primary" />,
                                        }}
                                    />
                                </p>
                                <p>
                                    <Trans
                                        i18nKey="updateModal.managedAptRepo"
                                        components={{
                                            deb: <code className="font-mono text-text-primary" />,
                                            rpm: <code className="font-mono text-text-primary" />,
                                            url: <code className="font-mono text-text-primary" />,
                                        }}
                                    />
                                </p>
                            </div>
                        </div>
                    )}

                    {installSource === 'manual' && (
                        <div className="flex items-start gap-3 p-4 rounded-lg bg-bg-tertiary border border-hl/10 mb-4">
                            <Package className="w-5 h-5 flex-shrink-0 mt-0.5 text-accent" />
                            <div className="text-sm text-text-secondary space-y-2">
                                <p className="text-text-primary font-medium">{t('updateModal.manualDownloadRequired')}</p>
                                <p>{t(window.electronAPI.platform === 'darwin' ? 'updateModal.manualUnsignedExplanation' : 'updateModal.manualPortableExplanation')}</p>
                                <a
                                    href={releaseUrl}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                    className="inline-block font-mono text-text-primary underline underline-offset-2 hover:text-accent transition-colors"
                                >
                                    {t('updateModal.manualDownloadLink')}
                                </a>
                            </div>
                        </div>
                    )}

                    {status?.error && (
                        <div className="flex items-start gap-2 p-3 rounded-lg bg-state-danger/10 border border-state-danger/30 text-state-danger text-sm mb-4">
                            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                            <span>{status.error === 'UPDATE_CHANNEL_CHANGED' ? t('settings.updates.channelChanged') : status.error}</span>
                        </div>
                    )}

                    {status?.downloaded && !status.downloading && (
                        <div className="flex items-center gap-2 p-3 rounded-lg bg-state-success/10 border border-state-success/30 text-state-success text-sm mb-4">
                            <Sparkles className="w-4 h-4 flex-shrink-0" />
                            <span>{t('updateModal.downloadComplete')}</span>
                        </div>
                    )}

                    {!status?.available && !status?.downloaded && !status?.checking && checkedOnce && !status?.error && (
                        <div className="flex items-center gap-2 p-3 rounded-lg bg-state-success/10 border border-state-success/30 text-state-success text-sm mb-4">
                            <Sparkles className="w-4 h-4 flex-shrink-0" />
                            <span>{t('updateModal.latestVersion')}</span>
                        </div>
                    )}

                    {hasNotes ? (
                        <>
                            <h3 className="text-sm font-semibold text-text-secondary uppercase tracking-wider mb-3">
                                {t('updateModal.whatsNew')}
                                {Array.isArray(releaseNotes) && releaseNotes.length > 1 && (
                                    <span className="ml-2 normal-case tracking-normal text-text-secondary/70">
                                        {t('updateModal.releasesCount', { count: releaseNotes.length })}
                                    </span>
                                )}
                            </h3>
                            {typeof releaseNotes === 'string' ? (
                                <div
                                    className="release-notes"
                                    dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(releaseNotes) }}
                                />
                            ) : (
                                <div className="space-y-5 divide-y divide-hl/5">
                                    {releaseNotes?.map((note, idx) => (
                                        <div key={`${note.version}-${idx}`} className={idx > 0 ? 'pt-5' : ''}>
                                            <h4 className="font-semibold text-accent mb-2">
                                                <a
                                                    href={releaseTagUrl(note.version)}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    title={t('settings.updates.releaseNotesTitle', { version: note.version })}
                                                    className="underline decoration-dotted underline-offset-2 transition-colors hover:text-accent"
                                                >
                                                    v{note.version}
                                                </a>
                                            </h4>
                                            {note.note ? (
                                                <div
                                                    className="release-notes"
                                                    dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(note.note) }}
                                                />
                                            ) : (
                                                <p className="text-xs text-text-secondary italic">{t('updateModal.noReleaseNotesForThisVersion')}</p>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </>
                    ) : canSelfInstall && !status?.available && !status?.checking && (
                        <p className="text-sm text-text-secondary">
                            {t('updateModal.deliveredViaGithub')}
                        </p>
                    )}
                </ModalBody>

                <ModalFooter className="flex-wrap">
                    <div className="mr-auto flex flex-wrap items-center gap-2">
                        <a
                            href={FORK_ISSUES}
                            target="_blank"
                            rel="noreferrer noopener"
                            title={t('settings.support.githubIssuesTitle')}
                            className="inline-flex h-8 items-center justify-center gap-2 rounded-sm border border-border bg-bg-tertiary px-3 text-sm font-medium text-text-primary transition-colors hover:bg-hl/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 whitespace-nowrap"
                        >
                            <GithubIcon className="w-4 h-4" aria-hidden="true" />
                            {t('settings.support.githubIssues')}
                        </a>
                        <a
                            href={releaseUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-8 items-center justify-center gap-2 rounded-sm border border-border bg-bg-tertiary px-3 text-sm font-medium text-text-primary transition-colors hover:bg-hl/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 whitespace-nowrap"
                        >
                            <ExternalLink aria-hidden="true" className="h-4 w-4" />
                            {t('updateModal.githubReleases')}
                        </a>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose} variant="secondary">
                            {t('common.actions.close')}
                        </Button>
                        {/* 'manual' keeps Check (that still works) but never
                            Download/Install, which Squirrel.Mac would reject. */}
                        {installSource === 'managed' ? null : canSelfInstall && status?.downloaded ? (
                            <Button onClick={handleInstall} icon={ArrowDownCircle}>
                                {t('settings.updates.installRestart')}
                            </Button>
                        ) : canSelfInstall && status?.available && !status.downloading ? (
                            <Button onClick={handleDownload} icon={Download}>
                                {t('settings.updates.downloadUpdate')}
                            </Button>
                        ) : (
                            <Button
                                onClick={handleCheck}
                                disabled={status?.checking || status?.downloading}
                                isLoading={status?.checking}
                                icon={RefreshCw}
                            >
                                {status?.checking ? t('common.status.checking') : t('settings.updates.checkForUpdates')}
                            </Button>
                        )}
                    </div>
                </ModalFooter>
        </Modal>
    );
}
