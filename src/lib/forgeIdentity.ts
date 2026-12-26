import { forgeReplacementName } from './forgeReplacementName';
import type { ForgeResult } from '../types/skinDoctor';

// These are presentation labels only. Keep the original filename as the
// selection value, even when two variants have the same readable label.
function stem(file: string) {
  const raw = file.split(/[\\/]/).at(-1)!.replace(/\.glb$/i, '');
  const label = raw.replace(/(?:^|[ _.-])(?:[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}|[a-f\d]{12,64})(?=$|[ _.-])/gi, ' ')
    .replace(/^Model[-_ ]+(?=\S)/i, '')
    .replace(/[_\s]+/g, ' ').replace(/^[ .-]+|[ .-]+$/g, '');
  const token = raw.match(/(?:^|[-_ ])([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{12,64})$/i)?.[1];
  if (token && /^(?:Model|Fit|Motion|Mannequin|Tint|Outfit)?$/i.test(label)) {
    return (label || 'GLB') + ' ' + token.slice(0, 4).toUpperCase();
  }
  return label;
}

export function forgeFileLabel(file: string, family?: string): string {
  const parent = family && stem(family);
  const variant = stem(file);
  if (parent && variant && parent !== variant) return parent + ' · ' + variant;
  return variant || parent || (file ? 'GLB' : '');
}

export function forgeSourceLabel({ file, family, body, weapon, match }: {
  file?: string; family?: string; body?: string; weapon?: string; match?: boolean;
}): string | undefined {
  const model = file && forgeFileLabel(file, family);
  if (match) return model || undefined;
  const skin = body?.trim(), gun = weapon?.trim();
  if (gun) return skin ? skin + ' + ' + gun : gun;
  return skin && model && skin !== model ? skin + ' · ' + model : skin || model || undefined;
}

type Selection = {
  hero: string; mode: string; body: string; weapon: string; file: string; family?: string;
  skins: readonly { id: string; name: string }[]; result?: ForgeResult;
};

export function forgeSelectionName({ hero, mode, body, weapon, file, family, skins }: Selection) {
  const match = mode === 'match', mix = mode === 'mix';
  const source = forgeSourceLabel({
    file: mix ? undefined : file, family, match,
    body: skins.find(item => item.id === body)?.name,
    weapon: mix ? skins.find(item => item.id === weapon)?.name : undefined,
  });
  return source && forgeReplacementName(source, hero, match ? 'body' : 'both');
}

export function forgeSelectionMismatch(selection: Selection): boolean {
  const proposed = selection.result?.report?.replacement;
  if (!proposed || selection.result?.installedHash) return false;
  return proposed.part !== (selection.mode === 'match' ? 'body' : 'both') ||
    proposed.name !== forgeSelectionName(selection);
}
