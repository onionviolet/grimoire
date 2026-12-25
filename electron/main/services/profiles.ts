import type { ProfileShuffle } from '../../../src/lib/profileShuffle';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync, promises as filePromises } from 'fs';
import { join, dirname } from 'path';
import { getUserDataPath } from '../utils/paths';
import { assertVpkSafety } from './modSafety';
import {
    scanMods,
    runExclusiveModMutation,
    enableModUnlocked,
    disableModUnlocked,
    reorderModsUnlocked,
    type Mod,
} from './mods';
import { getModMetadata, loadMetadata, setModMetadataWithHash, setModMetadata } from './metadata';
import {
    normalizeVpkIndex,
    inferMissingVpkIndexes as resolverInferMissingVpkIndexes,
    dedupeEnabledForProfile as resolverDedupeEnabledForProfile,
    buildProfileModResolver as resolverBuildProfileModResolver,
    type ResolvedMatch,
} from './profileResolver';
import { isLockerManaged } from './lockerVpk';
import { captureProfileRecoveryUnlocked, recoverInterruptedUnlocked } from './profileRecovery';
import { createRecoveryJournal, journalRecoveryMetadata, journalRecoveryPaths, beginRecoveryMutation, clearRecoveryJournal, withRecoveryMutationJournal } from './recoveryJournal';
import { createHash } from 'crypto';
import { loadSettings, saveSettings } from './settings';
import { readAutoexec, writeAutoexec, buildAutoexec, getAutoexecPath } from './autoexec';
import {
    assertCanMoveLoadedGameMods,
    syncRunningGameModSnapshotFromMods,
} from './gameSessionMods';
import { generateCrosshairCommands, normalizeCrosshairSettings } from '../../../src/lib/crosshair';
import { assertProfileReview, buildProfileApplyPlan } from './profileApplyPlan';
import { fingerprintFile } from './fileMatch';
import { compareHudWinners } from './profileHud';
import { findChunkSiblingNames, parseVpkDirectoriesAsync } from './vpk';
import { resolveVpkIdentity } from './vpkIdentity';
import type { ProfileApplyEntry, ProfileApplyPreview, ProfileApplyMapping } from '../../../src/types/electron';
import { applyProfileOrder } from '../../../src/lib/profileOrder';

// The Profile wire types are single-sourced in src/types/electron.ts
// (docstrings included); re-exported because portableProfile.ts and the
// ipc layer import them from this service.
import type { Profile, ProfileMod, ProfileCrosshairSettings, ProfileLocker, ApplyProfileResult } from '../../../src/types/electron';
export type { Profile, ProfileMod, ProfileCrosshairSettings, ApplyProfileResult };

/**
 * Get the profiles file path
 */
function getProfilesPath(): string {
    return join(getUserDataPath(), 'profiles.json');
}

/**
 * Generate a unique profile ID
 */
export function generateProfileId(): string {
    return `profile_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Append a fully-formed profile to disk. Used by import paths that build the
 * Profile object themselves (e.g. portable profile imports).
 */
export function addProfile(profile: Profile): Profile {
    const profiles = loadProfiles();
    profiles.push(profile);
    saveProfiles(profiles);
    return profile;
}

export function duplicateProfile(profileId: string, copyName: string): Profile {
    if (typeof copyName !== 'string' || !copyName.trim()) throw new Error('A profile name is required');
    const profiles = loadProfiles();
    const source = profiles.find(profile => profile.id === profileId);
    if (!source) throw new Error('The source profile no longer exists');
    const copy = appendProfileCopy(profiles, source, copyName);
    saveProfiles(profiles);
    return copy;
}

function appendProfileCopy(profiles: Profile[], source: Profile, copyName: string): Profile {
    const stem = copyName.trim();
    const names = new Set(profiles.map(profile => profile.name.toLowerCase()));
    let name = stem;
    for (let suffix = 2; names.has(name.toLowerCase()); suffix++) name = `${stem} (${suffix})`;
    const now = new Date().toISOString();
    const copy = { ...source, id: generateProfileId(), name, createdAt: now, updatedAt: now };
    profiles.push(copy);
    return copy;
}

/**
 * Replace a stored profile by id. Used by re-imports that refresh a profile
 * an earlier import created.
 */
export function replaceProfile(profile: Profile): Profile {
    const profiles = loadProfiles();
    const index = profiles.findIndex((p) => p.id === profile.id);
    if (index === -1) throw new Error(`Profile not found: ${profile.id}`);
    profiles[index] = profile;
    saveProfiles(profiles);
    return profile;
}

/**
 * Profile entries for chosen installed VPKs, with the same stable ids and
 * VPK indexes a saved profile carries. `installed` is the full scan, so
 * multi-VPK indexes are inferred the way applyProfile's resolver infers them.
 */
export function profileModsForKeys(
    installed: Array<{ metaKey: string; fileName: string; size: number }>,
    picks: Array<{ metaKey: string; enabled: boolean; priority: number }>
): ProfileMod[] {
    const byKey = new Map(installed.map((mod) => [mod.metaKey, mod]));
    const inferredVpkIndexes = inferMissingVpkIndexes(installed);
    return picks.flatMap((pick) => {
        const mod = byKey.get(pick.metaKey);
        if (!mod) return [];
        return [toProfileMod({ ...mod, priority: pick.priority }, pick.enabled, inferredVpkIndexes)];
    });
}

/**
 * Load all profiles from disk
 */
export function loadProfiles(): Profile[] {
    const path = getProfilesPath();

    if (!existsSync(path)) {
        return [];
    }

    try {
        const content = readFileSync(path, 'utf-8');
        return JSON.parse(content) as Profile[];
    } catch (error) {
        console.warn('[Profiles] Failed to load profiles, returning empty:', error);
        return [];
    }
}

/**
 * Save profiles to disk atomically (P1 fix #8, #10)
 * Uses write-to-temp-then-rename pattern to prevent corruption on crash
 */
function saveProfiles(profiles: Profile[]): void {
    const path = getProfilesPath();
    const tempPath = `${path}.tmp`;
    const dir = dirname(path);

    if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
    }

    try {
        writeFileSync(tempPath, JSON.stringify(profiles, null, 2), 'utf-8');
        renameSync(tempPath, path);
    } catch (error) {
        try {
            if (existsSync(tempPath)) unlinkSync(tempPath);
        } catch { /* ignore */ }
        throw error;
    }
}

/**
 * Repoint every saved profile entry from one content hash to another.
 *
 * Several flows rebuild a local mod's VPK in place (merge add/replace/extract,
 * soul-container and spirit-urn re-import): the fileName, load slot and metaKey
 * survive, but the bytes and therefore the stamped `sha256` change. Local mods
 * carry no GameBanana id pair, so a saved profile's only handle on them is that
 * hash. Without this retarget the resolver would see the profile's old hash
 * disagree with the rebuilt candidate's new one, refuse the fileName fallback
 * as a slot reuse, and silently disable a mod the user never touched.
 *
 * Edge: two byte-identical local mods share a hash. Every call site re-stamps
 * the rebuilt mod's sidecar row to the new hash BEFORE calling this, so a row
 * still carrying the old hash means such a twin is installed. Retargeting then
 * would drag the twin's profile entries onto a hash it does not have, and the
 * next apply would refuse their fileName fallback and silently disable a mod
 * the user never touched. In that case skip the retarget: the rebuilt mod's
 * own entries degrade to the logged refused-crossmatch (pre-existing worst
 * case), and the next profile save heals them.
 */
export function retargetProfileModSha(oldSha: string | undefined, newSha: string | undefined): void {
    if (!oldSha || !newSha) return;
    const from = oldSha.toLowerCase();
    const to = newSha.toLowerCase();
    if (from === to) return;

    // Best-effort: a retarget failure must never fail the rebuild that
    // triggered it. Worst case is the pre-existing refused-crossmatch.
    try {
        const twins = Object.values(loadMetadata()).filter(
            (meta) => meta?.sha256?.toLowerCase() === from
        ).length;
        if (twins > 0) {
            console.warn(
                `[profiles] skipped sha retarget ${from.slice(0, 12)} -> ${to.slice(0, 12)}: ` +
                `${twins} installed mod(s) still carry the old hash (byte-identical twin)`
            );
            return;
        }
        const profiles = loadProfiles();
        let changed = 0;
        for (const profile of profiles) {
            for (const profileMod of profile.mods ?? []) {
                if (profileMod.sha256?.toLowerCase() === from) {
                    profileMod.sha256 = to;
                    changed++;
                }
            }
        }
        if (changed === 0) return;
        saveProfiles(profiles);
        console.log(
            `[profiles] retargeted ${changed} entr${changed === 1 ? 'y' : 'ies'}: ` +
            `${from.slice(0, 12)} -> ${to.slice(0, 12)}`
        );
    } catch (error) {
        console.warn(
            `[profiles] failed to retarget sha ${from.slice(0, 12)} -> ${to.slice(0, 12)}:`,
            error
        );
    }
}

// The profile <-> installed-mod matching logic (index inference, dedupe, the
// resolver) lives in profileResolver.ts so it can be unit-tested without the
// main-process graph. These binders inject the real metadata sidecar reader so
// the call sites in this file stay unchanged.
function inferMissingVpkIndexes<T extends { metaKey: string; fileName: string; size: number }>(
    mods: T[]
): Map<string, number> {
    return resolverInferMissingVpkIndexes(mods, getModMetadata);
}

function dedupeEnabledForProfile<T extends { metaKey: string; fileName: string; priority: number; size: number }>(
    mods: T[]
): T[] {
    return resolverDedupeEnabledForProfile(mods, getModMetadata);
}

/** Hand-dropped VPKs can have a stable UID without a saved content identity. */
async function ensureProfileContentHashes(mods: Array<{ metaKey: string; path: string }>): Promise<void> {
    for (const mod of mods) {
        if (!getModMetadata(mod.metaKey)?.sha256) {
            await setModMetadataWithHash(mod.metaKey, {}, mod.path);
        }
    }
}

/**
 * Replace the Locker effects stored in a profile, leaving its mods, crosshair
 * and autoexec untouched. Returns false when the profile no longer exists.
 */
export function setProfileLocker(profileId: string, locker: ProfileLocker): boolean {
    const profiles = loadProfiles();
    const profile = profiles.find((p) => p.id === profileId);
    if (!profile) return false;
    profile.locker = locker;
    profile.updatedAt = new Date().toISOString();
    saveProfiles(profiles);
    return true;
}

/**
 * Create a new profile from current mod state and the provided crosshair
 * settings, shuffle and Locker effects
 */
export async function createProfile(deadlockPath: string, name: string, crosshairSettings?: ProfileCrosshairSettings, shuffle?: ProfileShuffle, locker?: ProfileLocker): Promise<Profile> {
    return runExclusiveModMutation(async () => {
        const mods = await scanMods(deadlockPath);
        // Only save enabled mods, and never the Locker-managed VPKs (cards/sounds):
        // they're owned by the Locker, hidden, and auto-pinned, so they don't belong
        // in a profile's mod list (and have no gameBananaId to re-resolve anyway).
        const enabledMods = dedupeEnabledForProfile(
            mods.filter(mod => mod.enabled && mod.mountOrder !== -1 && !isLockerManaged(mod.metaKey))
                .sort((a, b) => (a.mountOrder ?? 0) - (b.mountOrder ?? 0))
        );

        await ensureProfileContentHashes(enabledMods);

        // Read current autoexec commands
        const autoexecData = readAutoexec(deadlockPath);

        const now = new Date().toISOString();

        const inferredVpkIndexes = inferMissingVpkIndexes(enabledMods);
        const profile: Profile = {
            id: generateProfileId(),
            name,
            // scanMods is in complete load order; pakNN priorities repeat in each folder.
            mods: enabledMods.map((mod, index) => toProfileMod({ ...mod, priority: index + 1 }, true, inferredVpkIndexes)),
            crosshair: crosshairSettings ? normalizeCrosshairSettings(crosshairSettings) : undefined,
            autoexecCommands: autoexecData.commands,
            shuffle,
            locker,
            createdAt: now,
            updatedAt: now,
        };

        const profiles = loadProfiles();
        profiles.push(profile);
        saveProfiles(profiles);

        return profile;
    });
}

/**
 * Build a ProfileMod from a current scanned Mod, attaching stable identifiers
 * (GameBanana mod/file ids) from the metadata sidecar when available. These
 * ids are what `applyProfile` resolves against so a mod can still be found
 * after its fileName has changed (reorder, collision-rename, multi-vpk pick).
 */
function toProfileMod(
    mod: { fileName: string; metaKey: string; priority: number },
    enabled: boolean,
    inferredVpkIndexes?: Map<string, number>
): ProfileMod {
    const meta = getModMetadata(mod.metaKey);
    const vpkIndex = normalizeVpkIndex(meta?.vpkIndex) ?? inferredVpkIndexes?.get(mod.metaKey);
    const out: ProfileMod = {
        fileName: mod.fileName,
        enabled,
        priority: mod.priority,
    };
    if (typeof meta?.gameBananaId === 'number') out.gameBananaId = meta.gameBananaId;
    if (typeof meta?.gameBananaFileId === 'number') out.gameBananaFileId = meta.gameBananaFileId;
    if (vpkIndex !== undefined) out.vpkIndex = vpkIndex;
    // The canonical pre-imprint hash is the only stable identity a local mod
    // has, since its fileName is just whatever pakNN_ slot it occupies today.
    if (typeof meta?.sha256 === 'string' && meta.sha256) out.sha256 = meta.sha256.toLowerCase();
    return out;
}

/**
 * Create a profile from a specific subset of installed mods, identified by
 * GameBanana mod ids. Used by the collection import flow: the resulting
 * profile contains ONLY the mods that were just imported, not every other
 * enabled mod in the user's library.
 *
 * Mods are recorded as enabled=true regardless of their current filesystem
 * state. The download pipeline installs new mods to the disabled folder,
 * so capturing live state would save the profile with everything disabled.
 * The user's intent in saving a collection as a profile is "make these the
 * active set when I apply this", so we encode that explicitly.
 */
export async function createProfileFromGameBananaIds(
    deadlockPath: string,
    name: string,
    gameBananaIds: number[]
): Promise<Profile> {
    const idSet = new Set(gameBananaIds);
    const mods = await scanMods(deadlockPath);
    // scanMods returns filesystem-only state. gameBananaId lives in the
    // metadata sidecar (read at the IPC layer via enrichMod), so we look
    // it up per-mod here. Without this the filter never matches and the
    // profile saves zero mods.
    const matching = mods.filter((mod) => {
        const metadata = getModMetadata(mod.metaKey);
        return metadata?.gameBananaId !== undefined && idSet.has(metadata.gameBananaId);
    });

    const autoexecData = readAutoexec(deadlockPath);
    const now = new Date().toISOString();

    const inferredVpkIndexes = inferMissingVpkIndexes(matching);
    const profile: Profile = {
        id: generateProfileId(),
        name,
        mods: matching.map((mod, index) => toProfileMod({ ...mod, priority: index + 1 }, true, inferredVpkIndexes)),
        autoexecCommands: autoexecData.commands,
        createdAt: now,
        updatedAt: now,
    };

    const profiles = loadProfiles();
    profiles.push(profile);
    saveProfiles(profiles);

    return profile;
}

/**
 * Update an existing profile with current mod state
 * Only saves enabled mods - disabled mods are not included
 */
export async function updateProfile(deadlockPath: string, profileId: string, crosshairSettings?: ProfileCrosshairSettings, shuffle?: ProfileShuffle, locker?: ProfileLocker, backupName?: string): Promise<Profile & { previousName?: string }> {
    return runExclusiveModMutation(async () => {
        const mods = await scanMods(deadlockPath);
        // Only save enabled mods, and never the Locker-managed VPKs (cards/sounds):
        // they're owned by the Locker, hidden, and auto-pinned, so they don't belong
        // in a profile's mod list (and have no gameBananaId to re-resolve anyway).
        const enabledMods = dedupeEnabledForProfile(
            mods.filter(mod => mod.enabled && mod.mountOrder !== -1 && !isLockerManaged(mod.metaKey))
                .sort((a, b) => (a.mountOrder ?? 0) - (b.mountOrder ?? 0))
        );

        await ensureProfileContentHashes(enabledMods);

        // Read current autoexec commands
        const autoexecData = readAutoexec(deadlockPath);

        // Load AFTER every await: retargetProfileModSha (triggered by merge
        // rebuilds and re-imports) does a synchronous load-modify-save of
        // profiles.json, so a copy loaded before the scan could clobber a retarget
        // that landed mid-await, silently reverting other profiles' entries to a
        // dead hash. From here to saveProfiles there must be no awaits.
        const profiles = loadProfiles();
        const index = profiles.findIndex(p => p.id === profileId);

        if (index === -1) {
            throw new Error(`Profile not found: ${profileId}`);
        }

        // Save the previous version with the update in one write, even from Installed.
        const previousName = typeof backupName === 'string' && backupName.trim()
            ? appendProfileCopy(profiles, profiles[index], backupName).name : undefined;
        const inferredVpkIndexes = inferMissingVpkIndexes(enabledMods);
        profiles[index] = {
            ...profiles[index],
            // scanMods is in complete load order; pakNN priorities repeat in each folder.
            mods: enabledMods.map((mod, index) => toProfileMod({ ...mod, priority: index + 1 }, true, inferredVpkIndexes)),
            // If crosshairSettings is passed, use it. If undefined/null, remove crosshair from profile.
            // This allows the frontend to explicitly control whether crosshair is included based on feature toggle.
            crosshair: crosshairSettings ? normalizeCrosshairSettings(crosshairSettings) : undefined,
            autoexecCommands: autoexecData.commands,
            shuffle,
            locker,
            updatedAt: new Date().toISOString(),
        };

        saveProfiles(profiles);
        return previousName ? { ...profiles[index], previousName } : profiles[index];
    });
}

/** Binds the pure resolver (profileResolver.ts) to the real metadata sidecar so
 *  applyProfile resolves each ProfileMod against the current scan. */
function buildProfileModResolver(
    currentMods: Array<import('../../../src/types/mod').Mod>
): (pm: ProfileMod) => ResolvedMatch {
    return resolverBuildProfileModResolver(currentMods, getModMetadata);
}

/** One-line tag for a profile entry in diagnostic logs. We keep it compact so
 *  a ~50-mod apply doesn't blow the rolling log budget, but include enough to
 *  correlate with the metadata sidecar and the user's GameBanana page. */
function describeProfileMod(pm: ProfileMod): string {
    if (typeof pm.gameBananaId === 'number' && typeof pm.gameBananaFileId === 'number') {
        const indexPart = normalizeVpkIndex(pm.vpkIndex) === undefined ? '' : `:${pm.vpkIndex}`;
        return `gb=${pm.gameBananaId}:${pm.gameBananaFileId}${indexPart} (${pm.fileName})`;
    }
    return `local (${pm.fileName})`;
}

/**
 * Apply a profile - enable/disable mods, restore autoexec and crosshair
 */
async function mappedFileFingerprints(mods: Mod[], mappings: ProfileApplyMapping[]): Promise<Record<string, string>> {
    const result: Record<string, string> = {};
    for (const mapping of [...mappings].sort((a, b) => a.entryIndex - b.entryIndex)) {
        const mod = mods.find(mod => mod.id === mapping.modId)!;
        const files = [mod.path, ...findChunkSiblingNames(mod.fileName, await filePromises.readdir(dirname(mod.path))).sort().map(name => join(dirname(mod.path), name))];
        const hashes = [];
        for (const file of files) hashes.push((await fingerprintFile(file)).sha256);
        result[mod.id] = createHash('sha256').update(JSON.stringify(hashes)).digest('hex');
    }
    return result;
}
async function mappedCanonicalMetadata(mods: Mod[], mappings: ProfileApplyMapping[]) {
    const metadata = new Map<string, NonNullable<ReturnType<typeof getModMetadata>>>();
    for (const mapping of mappings) {
        const mod = mods.find(mod => mod.id === mapping.modId)!;
        metadata.set(mod.metaKey, { ...getModMetadata(mod.metaKey), sha256: (await resolveVpkIdentity(mod.path)).sha256 });
    }
    return metadata;
}
export function compareProfileHud(deadlockPath: string, id: string) {
    return runExclusiveModMutation(async () => {
        const profile = loadProfiles().find(entry => entry.id === id);
        if (!profile) throw new Error('Profile not found');
        const mods = (await scanMods(deadlockPath)).filter(mod => !isLockerManaged(mod.metaKey));
        const { matches, preview, rank } = buildProfileApplyPlan(profile, mods, getModMetadata);
        const saved = mods.filter(mod => matches.get(mod.id)?.enabled).sort((a, b) => rank(a.id) - rank(b.id));
        const current = mods.filter(mod => mod.enabled && mod.mountOrder !== -1)
            .sort((a, b) => (a.mountOrder ?? 0) - (b.mountOrder ?? 0));
        const paths = [...new Set([...saved, ...current].map(mod => mod.path))];
        const changed = new Set(preview.issues.filter(issue => issue.status === 'changed').map(issue => issue.modId!));
        const result = compareHudWinners(saved, current, await parseVpkDirectoriesAsync(paths), changed);
        result.unresolved += preview.issues.filter(issue => issue.status !== 'changed').length;
        return result;
    });
}

export async function previewProfile(deadlockPath: string, profileId: string, mappings: ProfileApplyMapping[] = []): Promise<ProfileApplyPreview> {
    return runExclusiveModMutation(async () => {
    const profile = loadProfiles().find((entry) => entry.id === profileId);
    if (!profile) throw new Error(`Profile not found: ${profileId}`);
    const mods = (await scanMods(deadlockPath)).filter((mod) => !isLockerManaged(mod.metaKey));
    buildProfileApplyPlan(profile, mods, getModMetadata, mappings);
    const metadata = await mappedCanonicalMetadata(mods, mappings);
    return buildProfileApplyPlan(profile, mods, key => metadata.get(key) ?? getModMetadata(key), mappings, await mappedFileFingerprints(mods, mappings)).preview;
    });
}

export async function applyProfile(deadlockPath: string, profileId: string, reviewToken?: string, mappings: ProfileApplyMapping[] = []): Promise<ApplyProfileResult> {
    const profiles = loadProfiles();
    const profile = profiles.find(p => p.id === profileId);

    if (!profile) {
        throw new Error(`Profile not found: ${profileId}`);
    }
    let appliedProfile: Profile = profile;

    const profileStableCount = profile.mods.filter(
        (pm) =>
            typeof pm.gameBananaId === 'number' &&
            typeof pm.gameBananaFileId === 'number'
    ).length;
    console.log(
        `[profiles] apply '${profile.name}' (id=${profile.id}): ` +
        `${profile.mods.length} entries, ${profileStableCount} with stable ids`
    );

    // 1. Apply Mods (enable/disable state) as ONE atomic batch.
    //
    // The whole disable -> enable -> reorder sequence runs inside a single
    // runExclusiveModMutation, so it holds the mod-mutation queue for its full
    // duration. A Locker toggle (or a second apply) can no longer slip between
    // sub-steps, rename files, and invalidate the scan ids this apply is driving
    // off of - the interleave that used to throw "Mod not found" partway and drop
    // every remaining mod (#bugs: profile apply "dropped like 5 mods").
    //
    // A failed operation rolls the journaled batch back. renameWithRetry clears
    // transient locks; a genuinely stuck file must not leave a partial setup.
    let stableHits = 0;
    let hashHits = 0;
    let fileNameHits = 0;
    let unmatched = 0;
    let refusedCrossmatches = 0;
    let enabledCount = 0;
    let disabledCount = 0;
    let orphanedDisabledCount = 0;
    let unresolved: ProfileApplyEntry[] = [];

    await runExclusiveModMutation(async () => {
        const profile = loadProfiles().find(profile => profile.id === profileId);
        if (!profile) throw new Error('Profile is no longer available');
        appliedProfile = profile;
        // Resolve by archive id first, using vpkIndex for multi-VPK siblings.
        // FileName fallback is only for stable-id-less local mods.
        const currentMods = await scanMods(deadlockPath);
        const eligibleMods = currentMods.filter((mod) => !isLockerManaged(mod.metaKey));
        buildProfileApplyPlan(profile, eligibleMods, getModMetadata, mappings);
        const mappedMetadata = await mappedCanonicalMetadata(eligibleMods, mappings);
        const mappingFingerprints = await mappedFileFingerprints(eligibleMods, mappings);
        const plan = buildProfileApplyPlan(profile, eligibleMods, key => mappedMetadata.get(key) ?? getModMetadata(key), mappings, mappingFingerprints);
        assertProfileReview(plan.preview, reviewToken);
        unresolved = plan.preview.entries.filter((entry) => entry.enabled && !entry.modId);
        await syncRunningGameModSnapshotFromMods(currentMods);
        const resolveProfileMod = buildProfileModResolver(currentMods);

        // currentMod.id -> ProfileMod, when matched. Drives the enable/disable
        // loop and the reorder pass below.
        const profileModByCurrentId = plan.matches;
        const reorderEntries = [...plan.matches].map(([id, entry]) => {
            const manual = mappings.some(mapping => profile.mods[mapping.entryIndex] === entry);
            const selected = eligibleMods.find(mod => mod.id === id)!;
            return manual ? { ...toProfileMod(selected, entry.enabled), sha256: mappedMetadata.get(selected.metaKey)?.sha256, priority: entry.priority } : entry;
        });
        for (const profileMod of profile.mods) {
            const resolution = resolveProfileMod(profileMod);
            if (resolution.mod !== undefined && profileModByCurrentId.has(resolution.mod.id)) {
                if (resolution.via === 'stable') {
                    stableHits++;
                    console.log(
                        `[profiles] resolve stable: ${describeProfileMod(profileMod)} ` +
                        `-> ${resolution.mod.fileName}`
                    );
                } else if (resolution.via === 'hash') {
                    hashHits++;
                    console.log(
                        `[profiles] resolve hash: ${describeProfileMod(profileMod)} ` +
                        `-> ${resolution.mod.fileName}`
                    );
                } else {
                    fileNameHits++;
                    console.log(
                        `[profiles] resolve fileName (local-to-local): ` +
                        `${describeProfileMod(profileMod)} -> ${resolution.mod.fileName}`
                    );
                }
            } else if (resolution.via === 'refused-crossmatch') {
                refusedCrossmatches++;
                console.warn(
                    `[profiles] resolve refused: ${describeProfileMod(profileMod)} ` +
                    `would have cross-matched current mod ${resolution.candidateFileName} ` +
                    `(stable-id mismatch). Entry left unmatched to avoid enabling the wrong mod.`
                );
            } else {
                unmatched++;
                console.log(
                    `[profiles] resolve miss: ${describeProfileMod(profileMod)} ` +
                    `(mod not currently installed)`
                );
            }
        }

        console.log(
            `[profiles] resolution summary: ${stableHits} stable, ${hashHits} hash, ` +
            `${fileNameHits} fileName, ${refusedCrossmatches} refused, ${unmatched} unmatched`
        );

        assertCanMoveLoadedGameMods(currentMods.filter((mod) => {
            if (!mod.enabled || mod.mountOrder === -1 || isLockerManaged(mod.metaKey)) return false;
            const profileMod = profileModByCurrentId.get(mod.id);
            return !profileMod || !profileMod.enabled || profileMod.priority !== mod.priority;
        }));

        // Review the whole incoming selection before changing the current profile.
        for (const mod of currentMods) {
            if (profileModByCurrentId.get(mod.id)?.enabled) {
                await assertVpkSafety(mod.path, { name: getModMetadata(mod.metaKey)?.modName || mod.name });
            }
        }

        await captureProfileRecoveryUnlocked(deadlockPath, profile.name, currentMods);
        if (JSON.stringify(await mappedFileFingerprints(eligibleMods, mappings)) !== JSON.stringify(mappingFingerprints)) throw new Error('Mapped source changed after review');
        const journal = await createRecoveryJournal(deadlockPath, loadSettings().activeProfileId ?? null);
        try {
            await journalRecoveryMetadata(journal, currentMods.map(mod => mod.metaKey));
            await beginRecoveryMutation(journal);
            await withRecoveryMutationJournal(journal, async () => {
                for (const [key, metadata] of mappedMetadata) setModMetadata(key, { sha256: metadata.sha256 });
                // Once mutations start, the old marker no longer describes the disk if a later step fails.
                const pendingSettings = loadSettings();
                pendingSettings.activeProfileId = null;
                saveSettings(pendingSettings);

                // Two passes, disables BEFORE enables. The disabled library is uncapped now,
                // so a profile that swaps a large enabled set for a large disabled one could,
                // in a single interleaved pass, enable past the 99 active-slot ceiling before
                // freeing the slots it's about to vacate - throwing mid-apply and leaving a
                // half-applied profile. Freeing first guarantees every slot the profile needs
                // is available, and the enable pass can never exceed 99 (a profile holds at
                // most 99 enabled mods). The two passes act on disjoint sets of currentMods
                // (was-enabled vs was-disabled), so the snapshot ids stay valid across both.
                for (const mod of currentMods) {
                    if (!mod.enabled || mod.mountOrder === -1) continue;
                    // Locker-managed VPKs (hero cards + ability sounds) aren't part of any
                    // profile: they're hidden, auto-pinned, and owned by the Locker. Never
                    // disable them on a profile switch, or applied cosmetics would silently
                    // stop loading. They get re-pinned to the front after the reorder pass.
                    if (isLockerManaged(mod.metaKey)) continue;
                    const profileMod = profileModByCurrentId.get(mod.id);
                    if (profileMod && profileMod.enabled) continue; // keep it enabled
                    try {
                        await disableModUnlocked(deadlockPath, mod.id);
                    } catch (err) {
                        throw new Error(`disable ${mod.fileName}: ${String(err)}`, { cause: err });
                    }
                    if (profileMod) {
                        console.log(`[profiles] toggle disable: ${mod.fileName}`);
                        disabledCount++;
                    } else {
                        console.log(`[profiles] toggle disable (not in profile): ${mod.fileName}`);
                        orphanedDisabledCount++;
                    }
                }
                for (const mod of currentMods) {
                    if (mod.enabled) continue;
                    const profileMod = profileModByCurrentId.get(mod.id);
                    if (!profileMod || !profileMod.enabled) continue;
                    console.log(`[profiles] toggle enable: ${mod.fileName}`);
                    try {
                        await enableModUnlocked(deadlockPath, mod.id);
                        enabledCount++;
                    } catch (err) {
                        throw new Error(`enable ${mod.fileName}: ${String(err)}`, { cause: err });
                    }
                }
                console.log(
                    `[profiles] toggle summary: ${enabledCount} enabled, ${disabledCount} disabled, ` +
                    `${orphanedDisabledCount} disabled-not-in-profile`
                );

                // 1b. Apply priority order in a single two-phase pass via reorderMods.
                // The previous implementation called setModPriority per mod and swallowed
                // "Priority X is already in use" errors. Common when switching between
                // profiles, since the OTHER profile's mods still occupy the target slots
                // until later iterations move them. reorderMods stages every rename via
                // a tmp prefix first, so transient mid-loop collisions can't happen.
                //
                // Re-resolve after enable/disable: enableMod assigns a fresh pakNN slot and
                // disableMod renames to a free-form name, so the previous resolver's
                // id-to-mod (and fileName) mapping is stale.
                const refreshedMods = await scanMods(deadlockPath);
                const resolveAgainstRefreshed = buildProfileModResolver(refreshedMods);
                const orderedIds: string[] = [];
                const seen = new Set<string>();
                let reorderSkippedDisabled = 0;
                let reorderSkippedUnmatched = 0;
                // Saves before 1.31.5 stored per-folder pakNN numbers, which repeat once
                // mods overflow into addons1+. Those saves list mods in load order.
                const legacyPriorities = new Set(reorderEntries.map((pm) => pm.priority)).size < reorderEntries.length;
                const savedOrder = legacyPriorities ? reorderEntries : [...reorderEntries].sort((a, b) => a.priority - b.priority);
                for (const pm of savedOrder) {
                    if (!pm.enabled) continue;
                    const resolution = resolveAgainstRefreshed(pm);
                    if (resolution.mod === undefined) {
                        reorderSkippedUnmatched++;
                        continue;
                    }
                    if (!resolution.mod.enabled || resolution.mod.mountOrder === -1) {
                        reorderSkippedDisabled++;
                        continue;
                    }
                    if (seen.has(resolution.mod.id)) continue;
                    seen.add(resolution.mod.id);
                    orderedIds.push(resolution.mod.id);
                }
                if (orderedIds.length > 0) {
                    console.log(
                        `[profiles] reorder: ${orderedIds.length} mods laid out densely across addon folders ` +
                        `(skipped ${reorderSkippedUnmatched} unmatched, ${reorderSkippedDisabled} disabled)`
                    );
                    await reorderModsUnlocked(deadlockPath, orderedIds);
                } else {
                    console.log(`[profiles] reorder: nothing to reorder`);
                }


                // Re-assert the Locker-managed VPKs at the front: the profile reorder only
                // sequences the profile's own mods (managed VPKs are excluded), so pin them
                // back to pak01.. so applied cards/sounds keep winning every collision.
                const finalMods = (await scanMods(deadlockPath)).filter(mod => mod.enabled && mod.mountOrder !== -1).sort((a, b) => a.priority - b.priority);
                const lockerRank = (mod: typeof finalMods[number]): number => {
                    const meta = getModMetadata(mod.metaKey);
                    return meta?.lockerCosmetics ? 0 : meta?.lockerSounds ? 1 : 2;
                };
                const managed = finalMods.filter(mod => isLockerManaged(mod.metaKey)).sort((a, b) => lockerRank(a) - lockerRank(b));
                if (managed.length && !managed.every((mod, index) => finalMods[index]?.id === mod.id)) {
                    await reorderModsUnlocked(deadlockPath, [...managed, ...finalMods.filter(mod => !isLockerManaged(mod.metaKey))].map(mod => mod.id));
                }

                // 2. Apply Autoexec & Crosshair
                const currentAutoexec = readAutoexec(deadlockPath);

                // Update commands if present in profile
                if (profile.autoexecCommands) {
                    currentAutoexec.commands = profile.autoexecCommands;
                }

                // Update crosshair if present in profile
                if (profile.crosshair) {
                    currentAutoexec.crosshair = generateCrosshairCommands(profile.crosshair);
                }

                await journalRecoveryPaths(journal, [{ path: getAutoexecPath(deadlockPath), hash: createHash('sha256').update(buildAutoexec(currentAutoexec)).digest('hex') }]);
                writeAutoexec(deadlockPath, currentAutoexec);
                const settings = loadSettings();
                settings.activeProfileId = unresolved.length === 0 && mappings.length === 0 ? profileId : null;
                saveSettings(settings);
            });
            await clearRecoveryJournal();
        } catch (error) {
            try { await recoverInterruptedUnlocked(deadlockPath); }
            catch (rollback) {
                throw new Error(`Profile apply failed: ${String(error)}; rollback incomplete: ${String(rollback)}`, {
                    cause: rollback,
                });
            }
            throw new Error(`Profile apply failed and previous state was restored: ${String(error)}`, { cause: error });
        }
    }, { healPath: deadlockPath });

    console.log(`[profiles] apply '${profile.name}' complete`);
    return { profile: appliedProfile, failures: [], unresolved };
}

/**
 * Delete a profile
 */
export function deleteProfile(profileId: string): void {
    const profiles = loadProfiles();
    const filtered = profiles.filter(p => p.id !== profileId);

    if (filtered.length === profiles.length) {
        throw new Error(`Profile not found: ${profileId}`);
    }

    saveProfiles(filtered);
}

/**
 * Save the order profiles are listed in. profiles.json is an array, and every
 * list of profiles in the app shows it as stored.
 */
export function reorderProfiles(orderedIds: readonly string[]): Profile[] {
    const profiles = applyProfileOrder(loadProfiles(), orderedIds);
    saveProfiles(profiles);
    return profiles;
}

/**
 * Rename a profile
 */
export function renameProfile(profileId: string, newName: string): Profile {
    const profiles = loadProfiles();
    const index = profiles.findIndex(p => p.id === profileId);

    if (index === -1) {
        throw new Error(`Profile not found: ${profileId}`);
    }

    profiles[index].name = newName;
    profiles[index].updatedAt = new Date().toISOString();

    saveProfiles(profiles);
    return profiles[index];
}

export function updateProfileNotes(profileId: string, notes: string): Profile {
    if (typeof notes !== 'string' || notes.length > 2000) {
        throw new Error('Invalid profile notes');
    }
    const profiles = loadProfiles();
    const profile = profiles.find(item => item.id === profileId);
    if (!profile) throw new Error(`Profile not found: ${profileId}`);

    if (notes.trim()) profile.notes = notes.trim();
    else delete profile.notes;
    saveProfiles(profiles);
    return profile;
}

/**
 * Remove the crosshair from a profile without touching its mods or autoexec.
 * updateProfile() re-scans the live mod state, so it can't be used to just drop
 * the crosshair. This is the targeted "forget the crosshair on this profile" op.
 */
export function removeProfileCrosshair(profileId: string): Profile {
    const profiles = loadProfiles();
    const index = profiles.findIndex(p => p.id === profileId);

    if (index === -1) {
        throw new Error(`Profile not found: ${profileId}`);
    }

    profiles[index].crosshair = undefined;
    profiles[index].updatedAt = new Date().toISOString();

    saveProfiles(profiles);
    return profiles[index];
}
