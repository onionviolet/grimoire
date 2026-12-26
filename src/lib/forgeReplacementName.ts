import en from '../locales/en/translation.json';

// A persisted library name stays stable when the application language changes.
export function forgeReplacementName(source: string | undefined, hero: string, part: 'body' | 'gun' | 'both'): string {
  const labels = en.foundry.skin.doctor;
  const target = part === 'both' ? labels.body + ' + ' + labels.gun : labels[part];
  const clean = (text: string) => text.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  const title = Array.from(clean(source ?? '')).slice(0, 112).join('').trim();
  return [clean(hero), title, target, labels.scope].filter(Boolean).join(' · ');
}
