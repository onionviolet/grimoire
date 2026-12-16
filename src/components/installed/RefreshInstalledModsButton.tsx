import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../../stores/appStore';
import { Button } from '../common/ui';

export default function RefreshInstalledModsButton({ toolbar = false }: { toolbar?: boolean }) {
  const { t } = useTranslation();
  const loadMods = useAppStore(state => state.loadMods);
  const [refreshing, setRefreshing] = useState(false);
  const label = t('installed.actions.refreshInstalled');

  const refresh = async () => {
    setRefreshing(true);
    try {
      // An in-flight scan may have started before the external install finished.
      await loadMods({ afterCurrent: true, silent: true });
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Button
      type="button"
      variant={toolbar ? 'toolbar' : 'secondary'}
      className={toolbar ? 'h-[38px]! rounded-lg!' : ''}
      icon={RefreshCw}
      isLoading={refreshing}
      aria-busy={refreshing}
      aria-label={label}
      title={label}
      onClick={() => void refresh()}
    >
      {t('common.actions.refresh')}
    </Button>
  );
}
