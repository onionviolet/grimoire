// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import SoundBatchStaging from './SoundBatchStaging';

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => undefined },
  useTranslation: () => ({ t: (key: string) => key }),
}));

it('stages one file per distinct target, supports clearing and rejects unreadable paths', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('electronAPI', { getDroppedFilePath: vi.fn().mockReturnValueOnce('').mockReturnValue('C:/audio.wav') });
  const host = document.createElement('div');
  const root = createRoot(host);
  const onStage = vi.fn();
  const rows = [{ event: 'dash', label: 'Dash', vsnd: ['sounds/a.vsnd', 'sounds/b.vsnd', 'SOUNDS/A.vsnd_c'] }];
  try {
    await act(async () => root.render(<SoundBatchStaging hero="ivy" heroName="Ivy" rows={rows} onStage={onStage} />));
    const details = host.querySelector('details')!;
    await act(async () => {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    const boxes = host.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
    expect(boxes).toHaveLength(2);
    const file = host.querySelector('input[type=file]')!;
    Object.defineProperty(file, 'files', { value: [new File([], 'audio.wav')] });
    const [stage, clear] = host.querySelectorAll('button');
    act(() => boxes[0].click());
    act(() => clear.click());
    expect(boxes[0].checked).toBe(false);
    for (const box of boxes) act(() => box.click());
    act(() => { file.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(stage.disabled).toBe(true);
    act(() => { file.dispatchEvent(new Event('change', { bubbles: true })); });
    act(() => stage.click());
    expect(onStage.mock.calls[0][0].request.assignments).toEqual([
      { clipPath: 'sounds/a.vsnd', audioPath: 'C:/audio.wav' },
      { clipPath: 'sounds/b.vsnd', audioPath: 'C:/audio.wav' },
    ]);
    expect(stage.disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
