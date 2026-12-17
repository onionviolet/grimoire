// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GameBananaMod } from '../../types/gamebanana';
import { MemoizedModCard } from './BrowseModCard';

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const mod: GameBananaMod = { id: 1, name: 'Gone skin', profileUrl: '', dateAdded: 1, dateModified: 1, likeCount: 1, viewCount: 1, hasFiles: true, nsfw: false };
const show = (extra: Partial<GameBananaMod>, cardDesign: 'readable' | 'classic') => act(async () => root.render(
  <MemoizedModCard mod={{ ...mod, ...extra }} installed={false} downloading={false} cardDesign={cardDesign} cardSize={280} cardWidth={280}
    section="Mod" volume={0.5} onVolumeChange={() => {}} hideNsfwPreviews={false} isPlaying={false} onPlayingChange={() => {}} onClick={() => {}} onQuickDownload={() => {}} />));
const canInstall = () => /browse\.card\.install\b/.test(host.innerHTML);

it.each(['readable', 'classic'] as const)('a removed mod is labelled and offers no download on the %s card', async design => {
  await show({}, design);
  expect(canInstall()).toBe(true);
  expect(host.textContent).not.toContain('installed.removed.trashed');
  await show({ removal: { kind: 'trashed' } }, design);
  expect(host.textContent).toContain('installed.removed.trashed');
  expect(canInstall()).toBe(false);
});
