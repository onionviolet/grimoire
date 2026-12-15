import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useScrollRestore } from '../lib/useScrollRestore';
import { stagedTray } from '../lib/foundryDrafts';
import { useFoundryDraft } from '../lib/useFoundryDraft';
import { skinEditLinkSchema } from '../lib/skinEditSchema';
import { movementFxLinkSchema } from '../lib/movementFx';
import { getFoundryHeroNeighbors, orderFoundryHeroes } from '../lib/foundryHeroNavigation';
import {
  Hammer,
  Library,
  Volume2,
  Globe,
  Image as ImageIcon,
  Images,
  ShoppingBag,
  Palette,
  ArrowLeft,
  ListChecks,
  Flag,
  Box,
  PackageCheck,
  Sparkles,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { EmptyState, PageHeader, PageLayout } from '../components/common/PageComponents';
import { canonicalHeroName } from '../lib/lockerUtils';
import Tx from '../components/translation/Tx';
import { useAppStore } from '../stores/appStore';
import { foundryForge, foundryForgeInstall, foundryHeroes, foundryScanNonStandard, foundryWarmCache } from '../lib/api';
import { showToast } from '../stores/toastStore';
import type { HeroInfo } from '../types/foundry';
import LibraryBrowse from '../components/foundry/LibraryBrowse';
import ModelBrowse from '../components/foundry/ModelBrowse';
import AssetBrowse from '../components/foundry/AssetBrowse';
import PortraitBrowse from '../components/foundry/PortraitBrowse';
import SoundBrowse from '../components/foundry/SoundBrowse';
import GlobalSoundBrowse from '../components/foundry/GlobalSoundBrowse';
import TextureBrowse from '../components/foundry/TextureBrowse';
import RecolorTool from '../components/foundry/RecolorTool';
import FoundryHeroGrid from '../components/foundry/FoundryHeroGrid';
import HeroWorkshop from '../components/foundry/HeroWorkshop';
import FoundryBuildTray from '../components/foundry/FoundryBuildTray';
import MyChanges from '../components/foundry/MyChanges';
import NonStandardReportView from '../components/foundry/NonStandardReport';
import StockVfxTool from '../components/foundry/StockVfxTool';
import ModPackageTool from '../components/foundry/ModPackageTool';
import type { FoundryChangeFilter } from '../components/foundry/changeList';
import { isStagedSoundEdit, type FoundryStagedEdit } from '../components/foundry/buildTray';
import { replaceSoundSourcePaths } from '../components/foundry/soundRebuildSources';

// Sub-tools shown in the left rail of the Catalog (tool-first) mode. Library /
// Sound / Global sounds / Texture / Recolor are live; Items rides the Library
// grid for now. Sound is hero-scoped (`soundevents/hero/` + VO); Global covers
// everything else the game plays (UI, music, ambience, NPCs, shop items).
const SUBTOOLS = [
  { id: 'library', icon: Library, labelKey: 'foundry.subtools.library', enabled: true },
  { id: 'assets', icon: Box, labelKey: 'foundry.subtools.assets', enabled: true },
  { id: 'models', icon: Box, labelKey: 'foundry.subtools.models', enabled: true },
  { id: 'sound', icon: Volume2, labelKey: 'foundry.subtools.sound', enabled: true },
  { id: 'myChanges', icon: ListChecks, labelKey: 'foundry.subtools.myChanges', enabled: true },
  { id: 'globalSound', icon: Globe, labelKey: 'foundry.subtools.globalSound', enabled: true },
  { id: 'texture', icon: ImageIcon, labelKey: 'foundry.subtools.texture', enabled: true },
  { id: 'portraits', icon: Images, labelKey: 'foundry.subtools.portraits', enabled: true },
  { id: 'items', icon: ShoppingBag, labelKey: 'foundry.subtools.items', enabled: true },
  { id: 'recolor', icon: Palette, labelKey: 'foundry.subtools.recolor', enabled: true },
  { id: 'stockVfx', icon: Sparkles, labelKey: 'foundry.subtools.stockVfx', enabled: true },
  { id: 'packageReview', icon: PackageCheck, labelKey: 'foundry.subtools.packageReview', enabled: true },
] as const;

type SubtoolId = (typeof SUBTOOLS)[number]['id'];
const SUBTOOL_IDS = SUBTOOLS.map((tool) => tool.id) as [SubtoolId, ...SubtoolId[]];
type Mode = 'heroes' | 'catalog';

/** Where "make a new one" lands for the shelf the user is looking at. The
 *  Library grid covers portraits and ability icons; Items and Texture have
 *  their own sub-tools. Sounds default to the hero browser, which is the one
 *  that can also reach global events. */
function subtoolForChangeFilter(filter: FoundryChangeFilter): SubtoolId {
  switch (filter) {
    case 'sound':
      return 'sound';
    case 'item-icon':
      return 'items';
    case 'other':
      return 'texture';
    case 'hero-image':
      return 'portraits';
    case 'ability-icon':
      return 'library';
    default:
      return 'library';
  }
}

export default function Foundry() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  // A Locker "edit this skin" link and a Mechanics link arrive as router state.
  const linkState: unknown = location.state;
  const skinLink = skinEditLinkSchema.safeParse(linkState);
  const movementLink = movementFxLinkSchema.safeParse(linkState);
  const settings = useAppStore((s) => s.settings);
  const hasGamePath = Boolean(settings?.deadlockPath || (settings?.devMode && settings?.devDeadlockPath));

  // Hero-first is the primary Foundry experience: pick a hero, edit everything.
  // The Catalog (tool-first) mode keeps the original asset-browse rail.
  // Remembered across visits, so leaving Foundry and coming back returns to
  // the same hero and tool.
  const [mode, setMode] = useFoundryDraft<Mode>('page:mode', z.enum(['heroes', 'catalog']), 'heroes');
  const [selectedCode, setSelectedCode] = useFoundryDraft('page:hero', z.string().max(100).nullable(), null);
  const [active, setActive] = useFoundryDraft<SubtoolId>('page:tool', z.enum(SUBTOOL_IDS), 'library');
  const [heroQuery, setHeroQuery] = useFoundryDraft('page:query', z.string().max(512), '');
  const [heroes, setHeroes] = useState<HeroInfo[]>([]);
  const [nonStandardReport, setNonStandardReport] = useState<import('../types/foundry').NonStandardReport | null>(null);
  const [scanningNonStandard, setScanningNonStandard] = useState(false);
  const [stagedEdits, setStagedEdits] = useFoundryDraft<FoundryStagedEdit[]>('tray:edits', stagedTray, []);
  const [outputName, setOutputName] = useFoundryDraft('tray:name', z.string(), '');
  const stageEdit = useCallback((edit: FoundryStagedEdit) => setStagedEdits((current) => [
    ...current.filter((item) => item.id !== edit.id),
    { ...edit, precedence: Math.max(-1, ...current.map((item) => item.precedence)) + 1 },
  ]), [setStagedEdits]);
  const clearBuiltEdits = useCallback((request: import('../types/foundry').FoundryForgeRequest) => {
    const built = new Map(request.edits.map((edit) => [edit.id, edit.precedence]));
    setStagedEdits((current) => current.filter((edit) => built.get(edit.id) !== edit.precedence));
  }, [setStagedEdits]);
  const relinkSoundPaths = useCallback((paths: Map<string, string>) => setStagedEdits((current) => current.map((edit) =>
    isStagedSoundEdit(edit) ? { ...edit, request: replaceSoundSourcePaths(edit.request, paths) } : edit)), [setStagedEdits]);
  const removeEdit = useCallback((id: string) => setStagedEdits((current) => current.filter((item) => item.id !== id)), [setStagedEdits]);
  // Cancelling the native save dialog is a normal outcome, not an error: main
  // reports { exported: false } and has already removed its own build temp, so
  // the only correct renderer response is to keep every staged edit exactly as
  // it was and say so. Clearing the tray is reserved for a real export.
  const forge = useCallback(async (request: import('../types/foundry').FoundryForgeRequest) => {
    const result = await foundryForge(request);
    if (result.exported) {
      clearBuiltEdits(request);
      showToast(t('foundry.buildTray.exported', 'Exported {{path}}', { path: result.path }), { tone: 'success', duration: 6000 });
    } else {
      showToast(t('foundry.buildTray.cancelled', 'Nothing was exported. Your staged edits are still here.'), { tone: 'info', duration: 6000 });
    }
  }, [clearBuiltEdits, t]);

  // The other output for the same reviewed build: it becomes a tracked mod, so
  // it keeps its provenance and shows up in My changes. Unlike export there is
  // no dialog to cancel, so a success always clears the tray.
  const install = useCallback(async (request: import('../types/foundry').FoundryForgeRequest) => {
    await foundryForgeInstall(request);
    await useAppStore.getState().loadMods({ silent: true });
    clearBuiltEdits(request);
    showToast(t('foundry.buildTray.installed', 'Installed "{{name}}". Find it in My changes.', { name: request.name }), { tone: 'success', duration: 6000 });
  }, [clearBuiltEdits, t]);
  const scanNonStandard = useCallback(async () => {
    setScanningNonStandard(true);
    try {
      setNonStandardReport(await foundryScanNonStandard());
    } catch (error) {
      showToast(t('foundry.nonStandard.failed', 'Couldn’t scan non-standard files: {{error}}', { error: error instanceof Error ? error.message : String(error) }), { tone: 'error', duration: 7000 });
    } finally {
      setScanningNonStandard(false);
    }
  }, [t]);

  // Roster (codename -> name) loads once; warm the catalog cache opportunistically
  // so the Sound tool opens without the cold voice-line rescan.
  useEffect(() => {
    if (!hasGamePath) return;
    let cancelled = false;
    foundryHeroes()
      .then((roster) => {
        if (!cancelled) setHeroes(roster);
      })
      .catch(() => {
        /* roster failure is non-fatal: labels fall back to the codename */
      });
    void foundryWarmCache();
    return () => {
      cancelled = true;
    };
  }, [hasGamePath]);

  // `/foundry?hero=<display name>` opens that hero's workshop: the Locker links
  // here by name because it only knows GameBanana category names, not the
  // catalog codenames. This is derived from the URL rather than copied into
  // state, so the link is the single source of truth while it is present and
  // there is no render cascade to resolve it. Resolution waits for the roster,
  // and an unknown name leaves the user on the hero grid rather than opening
  // the wrong workshop. Backing out clears the query (see `leaveWorkshop`).
  const linkedHero = useMemo(() => {
    const wanted = new URLSearchParams(location.search).get('hero');
    if (!wanted || !heroes.length) return null;
    const canonical = canonicalHeroName(wanted);
    return heroes.find((hero) => canonicalHeroName(hero.name) === canonical) ?? null;
  }, [heroes, location.search]);
  // `/foundry?tool=<subtool>` opens the catalog rail on that tool. The hero
  // workshop rail has no home for the non-hero tools (Global sounds most of
  // all), so the Sound Locker's Global shelf links here by tool id the same way
  // the Locker links here by hero. Derived from the URL for the same reason
  // `linkedHero` is: the link stays the single source of truth while it is
  // present, and picking another tool clears the query rather than fighting it.
  const linkedTool = useMemo(() => {
    const wanted = new URLSearchParams(location.search).get('tool');
    return SUBTOOLS.find((entry) => entry.id === wanted)?.id ?? null;
  }, [location.search]);
  // The link carries the catalog engine's own coarse category
  // (`globalSoundFoundryCategory`'s output domain: ui/music/ambience/npc/item/
  // gameplay/voice/other), translated here into the rail's shared vocabulary
  // term (`RailTerm`/`SoundTerm`) that GlobalSoundBrowse's initialCategory
  // expects. `other` becomes `catalogOther`; everything else is already
  // spelled the same in both vocabularies.
  const linkedGlobalSoundCategory = useMemo(() => {
    const category = new URLSearchParams(location.search).get('category');
    return category === 'ui' || category === 'music' || category === 'ambience' || category === 'npc' ||
      category === 'item' || category === 'gameplay' || category === 'voice' || category === 'other'
      ? category === 'other' ? 'catalogOther' : category
      : 'all';
  }, [location.search]);
  const clearLinkedTool = useCallback(() => {
    if (linkedTool) navigate('/foundry', { replace: true });
  }, [linkedTool, navigate]);

  const skinLinkedHero = skinLink.success ? heroes.find((hero) => hero.name === skinLink.data.heroName) : undefined;
  const selectedHero = heroes.find((hero) => hero.codename === selectedCode);
  // A link always wins over the remembered hero, or a stale draft would open
  // the wrong workshop. A Mechanics link with no hero opens the first one.
  const workshopHero =
    skinLinkedHero ?? linkedHero ?? selectedHero ?? (movementLink.success ? heroes[0] : undefined);
  const hasHeroLink = Boolean(skinLinkedHero || linkedHero || movementLink.success);
  const activeTool: SubtoolId = linkedTool ?? active;
  const toolScrollRef = useScrollRestore<HTMLDivElement>(`foundry:${activeTool}`, [activeTool]);
  const activeMode: Mode = hasHeroLink ? 'heroes' : linkedTool ? 'catalog' : mode;
  const clearHeroLink = useCallback(() => {
    if (hasHeroLink) navigate('/foundry', { replace: true, state: null });
  }, [hasHeroLink, navigate]);
  const pickHero = useCallback((hero: HeroInfo) => {
    setSelectedCode(hero.codename);
    clearHeroLink();
  }, [setSelectedCode, clearHeroLink]);
  const leaveWorkshop = useCallback(() => {
    setSelectedCode(null);
    setMode('heroes');
    clearHeroLink();
  }, [setSelectedCode, setMode, clearHeroLink]);
  const orderedHeroes = useMemo(() => orderFoundryHeroes(heroes, heroQuery), [heroes, heroQuery]);
  const neighbors = getFoundryHeroNeighbors(orderedHeroes, workshopHero?.codename ?? '');

  const heroNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of heroes) map.set(h.codename, h.name);
    return map;
  }, [heroes]);

  // No game path: same gate regardless of mode.
  if (!hasGamePath) {
    return (
      <PageLayout>
        <PageHeader
          title={<Tx k="foundry.header.title" fallback="Door Stuck" />}
          description={
            <Tx
              k="foundry.header.description"
              fallback="Browse the game's own asset catalog, built offline from your installed files."
            />
          }
        />
        <EmptyState
          icon={Hammer}
          title={<Tx k="foundry.empty.noPath.title" fallback="Set your Deadlock path" />}
          description={
            <Tx
              k="foundry.empty.noPath.description"
              fallback="Foundry reads the asset catalog from your installed game. Set the Deadlock path in Settings to get started."
            />
          }
        />
      </PageLayout>
    );
  }

  // Hero workshop: full-bleed, no page chrome (mirrors the Locker hero view).
  if (activeMode === 'heroes' && workshopHero) {
    return (
      <HeroWorkshop
        // A new link remounts the workshop so it opens on what the link names.
        key={skinLink.success || movementLink.success ? location.key : 'workshop'}
        hero={workshopHero}
        previous={neighbors.previous}
        next={neighbors.next}
        onNavigate={pickHero}
        skinSources={skinLink.success && skinLink.data.heroName === workshopHero.name ? skinLink.data.skinSources : undefined}
        heroNames={heroNames}
        // Only meaningful alongside `?hero=`: a deep link opens a specific
        // hero's workshop on a specific section (the Locker links portraits).
        // A Mechanics link from Installed opens on Mechanics.
        initialSection={movementLink.success ? 'mechanics' : new URLSearchParams(location.search).get('section') ?? undefined}
        // The Locker links a specific portrait family, not just the section.
        initialFamilyKey={new URLSearchParams(location.search).get('family') ?? undefined}
        onBack={leaveWorkshop}
        stagedEdits={stagedEdits}
        onStage={stageEdit}
        onRemoveStagedEdit={removeEdit}
        onRelinkSoundPaths={relinkSoundPaths}
        outputName={outputName}
        onOutputNameChange={setOutputName}
        onForge={forge}
        onInstall={install}
      />
    );
  }

  // Hero roster landing.
  if (activeMode === 'heroes') {
    return (
      <PageLayout>
        <PageHeader
          title={<Tx k="foundry.header.title" fallback="Door Stuck" />}
          description={
            <Tx
              k="foundry.heroes.subtitle"
              fallback="Pick a hero to edit their look, abilities, voice, and icons."
            />
          }
          action={
            // Global sounds is not hero-scoped, so the workshop rail has no home
            // for it and it was reachable only by knowing to open the catalog
            // first. Surface it here as its own jump-in.
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void scanNonStandard()}
                disabled={scanningNonStandard}
                className="flex items-center gap-2 rounded-sm border border-border bg-bg-tertiary px-3 py-1.5 text-sm text-text-secondary transition-colors hover:text-text-primary disabled:cursor-wait disabled:opacity-60 cursor-pointer"
              >
                <Flag size={15} />
                {scanningNonStandard
                  ? t('foundry.nonStandard.scanning', 'Scanning files…')
                  : <Tx k="foundry.nonStandard.action" fallback="Flag non-standard files" />}
              </button>
              {settings?.forkGlobalSounds !== false && (
                <button
                  type="button"
                  onClick={() => {
                    setActive('globalSound');
                    setMode('catalog');
                  }}
                  className="flex items-center gap-2 rounded-sm border border-border bg-bg-tertiary px-3 py-1.5 text-sm text-text-secondary transition-colors hover:text-text-primary cursor-pointer"
                >
                  <Globe size={15} />
                  <Tx k="foundry.subtools.globalSound" fallback="Global sounds" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setMode('catalog')}
                className="flex items-center gap-2 rounded-sm border border-border bg-bg-tertiary px-3 py-1.5 text-sm text-text-secondary transition-colors hover:text-text-primary cursor-pointer"
              >
                <Library size={15} />
                <Tx k="foundry.browseCatalog" fallback="Browse full catalog" />
              </button>
            </div>
          }
        />
        <FoundryHeroGrid heroes={heroes} onPick={pickHero} query={heroQuery} onQueryChange={setHeroQuery} />
        {nonStandardReport && <NonStandardReportView report={nonStandardReport} />}
      </PageLayout>
    );
  }

  // Catalog (tool-first) mode: the original asset-browse rail.
  const hideEmptyTray = activeTool === 'models' || activeTool === 'stockVfx' || activeTool === 'packageReview';
  return (
    <div className="flex h-full">
      <aside className="flex w-44 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border bg-bg-secondary/40 p-3">
        <button
          type="button"
          onClick={() => {
            clearLinkedTool();
            setMode('heroes');
          }}
          className="mb-1 flex items-center gap-2 rounded-sm px-2.5 py-2 text-sm text-text-secondary transition-colors hover:bg-bg-tertiary hover:text-text-primary cursor-pointer"
        >
          <ArrowLeft size={15} />
          <Tx k="foundry.backToHeroes" fallback="Heroes" />
        </button>
        <span className="px-2 pb-1 text-2xs font-semibold text-text-secondary/70">
          <Tx k="foundry.subtools.heading" fallback="Workshop" />
        </span>
        {SUBTOOLS.filter(
          // Fork flag: hide the Global sounds tool when switched off, so this
          // build can be compared against stock behaviour without rebuilding.
          (tool) => tool.id !== 'globalSound' || settings?.forkGlobalSounds !== false
        ).map((tool) => {
          const Icon = tool.icon;
          const isActive = activeTool === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              disabled={!tool.enabled}
              onClick={() => {
                if (!tool.enabled) return;
                clearLinkedTool();
                setActive(tool.id);
              }}
              className={`flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm transition-colors ${
                isActive
                  ? 'bg-accent/10 font-medium text-accent'
                  : tool.enabled
                    ? 'text-text-secondary hover:bg-bg-tertiary hover:text-text-primary'
                    : 'cursor-default text-text-secondary/50'
              }`}
            >
              <Icon size={16} />
              <span className="flex-1 text-left"><Tx k={tool.labelKey} fallback={tool.id} /></span>
              {!tool.enabled && (
                <span className="text-2xs text-text-secondary/40">
                  <Tx k="foundry.subtools.soon" fallback="soon" />
                </span>
              )}
            </button>
          );
        })}
      </aside>

      {/* The tool pane owns its scroll, keyed per tool, so switching away
          from a long catalog and back returns to where you were reading.
          Layout's shared container is keyed by route and remounts. */}
      <div ref={toolScrollRef} className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <PageLayout>
          <PageHeader
            title={<Tx k="foundry.header.title" fallback="Door Stuck" />}
            description={
              <Tx
                k="foundry.header.description"
                fallback="Browse the game's own asset catalog, built offline from your installed files."
              />
            }
          />

          {activeTool === 'assets' ? (
            <AssetBrowse />
          ) : activeTool === 'models' ? (
            <ModelBrowse onStage={stageEdit} />
          ) : activeTool === 'sound' ? (
            <SoundBrowse heroes={heroes} heroNames={heroNames} hero={null} onStage={stageEdit} />
          ) : activeTool === 'myChanges' ? (
            <MyChanges
              onAddNew={(filter) => {
                clearLinkedTool();
                setActive(subtoolForChangeFilter(filter));
              }}
            />
          ) : activeTool === 'globalSound' && settings?.forkGlobalSounds !== false ? (
            <GlobalSoundBrowse hero={null} initialCategory={linkedGlobalSoundCategory} onStage={stageEdit} />
          ) : activeTool === 'texture' ? (
            <TextureBrowse heroes={heroes} heroNames={heroNames} hero={null} onStage={stageEdit} />
          ) : activeTool === 'portraits' ? (
            <PortraitBrowse heroNames={heroNames} hero={null} onStage={stageEdit} />
          ) : activeTool === 'recolor' ? (
            <RecolorTool heroes={heroes} onStage={stageEdit} stagedEdits={stagedEdits} />
          ) : activeTool === 'stockVfx' ? (
            <StockVfxTool />
          ) : activeTool === 'packageReview' ? (
            <ModPackageTool />
          ) : activeTool === 'items' ? (
            <LibraryBrowse heroNames={heroNames} initialCategory="item-icon" hero={null} onStage={stageEdit} />
          ) : (
            <LibraryBrowse heroNames={heroNames} hero={null} onStage={stageEdit} />
          )}
        </PageLayout>
      </div>
      {activeTool !== 'assets' && (!hideEmptyTray || stagedEdits.length > 0) && <FoundryBuildTray edits={stagedEdits} onLoadEdits={setStagedEdits} outputName={outputName} onOutputNameChange={setOutputName} onForge={forge} onInstall={install} onRemove={removeEdit} onRelinkSoundPaths={relinkSoundPaths} />}
    </div>
  );
}
