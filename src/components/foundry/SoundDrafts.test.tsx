// @vitest-environment jsdom
import '../../i18n';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoundRow } from './SoundBrowse';
import type { SoundImportEdits } from './SoundImportEditor';
import type { FoundryStagedSoundEdit } from './soundStagedEdit';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The real editor decodes audio through Web Audio. Stand in for it with a
// control that reports trim and gain and shows the window it was seeded with.
vi.mock('./SoundImportEditor', () => ({
  SoundImportEditor: ({ onChange, initialEdits }: { onChange: (edits: SoundImportEdits) => void; initialEdits?: SoundImportEdits }) => (
    <div data-testid="editor" data-seed={JSON.stringify(initialEdits ?? null)}>
      <button type="button" onClick={() => onChange({ trimStartMs: 100, trimEndMs: 900, gainDb: 3 })}>set-edits</button>
    </div>
  ),
}));

const files: Record<string, string> = { 'zap.mp3': 'C:/audio/zap.mp3', 'boom.mp3': 'C:/audio/boom.mp3' };
const clips = ['sounds/a.vsnd', 'sounds/b.vsnd'];

describe('sound swap drafts', () => {
  let host: HTMLDivElement;
  let root: Root;
  let onStage: ReturnType<typeof vi.fn<(edit: FoundryStagedSoundEdit) => void>>;
  let checkAudioPaths: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    onStage = vi.fn<(edit: FoundryStagedSoundEdit) => void>();
    checkAudioPaths = vi.fn(async (paths: string[]) => paths);
    window.electronAPI = {
      getDroppedFilePath: (file: File) => files[file.name] ?? '',
      foundry: { checkAudioPaths, inspectAssetSources: vi.fn().mockResolvedValue({ paths: [], sources: [], winners: {}, unreadableMods: [] }) },
    } as unknown as typeof window.electronAPI;
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

  const mount = async () => {
    await act(async () => {
      root.render(<SoundRow label="Ult" event="ult.event" clips={2} duration={1} state="idle" onToggle={() => {}}
        swap={{ hero: 'mina', heroName: 'Mina' }} sourceClipPaths={clips} targetClip={clips[0]} onStage={onStage} />);
    });
  };
  const remount = async () => { act(() => root.unmount()); root = createRoot(host); await mount(); };
  const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text) || b.title.includes(text))!;
  const click = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
  const type = async (el: HTMLInputElement | HTMLSelectElement, value: string) => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); });
  };
  const pick = async (name: string) => {
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['x'], name)] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  };
  const nameInput = () => host.querySelector<HTMLInputElement>('input[aria-label="Mod name"]');
  const loopSelect = () => host.querySelector<HTMLSelectElement>('select[aria-label="Loop"]') ?? [...host.querySelectorAll('select')].find((s) => s.value === 'auto' || s.value === 'on' || s.value === 'off')!;

  const buildDraft = async () => {
    await mount();
    await click(button('Swap'));
    await pick('zap.mp3');
    await click(button('set-edits'));
    await type(nameInput()!, 'My zap');
    await type(loopSelect(), 'on');
  };

  it('keeps the panel, file, name, loop and edits across leaving the page and coming back', async () => {
    await buildDraft();
    await remount();
    expect(nameInput()?.value).toBe('My zap');
    expect(loopSelect().value).toBe('on');
    expect(host.textContent).toContain('zap.mp3');
    // Nothing is auditioned or staged on restore.
    expect(onStage).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="editor"]')).toBeNull();
    // The file cannot be read back from its path, so staging waits for a re-pick.
    expect(button('Add to build tray').disabled).toBe(true);
    await pick('zap.mp3');
    expect(JSON.parse(host.querySelector('[data-testid="editor"]')!.getAttribute('data-seed')!)).toMatchObject({ trimStartMs: 100, trimEndMs: 900, gainDb: 3 });
    await click(button('set-edits'));
    await click(button('Add to build tray'));
    expect(onStage).toHaveBeenCalledTimes(1);
    expect(onStage.mock.calls[0][0].request).toMatchObject({ audioPath: 'C:/audio/zap.mp3', name: 'My zap', loop: 'on', trimStartMs: 100, trimEndMs: 900, gainDb: 3 });
  });

  it('starts clean after staging', async () => {
    await buildDraft();
    await pick('zap.mp3');
    await click(button('set-edits'));
    await click(button('Add to build tray'));
    await remount();
    expect(host.textContent).not.toContain('zap.mp3');
    expect(nameInput()).toBeNull();
  });

  it('starts clean after the player closes the editor', async () => {
    await buildDraft();
    await click(host.querySelector('button[title="Close"]')!);
    await remount();
    expect(host.textContent).not.toContain('zap.mp3');
    expect(nameInput()).toBeNull();
  });

  it('drops a draft whose audio file is gone instead of keeping or installing it', async () => {
    await buildDraft();
    checkAudioPaths.mockResolvedValue([]);
    await remount();
    expect(host.textContent).not.toContain('zap.mp3');
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/is gone/i);
    expect(button('Add to build tray').disabled).toBe(true);
    expect(onStage).not.toHaveBeenCalled();
  });

  it('does not keep a retuned stock clip, whose cache can change with the game build', async () => {
    await mount();
    await click(button('Swap'));
    localStorage.setItem('grimoire.foundry.draft.v1:["","sound:mina:ult.event:path"]', JSON.stringify('stock:sounds/a.vsnd'));
    await remount();
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    expect(button('Add to build tray').disabled).toBe(true);
  });
});
