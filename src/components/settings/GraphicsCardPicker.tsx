import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../../stores/appStore';
import { SegmentedControl } from '../common/ui';

/** The card WebGL got this session, as the driver names it. */
function currentRenderer(): string | null {
  const gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' });
  if (!gl) return null;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  // "ANGLE (AMD, AMD Radeon RX 7900 XTX (0x0000744C) Direct3D11 vs_5_0 ps_5_0, D3D11)"
  return /^ANGLE \([^,]+, (.+?)(?: \(0x[0-9a-f]+\))?(?: Direct3D|,|\)$)/i.exec(name)?.[1] ?? name;
}

export default function GraphicsCardPicker() {
  const { t } = useTranslation();
  const settings = useAppStore(state => state.settings);
  const saveSettings = useAppStore(state => state.saveSettings);
  const renderer = useMemo(() => currentRenderer(), []);
  return (
    <div className="space-y-2">
      <div>
        <div className="text-sm font-medium text-text-primary">{t('settings.graphicsCard.title')}</div>
        <p className="mt-0.5 text-xs text-text-secondary">{t('settings.graphicsCard.description')}</p>
      </div>
      <SegmentedControl
        label={t('settings.graphicsCard.title')}
        value={settings?.graphicsCard ?? 'auto'}
        onChange={graphicsCard => { if (settings) void saveSettings({ ...settings, graphicsCard }); }}
        options={[
          { value: 'auto', label: t('settings.graphicsCard.auto') },
          { value: 'high', label: t('settings.graphicsCard.high') },
          { value: 'low', label: t('settings.graphicsCard.low') },
        ]}
      />
      <p className="text-xs text-text-secondary">
        {renderer ? t('settings.graphicsCard.inUse', { name: renderer }) : t('settings.graphicsCard.unavailable')}
      </p>
    </div>
  );
}
