import type { Mod } from '../types/mod';
import * as api from './api';
import { reconcileMods } from './reconcileMods';
import { modRestoreKey } from './soloRestore';
import { invalidateModsReads, useAppStore } from '../stores/appStore';

/**
 * Checks behind "Start with only this mod". The store's loadMods is not used for a launch decision: it swallows a failed scan (sets modsError, keeps the
 * last list, resolves) and silently drops a scan that a newer mutation superseded (generation mismatch, no error). freshModsScan reads api.getMods()
 * directly (it rejects on failure), retires every older in-flight load so it cannot overwrite the result, and publishes the scan to the store so the UI
 * and Restore mods agree with the files.
 */
export type SoloSetProblem = { kind: 'scan' } | { kind: 'extra'; names: string[] } | { kind: 'empty' };

export async function freshModsScan(): Promise<Mod[]> {
  const scanned = await api.getMods();
  invalidateModsReads();
  useAppStore.setState((state) => ({ mods: reconcileMods(state.mods, scanned), modsLoaded: true, modsError: null }));
  return scanned;
}

/** The enabled set must be the chosen mod(s) minus whatever a review disabled: nothing extra, and not an empty set. */
export function soloSetProblem(mods: Mod[], targetKeys: string[]): Exclude<SoloSetProblem, { kind: 'scan' }> | null {
  const enabled = mods.filter((mod) => mod.enabled);
  const extra = enabled.filter((mod) => !targetKeys.includes(modRestoreKey(mod)));
  if (extra.length > 0) return { kind: 'extra', names: extra.map((mod) => mod.name) };
  if (enabled.length === 0) return { kind: 'empty' };
  return null;
}

/** null when the live set is confirmed from a fresh scan, otherwise why not. */
export async function confirmSoloSet(targetKeys: string[]): Promise<SoloSetProblem | null> {
  let scanned: Mod[];
  try {
    scanned = await freshModsScan();
  } catch {
    return { kind: 'scan' };
  }
  return soloSetProblem(scanned, targetKeys);
}
