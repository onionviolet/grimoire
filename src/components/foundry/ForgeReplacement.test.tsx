// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { forgeFileLabel, forgeSourceLabel } from '../../lib/forgeIdentity';
import { forgeReplacementName } from '../../lib/forgeReplacementName';
import ForgeReplacement from './ForgeReplacement';
import type { ForgeSkin } from './ForgeTools';

const settings = vi.hoisted(() => ({ nsfwContentMode: 'blur' }));
vi.mock('../../stores/appStore', () => ({
  useAppStore: (select: (state: object) => unknown) => select({ settings }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({
  t: (key: string, values?: { hero?: string }) => key.split('.').at(-1) + (values?.hero ? ' ' + values.hero : ''),
}) }));

const skins: ForgeSkin[] = [
  { id: 'a', name: 'Rain coat', metaKey: 'a.vpk', thumbnailUrl: 'data:image/png;base64,AAAA',
    enabled: true, lockerHero: 'Test' },
  { id: 'b', name: 'Spare grip', metaKey: 'b.vpk', thumbnailUrl: 'data:image/png;base64,BBBB',
    enabled: true, activationDormant: true, nsfw: true },
];
const props = { hero: 'Test', mode: 'fit', skins, body: 'a', weapon: '', file: '' };
const family = 'Model-Fox_Cape-12ab34cd56ef.glb', file = 'Fit-f00df00df00d.glb';
const render = (options: Partial<Parameters<typeof ForgeReplacement>[0]>) => {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(<ForgeReplacement {...props} {...options} />);
  return container;
};
beforeEach(() => { settings.nsfwContentMode = 'blur'; });

it('derives readable names from a model family without exposing generated suffixes or path components', () => {
  expect(forgeFileLabel(file, family)).toBe('Fox Cape · Fit F00D');
  expect(forgeFileLabel('private/Model-Blue_Coat-abc123abc123-ffeeddccbbaa.glb')).toBe('Blue Coat');
  expect(forgeFileLabel('7d69c141-9493-45e1-9aa3-f792c2a328bb.glb', family)).toBe('Fox Cape · GLB 7D69');
  expect(forgeSourceLabel({ family, file, body: 'Rain coat' })).toBe('Rain coat · Fox Cape · Fit F00D');
  expect(forgeSourceLabel({ family, file, body: 'Rain coat', weapon: 'Spare grip', match: true })).toBe('Fox Cape · Fit F00D');
  expect(forgeSourceLabel({ file, body: 'Rain coat', weapon: 'Spare grip' })).toBe('Rain coat + Spare grip');
});

it('keeps enabled candidates separate from verified current skins and shows the chosen outfit', () => {
  const before = render({ file, family });
  expect(before.textContent).toContain('enabled · Rain coat');
  expect(before.textContent).toContain('unverified');
  expect(before.textContent).not.toContain('current');
  expect(before.textContent).not.toContain('Spare grip');
  expect(before.textContent).toContain('outfit · Fox Cape · Fit F00D');
  expect(before.querySelector('img')?.getAttribute('src')).toBe(skins[0].thumbnailUrl);
  const staged = render({ file, family, result: { status: { state: 'ready' } } });
  expect(staged.textContent).toContain('currentRain coat');
  expect(staged.textContent).not.toContain('stock');
});

it('uses the target portrait for a local match and never attributes a different hero’s skin or weapon to it', () => {
  const view = render({ mode: 'match', hero: 'Other Hero', file, family, weapon: 'b', result: { status: { state: 'ready' } } });
  expect(view.textContent).toContain('stock Other Hero');
  expect(view.textContent).toContain('bodyOnly');
  expect(view.textContent).not.toContain('Rain coat');
  expect(view.textContent).not.toContain('Spare grip');
  expect(view.innerHTML).not.toContain('f00df00df00d');
  expect(view.querySelector('img')?.getAttribute('src')).toContain('Other_Hero_Render.png');
});

it('shows both contributors, a verified current replacement and a privacy-aware staged sheet', () => {
  const name = forgeReplacementName('Rain coat + Spare grip', 'Test', 'both');
  const options = { mode: 'mix', file, weapon: 'b', result: {
    status: { state: 'installed', replacement: { name: 'Prior Look', part: 'body' } },
    report: { state: 'validated', replacement: { name, part: 'both', thumbnailUrl: 'data:image/png;base64,CCCC' } },
    comparisonPng: 'DDDD',
  } } as const;
  const view = render(options);
  expect(view.textContent).toContain('currentPrior Look');
  expect(view.textContent).toContain('bodyRain coat');
  expect(view.textContent).toContain('gunSpare grip');
  expect(view.textContent).not.toContain('mismatch');
  expect(view.textContent).not.toContain('outfit');
  expect(view.querySelectorAll('[data-nsfw-blurred]')).toHaveLength(3);
  expect(view.querySelector('img[alt="comparison Test"]')?.getAttribute('src')).toBe('data:image/png;base64,DDDD');
  settings.nsfwContentMode = 'show';
  expect(render(options).querySelector('[data-nsfw-blurred]')).toBeNull();
  const after = render({ ...options, result: { ...options.result, installedHash: 'done' } });
  expect(after.textContent).toContain('installed' + name);
  expect(after.textContent).not.toContain('Prior Look');
});

it('rejects the wrong replacement part even when the displayed name matches', () => {
  const name = forgeReplacementName('Rain coat', 'Test', 'both');
  const staged = (part: 'both' | 'gun') => render({ result: {
    status: { state: 'ready' }, report: { state: 'validated', replacement: { name, part } },
  } });
  expect(staged('both').textContent).not.toContain('mismatch');
  expect(staged('gun').textContent).toContain('mismatch');
});

it('flags conflicts and differing staged output without claiming an unverified active model', () => {
  const view = render({ result: { status: { state: 'conflict' }, report: {
    state: 'validated', replacement: { name: 'Different', part: 'gun' },
  } } });
  expect(view.textContent).toContain('modelConflict');
  expect(view.textContent).toContain('mismatch');
  expect(view.textContent).toContain('gunOnly');
  expect(view.textContent).not.toContain('stock');
});
