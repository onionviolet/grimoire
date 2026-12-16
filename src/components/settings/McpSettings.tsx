import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { showToast } from '../../stores/toastStore';
import type { McpConfigFormat, McpStatus } from '../../types/mcp';
import { FilterItem } from '../common/FilteredContent';
import { Button, Toggle } from '../common/ui';

interface McpSettingsProps {
  enabled: boolean;
  disabled: boolean;
  onChange: (enabled: boolean) => void;
}

export default function McpSettings({ enabled, disabled, onChange }: McpSettingsProps) {
  const { t } = useTranslation();
  return (
    <FilterItem id="settings-experimental-mcp" className="space-y-3">
      <Toggle
        checked={enabled}
        disabled={disabled}
        onChange={onChange}
        label={t('settings.mcp.title')}
        description={t('settings.mcp.description')}
      />
      {enabled && <McpConnection />}
    </FilterItem>
  );
}

function McpConnection() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<McpStatus['state'] | 'loading'>('loading');

  useEffect(() => {
    let current = true;
    void window.electronAPI.mcp.getStatus().then(
      ({ state }) => { if (current) setStatus(state); },
      () => { if (current) setStatus('unavailable'); },
    );
    return () => { current = false; };
  }, []);

  const copy = async (format: McpConfigFormat) => {
    const copied = await window.electronAPI.mcp.copyConfig(format).catch(() => false);
    showToast(copied ? t('settings.mcp.copied') : t('settings.mcp.copyFailed'), {
      tone: copied ? 'success' : 'error',
    });
  };

  return (
    <div className="ml-14 space-y-2 text-xs text-text-secondary">
      {status === 'loading' && <p role="status">{t('settings.mcp.starting')}</p>}
      {(status === 'unavailable' || status === 'disabled') && (
        <p role="status" className="text-state-warning">{t('settings.mcp.unavailable')}</p>
      )}
      {status === 'ready' && (
        <>
          <p>{t('settings.mcp.connectionHelp')}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" icon={Copy} onClick={() => void copy('codex')}>
              {t('settings.mcp.copyCodex')}
            </Button>
            <Button variant="secondary" size="sm" icon={Copy} onClick={() => void copy('json')}>
              {t('settings.mcp.copyJson')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
