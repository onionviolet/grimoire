# Changelog

All notable changes to this project are documented here. Format is loosely based on [Keep a Changelog](https://keepachangelog.com/), and the project adheres to semantic versioning.

## [1.36.70] - 2026-12-26

### Mods and outfits
- Queue mod switches while Deadlock is running and review them after the game closes.
- Edit saved outfits in Model Forge and preview accessories together before applying changes.

### Customization
- Search performance presets by value or note, preview changes and restore saved local settings.
- Choose a local wallpaper and adjust its blur, opacity and shading.
- Audition sound loops and export mixes built from installed replacements.

Upstream reference: 1.36.0 (13194dbd). This fork includes selected changes from that release.

Close Deadlock and Grimoire before running the Windows installer.

## [1.36.69] - 2026-12-21

### Speed
- The first start after an update no longer freezes while the ad blocker is prepared. Grimoire prepares it when you open the Browser page, and no site loads there until it is ready.
- The check before launching Deadlock no longer freezes Grimoire for over a second each time. The first check after starting can still pause briefly.

### AI integration
- The local MCP server starts again when Windows has reserved its saved port. It moves to a new port and keeps the same access key. If it moved, copy the client config from Settings into your AI app again.

Close Deadlock and Grimoire before running the Windows installer.

## [1.36.68] - 2026-12-21

### Speed
- Large libraries load much faster. On a test library of 1,000 mods, the mod list and the conflict check run about 30 times faster, and Grimoire starts in under half the time.
- Overlap opens quickly even with hundreds of overlapping mods.
- Turning a mod on or off takes about a third of the time in a large library.
- Refreshing the mod catalog does its slow disk work in the background.

### Downloads and updates
- A download that GameBanana slows down reconnects and continues where it stopped.
- The portable Windows version links to the new download instead of installing an update it would lose.
- Checking for new ad-blocking lists no longer fails when GitHub's hourly request limit is used up.

### Installed and Browse
- Importing a newer version of a local mod can replace the old one. It keeps the load order, tags and on or off state.
- The Outdated warning follows the last upload, so editing a mod's page no longer hides it.

### Locker and profiles
- Shuffle brings back every file a skin had on, not only one.
- Drag profiles to reorder them.

### Game settings
- Performance presets have a "Keep distant objects detailed" switch.
- Grimoire no longer says a game update removed your performance config when you edited the file yourself.

### Discover
- Search profiles, or filter by hero and tags. There is a new Trending tab.
- Sign in with Discord or Steam, and link both to one account.
- Grimoire checks for new profiles once at startup instead of every two minutes.

Close Deadlock and Grimoire before running the Windows installer.

## [1.36.67] - 2026-12-17

### Browse and Installed
- Switch Browse and Installed to a dense, sortable table.
- Search understands `by:`, `hero:`, `type:`, `is:`, `likes:` and dates. A hero's name also finds skins filed under that hero, and a misspelling is corrected and shown.
- Filter Browse to mods removed from GameBanana. They are labelled and offer no download.
- Mod details show the author's permissions, for information only.
- Resume or remove unfinished downloads one at a time or all at once.

### Launch and diagnostics
- Launch review now reads packs that ship plain-text layouts, such as Deadlock Utils, which were wrongly blocked before.
- Launch review checks mods again after a launch shuffle or a Launch Vanilla restore brings them back.
- A mod the engine cannot read counts as unverified, not clear.
- When a mod's HUD script fails, Grimoire names the mod and labels the error in crash history. The game kept running, so it is never treated as a crash.
- Issues offers the game's own skeleton when a skin ships an outdated one, with a backup.

### Game settings
- Settings the installed Deadlock no longer has move to "Not in this game version". You can still remove a line Grimoire wrote for one.
- Grimoire no longer overwrites launch options you changed in Steam. Use Steam's options copies them into Grimoire.
- Downloads made of loose .cfg files install turned off. Config shows every line before you turn one on.
- Choose which graphics card draws the 3D previews.

### Locker and Foundry
- Locker hero pages show every hero along the bottom, with a hide button.
- An unfinished sound swap in Foundry is kept when you leave the page.

Close Deadlock and Grimoire before running the Windows installer.

## [1.36.2] - 2026-12-16

- Refresh Installed after adding or changing mods with another tool.
- Play sounds from installed mods or local audio files, even when a GameBanana preview is gone.
- Enable AI integration (MCP) in Experimental Features to inspect mods, conflicts, crashes and recent errors. Review proposed repairs in Grimoire before applying them. Grimoire keeps a backup of the original mod.

Close Deadlock and Grimoire before running the Windows installer.

## [1.36.1] - 2026-12-16

This fork release brings together the changes since v1.28.2. Start in **Installed → Check file winners** to see which packages supply the files Deadlock is expected to load.

### Launch and recovery
- Moving a mod to Global preserves a Global-only setup. Fix Configuration previews the folders and packages it would activate.
- Launch review catches missing HUD dependencies and stale game paths. One-launch trials check the selected file, restore the previous setup on exit and let you keep the tested version.
- Launch Vanilla temporarily parks managed mods and Locker packages. Game settings and launch options still apply.
- Compare your setup with the last one you marked working. Record crashes separately at startup, during play or while quitting.

### Profiles, Saved and Foundry
- Review profile changes, map missing files and return to a previous version after updating a profile.
- Organize installed mods in lists. Saved keeps named shortlists, opens the bookmarked file and supports keyboard navigation on smaller screens.
- Save a Foundry build, visit Overlap and return with the output name, staged edits and selection intact. Preview sound replacements and review packages before installing.

### Upgrading
Close Grimoire and Deadlock before updating. On Windows, use Setup for an existing installation or Portable for a portable copy. On Linux, use your existing package format. On Apple Silicon, replace the app manually. Check your game path and active profile on first launch.

### Known issue
Deadlock has crashed while quitting on Windows after reaching the menu. The cause is still under investigation.

## [1.35.2] - Unpublished candidate

This fork release incorporates Grimoire upstream v1.35.1 and subsequent fixes
on its main branch. It also brings the fork's work since v1.28.2 into one release.

- **Installed, Browse and downloads.** Browse Mods, Sounds and WIPs together,
  filter by hero or category, and pick the file you want at install or update.
  See when a GameBanana source disappears while keeping the installed mod.
  Restore a waiting download removed by mistake, resume interrupted downloads,
  and review which cached archives can be cleaned up.
- **Profiles and Recovery.** Review missing or changed mods before applying a
  profile, choose local replacements, and copy a compatibility report.
  Duplicate a saved profile using the same installed mod files. Local restore
  points preserve retained mod files, load order, managed configuration and
  reserved Locker slots. Recovery compares game builds for changes to overridden
  files. Use **Find a broken mod** from Installed or a crash advisory to open
  assisted isolation. You can also try one mod for a single launch and return
  to your usual setup when the game exits.
- **Locker and previews.** Compare stock and modded motion on the same body,
  repeat an ability audition three times in the experimental preview, and
  animate crosshair spread over the preview backgrounds.
- **Foundry Sound.** Edit with waveform zoom, keyboard trim and stock A/B.
  Stage a folder of voice replacements by clip or event name. Before installing,
  hear the baked VPK audio, see the expected winning provider and shared stock
  events, and relink missing audio. Rebuilding an enabled sound mod keeps its
  slot, parks the old VPK disabled, and restores it if installation fails.
- **Foundry assets and packages.** Inspect model, texture and particle assets
  and stage compiled model replacements in the build tray. Build a separate
  stock VFX overlay for a supported skin, then export it or add it disabled.
  Review a ZIP for invalid VPKs, missing model references and overlaps with
  enabled mods, with a report you can copy before sharing the archive.
- **Chat Wheel and Config.** The experimental wheel editor saves drafts,
  exports VPKs, and applies changes through a separate activation step.
  Recovery shows which wheel providers are mounted and how to clear stale
  bindings. Unbind custom menus in Deadlock before disabling their provider.
  Config shows which settings win and previews edits before writing them.
- **Browser.** Star pages to save them locally. Search and group bookmarks
  by folder, or pin them to the optional bookmarks bar. Find and zoom
  controls and site-specific filtering are available in the embedded browser.
- **Load order and storage.** Open a mod's overlaps directly from Installed
  and see which provider wins. Review merge recipes and export merged
  localization strings. On Windows, you can opt in to compress disabled VPKs
  on NTFS or show when Deadlock is running on the taskbar.

### Upgrading from v1.28.2

- **Windows.** Close Grimoire and Deadlock, then run the Windows Setup installer
  from this fork’s release and select your existing Grimoire install directory.
  If you use the portable edition, choose the Portable download.
- **Linux and macOS.** Update through the same package source or format you
  already use. On Apple Silicon, download the new macOS build and replace the
  app manually.
- **First launch.** Check your game path in Settings, your mod order in
  Installed, and your saved setups in Profiles. If something looks wrong,
  open **Recovery** to run an installation check. If Deadlock opens with a
  problem, use **Installed > Options > Find a broken mod** to start assisted
  isolation.

In a Windows test, v1.35.2 opened a v1.28.2 setup with its game path, saved
profile, mod order and enabled VPK files intact.

### Try these first

- In **Settings > Experimental Features**, enable **Door Stuck** to try the
  sound and asset tools, **Chat Wheel** to edit a draft, or **Ability previews**
  to audition a cast from the hero stage.
- Open **Profiles** and use **Duplicate profile** on a saved setup before
  trying out a different selection of mods.

Exact cast-effect timing and live Chat Wheel preset switching remain
follow-up work.

## [1.28.2] - 2026-09-05

The fork's release after absorbing upstream v1.28.0 and v1.28.1. The version
line moves to 1.28.2 (upstream 1.28.1 plus this fork's divergence), which
supersedes the v1.27.5 number the Chat Wheel milestone was planned under. The
theme is Chat Wheel parity with ChatLane's GUI.

### Added
- **Base command catalogue for the Chat Wheel.** The game's stock voice
  commands are vendored as typed, provenance-pinned data. A searchable,
  filterable list shows each command's game-default status and lets it be
  switched on or off for the stock Chat Wheel and the Ping wheel from form
  controls. Unknown YAML override entries stay visible and editable in an
  "Other commands in this file" group, and unknown keys round-trip
  byte-for-byte through save and reopen.
- **Honest limitation disclosures on the wheel page.** The five documented
  game and ChatLane limitations that affect a saved wheel (item order
  reversed on the Archmother team, top-slot menus opening the wrong way,
  items unselectable depending on the bound slot, the crash risk of a wheel
  add-on that is removed while still bound, and the placeholder voice line)
  are stated next to the control each one affects.
- **Keyboard navigation around the radial preview.** Arrow keys move focus
  around the ring and wrap, Home and End jump to the ends, Enter and Space
  select the focused slot, and Alt+Arrow moves the focused command.
- **Drag-and-drop menu building.** Commands can be dragged from the catalogue
  or the item list into a menu, and reordered on the wheel itself. Every
  drag-only interaction has a keyboard twin: Move up and Move down, an Add
  button on each catalogue row, and a Move-to-menu selector.
- **A warning before removing a still-bound wheel.** Removing a Chat Wheel
  add-on, from the new Remove wheel button on the Chat Wheel page or from
  single and bulk delete on Installed, now explains that its custom menus
  must be unbound in the game's Chat Wheel settings first, or the game can
  crash when the wheel or settings open, and asks for confirmation.
- **Game-asset dressing behind the Foundry flag.** With Foundry on and a
  game path set, the preview can draw the game's own wheel backplate texture
  behind the ring, decoded through the existing Foundry catalog and cache.
  The pure-SVG wheel is the permanent fallback and renders unchanged when
  the flag is off, no game path is set, no qualifying texture exists, or the
  decode fails. Stock icons need no extraction: the vendored ChatLane set
  already carries the game's names.

### Changed
- **Absorbed upstream v1.28.0 and v1.28.1.** Local mods managed as variants,
  the performance lane (latest-release tracking, browsing and pinning older
  versions, settings promotion), profiles over local mods with an inline
  profiles menu, merged-mod update detection and Global placement
  preservation, live download state, the card tag taxonomy, macOS CrossOver
  bottles with CI builds, and flatpak publishing. Where upstream and the fork
  had both changed a surface, the fork's Locker and Foundry work was kept and
  upstream's behaviour ported underneath. The record of what was taken,
  kept, or ported is `docs/upstream-absorption-1.28.md`.

### Fixed
- **The test suite is green on Node 26 as well as the declared Node 20.**
  Node 26 ships a native `localStorage` that shadows jsdom's and made every
  storage-touching test fail locally; the test setup now repairs it, and
  `.nvmrc` plus `engines.node` declare the supported runtime. A
  download-sweep test that had been silently red since v1.27.1 placed its
  symlink target inside the swept root and is corrected.
- **The Chat Wheel read and starter IPC paths are covered by tests**, closing
  the gap flagged by the 2026-07-28 audit.

## [1.27.2] - 2026-08-10

### Fixed
- **The in-app ad blocker now actually blocks.** Two compounding defects kept
  it from doing its job:
  - **Real filter lists are bundled with the app.** The blocker previously
    fetched EasyList/EasyPrivacy/uBO lists from the network on first run and
    silently degraded to a ~40-domain list when that fetch failed. The lists
    are now fetched at build time by `scripts/fetch-filter-lists.mjs`, shipped
    in every installer, and parsed locally, so the packaged app has full
    coverage with no runtime network dependency. The serialized engine cache is
    keyed to the list contents and stale caches are pruned, so a refreshed
    bundle can never reuse an engine built from an older one.
  - **Reopening the Browser page no longer silently disables blocking.**
    Electron keeps a single webRequest listener per event per session, and the
    fallback listener was re-registered on every webview attach, replacing the
    engine's own listener. Because the engine's enable call is idempotent, the
    replacement then deferred to an engine listener that no longer existed.
    The fallback now registers once per session.

### Added
- **The custom blocklist accepts real filter syntax.** Alongside hosts-file and
  plain-domain entries, the custom list now accepts uBlock Origin / EasyList
  rules (network and cosmetic), so pointing it at a real filter list does
  something instead of silently ignoring every line.

## [1.27.1] - 2026-08-10

The fork's own release following the verbatim absorption of upstream v1.27:
the version scheme moves to 1.27.1 (upstream 1.27.0 plus this fork's
divergence) and the fork ships its first fully supported GitHub Release.

### Added
- **DeadlockForge 1-click installs over a loopback bridge.** An opt-in
  127.0.0.1 listener accepts freshly forged VPKs straight from
  deadlockforge.net. Off by default; trust comes from an Origin allowlist and
  a forced CORS preflight; the body is capped at 512 MB and the VPK magic is
  verified before anything touches the game folder; every install still goes
  through a confirmation with an armed-delay confirm button.
- **GameBanana mirror routing with fileserver failover.** Downloads route
  through the mirror servers and fall over to the next healthy server when one
  is unavailable, with a per-PC local speed test.
- **Download-servers diagnostics card in Settings.** Server health, the
  selected server, local test results, and a refresh action are shown in one
  place.
- **Crosshair preview rasterized the way the game does.** The preview now draws
  with the same vector math and stage backgrounds the engine uses, replacing
  the previous approximation.

### Security
- **VPK header size clamping.** The `treeSize` field in a VPK header is an
  untrusted uint32; a crafted 12-byte VPK could previously make the main
  process zero-fill up to 4 GiB during conflict detection. The value is now
  clamped at all four parse call sites plus the worker's duplicated parser.

### Fixed
- **Bulk undo reads live store state.** The one-shot Undo offered after a bulk
  enable/disable/retag now diffs the snapshot against the live mod list at
  offer time and at click time, so a full batch shows its toast and a partial
  batch's Undo actually restores what changed. Regression-covered by a new
  hook-level test.
- **The undo blocker line renders where it is referenced.** The toolbar Select
  button's accessible description no longer dangles during a restore, and the
  path-derived aria ids in Conflicts are encoded so Windows paths with spaces
  resolve.
- **Portrait catalog failure is its own state.** A failed catalog read is now
  clearly distinct from "not indexed", with dedicated copy and the raw error
  retained beneath it.

## [1.26.20] - 2026-08-01

### Fixed
- Hardened the in-app ad and tracker blocker so its filter-list fetch works reliably in packaged Electron builds.
- Integrated the latest upstream editor and catalog fixes while preserving fork-specific Foundry and Locker work.

## [1.26.16] - 2026-07-30

A fork-only follow-up to v1.26.1. It repairs the text corruption that shipped in
that release, gates against a recurrence, and turns Foundry into a tool that can
answer questions about a game build rather than just list what it found. It is a
Windows-only release.

### Added
- **Foundry records local pak build snapshots and reports what changed between
  them.** A build-to-build asset diff shows what a game update added, removed,
  or replaced, and the catalog cache stays warm across snapshots instead of
  rebuilding from scratch.
- **Foundry can export vanilla sounds and textures,** with the underlying asset
  export exposed over IPC.
- **Foundry explains itself instead of showing nothing.** An empty catalog says
  why it is empty, assets that sit outside the standard layout are reported
  rather than silently dropped, hashed portrait assets are labeled, hero
  codenames appear under the hero name, and selected sound sources can be
  inspected directly.
- **The Locker's 3D model panel has dock modes and remembers the chosen one.**
- **Broken pose previews are shown as broken** instead of being hidden, so a
  model that fails to pose is distinguishable from one that has no pose.
- **Attribution for Slush97 and upstream is surfaced across the app,** including
  in the performance presets.
- **HUD and gameplay ConVars now live under Game Configuration** in settings,
  with managed ConVar precedence resolved consistently between preset values and
  user overrides.

### Fixed
- **77 cp1252 mojibake sequences shipped in v1.26.1 are repaired,** and CI plus
  a pre-push hook now fail on any recurrence. A middle dot had been rendering as
  two characters and an ellipsis as three, over 1500 times in the Foundry sound
  catalog alone.
- **Portrait base art is revealed on hover and focus** rather than darkened.
- **Foundry resolves portrait aliases across hero families,** so a hero whose
  art is filed under a related codename no longer shows a placeholder.
- **The Locker reads the VPK instead of apologizing for missing metadata,** and
  the Global sound inventory is deduped, opens on a category that actually has
  content, and shows the same denominator on its tile as in the drill-in.
- **Global sounds are classified by what a mod writes,** not by what the file
  was named, with the reason for each classification attached.
- **The pose viewer distinguishes its two failure modes** instead of reporting
  both the same way.
- **The hero workshop's icon browse is scoped to its hero.**
- **User-supplied images are named instead of shown as a hash.**
- **Performance presets no longer silently restyle health bars,** objective
  health bars have their third value back, unit-status readability ConVars are
  held back as opt-ins, and the HUD and advanced controls get their own storage
  so one no longer overwrites the other.
- **The hero backdrop veil scales with the surface** instead of being fixed.

### Changed
- Sound classification is consolidated into one module, and path-ownership
  claims are derived once and shared by both surfaces that use them.
- Development slots are isolated, so parallel dev builds no longer share a Vite
  port, CDP port, or userData directory.

### Release details
- **Tag and commit:** `v1.26.16` (built 2026-07-30).
- **Artifacts:** Windows setup and portable executables only, plus `SHA256SUMS`
  and updater metadata. Linux and macOS artifacts are not published.
- **Rollback:** [v1.26.1](https://github.com/onionviolet/grimoire/releases/tag/v1.26.1)
  remains available on GitHub Releases.

## [1.26.1] - 2026-07-29

This fork release absorbs upstream v1.26.0 and brings the current Locker,
performance, settings, and cross-app usability pass together. It is a
Windows-only release.

### Attribution
- **Upstream v1.26.0:** [release](https://github.com/Slush97/grimoire/releases/tag/v1.26.0),
  [six-preset system](https://github.com/Slush97/grimoire/commit/8d3655f6cbbaf0c86d78c4f5b2742223a41a95f0),
  [settings navigation](https://github.com/Slush97/grimoire/commit/60e36deeef3a1f1f72f99d8c92b0a9db64a7ed12),
  [hero typeahead](https://github.com/Slush97/grimoire/commit/56f4bd8a6ffd09099224156590c4cd8254f67272),
  and [local-catalog filtering](https://github.com/Slush97/grimoire/commit/27ad7f8902b6073434128141c7329aaa78c13d77).
- **Fork additions and integration:** [Sound Locker foundation](https://github.com/onionviolet/grimoire/commit/0fbef5b448801ed2b6c13df214d3c9dbfd4cfa7e),
  [Global sounds as a Locker panel](https://github.com/onionviolet/grimoire/commit/2b9bdeb7cfa9d8025f1525efe6d380afa7a4aa9b),
  [remembered UI state](https://github.com/onionviolet/grimoire/commit/d66f4d7d715717e1bcfeb65b7777fea7029d5572),
  [shared confirmation flow](https://github.com/onionviolet/grimoire/commit/b61ed27418b4a10e3abfce5e182530472dc3f454),
  [dismissal/accessibility pass](https://github.com/onionviolet/grimoire/commit/53a077343274f6937b05b8f498ae120b8e0b18d5),
  and [appearance controls](https://github.com/onionviolet/grimoire/commit/7910fd08f27986349a5568cabc8c425ba390f27f).

### Added
- **Six curated, selectable performance presets.** Choose a balanced,
  preview, aggressive, minimum-spec, competitive, or maximum configuration
  derived from pinned Sqooky and OptiLock upstream revisions. Presets patch
  only their managed game settings, preserve Grimoire's mod search paths, and
  can be removed back to the recorded stock values. The fork layers its
  [staged controls and per-value origin view](https://github.com/onionviolet/grimoire/commit/073e742088e10c5cf3d52742e5005055d2e6bb9d)
  on that upstream base.
- **Performance controls that explain their state.** The card exposes
  per-preset opt-ins plus HUD and advanced console controls, shows whether a
  value comes from the selected preset or a user override, and keeps staged
  changes reviewable before they are applied.
- **Global sounds now live inside Locker.** Announcer packs, music, interface,
  ambience, NPC/item, shared-melee, and other non-hero sounds have a real
  Global sounds panel instead of a separate page. It keeps the Locker's art,
  navigation, category rail, return paths, audition controls, provenance,
  annotations, enabled state, and Foundry handoff intact.
- **Keyboard-first hero selection in Locker.** Type a hero name to jump to a
  matching hero; the upstream picker is paired with the fork's
  [contained Escape behavior](https://github.com/onionviolet/grimoire/commit/98b709525232cc3d48ba12ff7671fba9556f414b).
- **Remembered browsing state.** View preferences and scroll positions persist
  in Browse, Installed, Locker, Foundry, and related browsing views.
- **Appearance controls.** Settings adds background gradients and an optional
  transparent sidebar, alongside the reorganized appearance controls.

### Changed
- **Settings is now organized around focused sections.** Game, Appearance,
  Preferences, Updates, Privacy, Maintenance, Support, and Experimental
  settings are easier to find without changing the underlying options.
- **Shared interaction patterns replace page-by-page variations.** Search
  fields, clear/reset behavior, filtered-result summaries, scroll restoration,
  and confirmation dialogs now work consistently across the surfaces that use
  them. Native browser confirmations have been replaced with Grimoire's own
  contextual confirmation dialog.
- **Locker and Foundry navigation is more predictable.** Drill-in sections
  retain their surrounding shell and their addressable state through links and
  Back navigation, including legacy Sound Locker URLs and Foundry handoffs.
- **Accessibility and keyboard behavior have been normalized.** Tab controls
  are wired to real panels, filtered lists announce their narrowed result
  count, and modals, popovers, selectors, and import surfaces share one
  dismissal contract.

### Fixed
- **Browse category filters now apply to the local catalog.**
- **Performance configuration recognizes the broader set of managed ConVar
  keys,** reports the selected preset accurately in HUD rows, and no longer
  retains unused marker parsing; see the fork's
  [managed-key fix](https://github.com/onionviolet/grimoire/commit/dc24447c9ebea8cca410be959dae07dd14877919).
- **The Global sounds tab no longer switches to a disconnected page** where the
  Visuals tab and Locker context disappear.
- **Gradient-picker tabs expose the correct accessible tab semantics** via the
  fork's [tab wiring fix](https://github.com/onionviolet/grimoire/commit/35885a844441d037e90cb3f3db429a66f3aea572).
- **Hero picker Escape handling stays contained** instead of unexpectedly
  closing its parent surface.

### Release details
- **Tag and commit:** `v1.26.1`, `18878bb2b4ff7dbb489504299f8273f119d42e9b`
  (built 2026-07-30).
- **Artifacts:** Windows setup and portable executables only; the release also
  includes `SHA256SUMS` and updater metadata. Linux and macOS artifacts are not
  published for this version.
- **SHA-256:** `Grimoire-Setup-1.26.1.exe` —
  `fd1e4dbfc4940a8ef9a45499bfb7c339a91c4500a4586061e3f6de0fcc65b1a6`;
  `Grimoire-Portable-1.26.1.exe` —
  `68f6ebae55735f16a5b5c9220e8d2289da7a7640294842ec6e92bc931d0a1aec`.
- **Known limitation:** the packaged Windows smoke test remains post-release
  verification, not a blocking gate.
- **Rollback:** [v1.25.1724](https://github.com/onionviolet/grimoire/releases/tag/v1.25.1724)
  remains available on GitHub Releases.

## [1.25.1724] - 2026-07-29

### Added
- **Portraits now have an installed-content shelf in Locker.** Hero Cards show
  each source mod's provenance and enabled state, can resolve exact card-entry
  winners on demand, and flag recorded overlaps between enabled mods without
  guessing at unrecorded paths.
- **Forged portrait shuffle pools live beside Cards.** The hero page reuses the
  existing Foundry contended-path pool and launch-shuffle rules instead of
  inventing a second portrait randomizer.

### Changed
- Hero-card variants use surface-oriented names such as Minimap icon and
  Compact hero portrait; the original variant token remains available in the
  art tooltip.
- Empty custom-card slots reveal the base art at full color on hover, making it
  easier to judge the image before uploading a replacement.
- Foundry sound-row chrome is localized for annotation, base-game labels, and
  source inspection.

## [1.25.1723] - 2026-07-29

Three surfaces that were each missing the same thing: a way to see what you
already have. The chat wheel showed a fake wheel, portraits were buried in a
grid of everything else, and sound mods had no home beyond a per-ability
picker.

### Added
- **The Chat Wheel preview is the real wheel now.** A donut of wedges drawn to
  the game's own geometry, replacing the 3x3 grid of rectangles, so you can see
  label fit and which wedge a command actually lands on before saving. Wheels
  hold up to 12 entries and fill the whole circle, and the `icon:` field is a
  picker over ChatLane's real icon names with a live thumbnail instead of a
  free-text box.
- **Foundry has a Portraits tab.** One card per portrait family per hero, in
  both the catalog rail and the hero workshop, opening straight into the
  existing crop editor. Previously the only way in was to filter the Library
  grid to hero images and recognize which card was a portrait base.
- **A Sound Locker: every sound mod you have, filed under the hero it
  changes.** A hero grid plus a Global shelf for the content that belongs to no
  hero (announcer packs, killstreak music, interface sounds), which until now
  had nowhere to live. Each hero shelf groups your installed sound mods by
  ability, voice, weapon and movement, with enable/disable in place.
- **Audition a sound mod from its own VPK.** The play button on a Sound Locker
  row plays the clip as that mod ships it, not the base game's version of the
  same path, so you can hear what a mod does before enabling it.
- **See exactly what a sound mod overrides, and who currently wins.** Expanding
  a row resolves its real entry paths and names the mod that beats it on each
  one, with a jump to that mod. A mod that records no paths says so instead of
  pretending to know.
- **Numbered takes read as one row.** Three lines of `ball_01/02/03` become one
  line with a take count. Your own annotation name now leads the label wherever
  an event is listed, instead of only when the Annotate toggle is on.

### Fixed
- **Portrait families were silently families of one.** The family key never
  matched real pak filenames (`astro_card_gloat_psd.vtex_c` carries a
  source-format token and sometimes a content hash), so the editor's own
  preflight only ever saw a single variant. It now covers the family it was
  always documented to cover.

### Changed
- The Locker and Foundry cross-link both ways for sounds: a hero shelf opens
  that hero's Foundry workshop on Abilities or Voice, the Global shelf opens the
  Global sounds tool, and Foundry's My changes links back to the shelf.

## [1.25.1722] - 2026-07-29

Locker and Foundry are one object at two moments: the Locker manages what you
have, Foundry makes more of it. Each had learned only half of the same lesson.
This release trades those halves.

### Added
- **The Foundry build tray can be previewed on the 3D model.** Stage a texture
  or portrait edit, flip on 3D, and see it on the hero before forging anything,
  stacked over the skins you already have enabled rather than on a vanilla
  model. The preview build is temporary in the strong sense: it never enters the
  addons folder, never changes Installed, and is removed when the panel closes.
- **The Locker says what an ability-sound pick will overwrite, before it
  writes.** Each source now reports the exact entries it would take over from
  what is applied, and how many entries the current source supplies that would
  revert to the game default (a pick rebuilds that ability's whole selection,
  which was invisible until now). Shown next to the control, not behind a
  confirmation dialog.
- **"What else writes these files" is answerable from the hero page.** With two
  or more skins enabled, the Skins section lists the exact entries the stack
  contests and which installed mods own them, without a trip to Conflicts.
- **The Locker warns when a custom hero card covers only part of its family.**
  A card is several images (main, low-HP, gloat, minimap); the picker now names
  the variants that will keep their stock art instead of leaving you to notice
  in-game.
- **The Foundry portrait editor no longer demands a file drop every time.**
  Images you framed before are offered back, and the game's own art for the
  entry can be loaded straight into the crop frame.
- **The Foundry hero grid shows what you have already made.** Each card badges
  its authored-change count, and heroes can be starred. Favorites are shared
  with the Locker, so a hero starred in one grid reads as starred in the other.

### Changed
- **Both hero pages now render from one frame.** The Locker hero view and the
  Foundry workshop had drifted into two copies of the same chrome, with
  Foundry's the visibly worse of the two. Foundry picks up the Locker's softer
  frosted-glass feather and its fuller hero-render fallback, so a hero with no
  render art degrades the same way on every surface.
- The Foundry hero grid's "in development" label is now translatable.

## [1.25.1721] - 2026-07-28

Maintenance release. No user-facing behaviour changes over 1.25.172.

### Fixed
- **Discover owner view counts and the gone-mods list could compile away.** The
  two reads that surface them were typed against a copy of the shared wire
  schema that only exists on a local checkout, so a packaged build could ship
  with those fields silently absent. They are now typed against the same schema
  the build pipeline resolves.

## [1.25.172] - 2026-07-28

### Added
- **Build tray reaches the hero workshop.** Staged edits are reviewable and
  forgeable from the hero-first Foundry view, not only the catalog view, and the
  texture browser can stage replacements like the library grid already could.
  The forge confirmation is now in-app and lists the exact write set and
  collision winners instead of a plain dialog.
- **Honest per-control state in the performance config.** Every HUD toggle and
  advanced slider is badged with where its value comes from (game default,
  managed preset, your override, or a value Grimoire cannot interpret), and each
  has its own reset that removes Grimoire's line rather than writing a value of
  its own. Changes now stage into a pending list with apply and discard instead
  of writing on every drag.
- **Discover mod availability (experimental social).** Published profiles show
  how many of their mods are still available on GameBanana, which mods you do
  not have installed yet, and, for your own profiles, a view count only you can
  see. Requires the companion service; profiles that have never been checked say
  so rather than claiming everything is fine.

### Fixed
- **Updates no longer pile up on disk.** Old installers and abandoned partial
  downloads left behind by previous updates are now swept on launch. Every
  accepted update used to leave roughly 100 MB behind forever.
- **Advanced performance sliders always claimed "using the game default".** The
  status read filtered out every advanced setting, so a value you had already
  set was never reflected back. The authoritative defaults also moved out of the
  interface and into the preset data, so a slider no longer presents an
  app-chosen number as if the game had chosen it.
- **Out-of-range performance values are no longer silently clamped or dropped.**
  A value outside the supported range is reported as such and needs an explicit
  confirmation before it is replaced. Setting one out of range used to report
  success while leaving the file unchanged.
- **A cancelled or failed forge leaves nothing behind.** A cleanup failure could
  previously reject a build that had already succeeded and orphan its temporary
  directory. Cancelling the save dialog now says so and keeps your staged edits.
- **Forging blocks when a recorded source file has moved**, naming the missing
  files, instead of failing partway through the build.
- **Offline and service-busy are distinct states in Discover**, each with its own
  retry, rather than one generic error.

### Changed
- Remaining hardcoded English in the Foundry asset-sources panel, staging
  confirmations, and My sound changes is now translatable.

## [1.25.171] - 2026-07-28

### Added
- **Combined Foundry VPK forge.** Stage compatible sound and texture replacements,
  review the exact final write-set and collision winners, then export them as one
  VPK without changing the Installed library. Cancelling the save dialog leaves
  staged sources and installed mods unchanged.
- **Chat Wheel form editor.** Edit a wheel's name, menus, and commands in a form
  with a live radial preview, alongside the existing Advanced YAML view. Comments
  and ChatLane options Grimoire does not recognize are preserved verbatim.

### Fixed
- **Atomic Foundry exports.** Exports now copy to a temporary sibling file before
  renaming, so a failed copy never leaves a partial VPK at the selected path.
- **Conflict check when staging a sound.** Staging a sound edit now runs the same
  exact-path conflict check the texture flow runs. A VPK that cannot be read
  blocks staging with an explanation, and an existing enabled owner is reported
  before the edit is staged.
- **Sound input wording.** The audio picker no longer claims MP3-only input;
  WAV, OGG, FLAC, M4A, AAC, and Opus are converted automatically. Staging a
  sound also no longer reports it as installed.

## [1.25.170] - 2026-07-28

### Fixed
- **Forked vpkmerge release packaging.** Windows release builds now compile and
  bundle the pinned `onionviolet/vpkmerge` revision (`798f3a7`) rather than the
  upstream fallback engine. This restores Foundry's Global sounds catalog and
  safe YCoCg icon replacement in packaged builds.

## [1.25.169] - 2026-07-28

### Added
- **Fork in-app update channel.** Packaged fork builds now identify the
  Onionviolet GitHub Releases feed as their update source, so future fork
  releases can download and install in-app without switching users to the
  official Grimoire channel.
- **Foundry sound workbench.** Browse and audition hero and global base-game
  sounds, forge replacement audio, inspect exact VPK conflicts, and manage
  multi-clip randomizer pools without leaving Grimoire.
- **Foundry portrait discovery.** Hero cards and portrait textures are included
  in the Foundry asset catalog as **Portraits & hero images**, alongside the
  existing Locker portrait-picker and launch-time card shuffle.

### Changed
- Clarified the fork's direction: Grimoire remains a Deadlock mod manager first, while expanding into a personal, player-focused customization workshop for safe organization, personalization, approachable creation, and sharing.
- Documented that this is a personal independent fork that remains open for others to use or contribute to, while encouraging support for the original Grimoire project and its creator.
- Foundry sound rows now identify both the engine event and the compiled
  base-game VPK target (for example, `charged_melee_full.vsnd_c`).
- Sound annotations are opt-in: the regular browse view stays uncluttered until
  **Annotate** is enabled.
- Release packaging currently targets Windows only while the cross-platform
  signing and artifact paths are completed.
- Fork builds now expose **Check for Updates**, download, and install controls
  in Settings instead of waiting for the next startup check.

## [1.10.0] - 2026-05

### Added
- **Grimoire Social: Discover page.** Browse mod profiles published by other Grimoire users behind the *experimentalSocial* setting (off by default). Cards are image-led with hero/variant badges and a viewer-aware Like toggle; click opens a detail dialog and Import hands the profile off to the existing `ImportProfileDialog` flow
- **Steam sign-in.** OpenID flow launches in the user's default browser, the Worker mints a session token, and the main process catches it via the `grimoire://auth/done` callback. The token never crosses into the renderer
- **Publish profile.** Header button on Discover (signed-in only) opens a picker of local profiles, then the existing publish dialog. After a successful publish the view jumps to *Your profile* and the new row appears without remount
- **Edit profile dialog.** Owner-only inline edit of a published profile's title/description
- **Manage uploads** on Discover with unpublish, social-aware import, and a CSRF-defended sign-in path
- **Portable profile export/import.** Share profiles via short `mp1:` codes or `.modprofile.json` files (Grimoire-only format, see `docs/profile-spec.md`). Schema 1.1 adds `vpkStem` + `alreadyInstalled` so an import dialog can highlight files the user already has
- Manual Discord release-announcement workflow

### Changed
- **Discover production URL is locked at build time.** `electron.vite.config.ts` now refuses to produce a production build without `GRIMOIRE_SOCIAL_BASE_URL` set to an `https://` URL, so installers can never ship pointing at `localhost:8787`
- **Downloads indicator** modernized: pill button with expandable panel listing in-flight downloads
- **Installed page** Fix Order button restyled as a pill so it reads as clickable

### Fixed
- **Social hardening pass** (audit follow-up): OpenID state nonce verified on the `grimoire://auth/done` callback (rejects login-CSRF), gunzip output capped at 16 KB on share-code import (gzip-bomb defense), Discover infinite scroll switched to IntersectionObserver, paginated requests bounded, and the prod URL gate above

## [1.9.3] - 2026-05

### Fixed
- **Conflict-pair count** on the Installed page now reflects the deduped set; status row moved beneath the page header
- **Conflicts detector** runs O(1) dedupe, ignores engine defaults, and emits quieter logs
- **Orphan metadata** is purged on mod delete so slots don't leak across reinstalls
- **Sibling-variant swap** keeps the newest variant active instead of falling back to the previous winner
- **GameBanana collection import** restored to the prior `createProfileFromGameBananaIds` behavior after a regression in 1.9.2

### Changed
- Settings → Support card links GitHub Issues alongside Discord

## [1.9.2] - 2026-05

### Added
- **Bulk select on the Installed page.** Multi-select rows then delete, enable, or disable in one action
- **GameBanana collection bulk import.** Paste a collection URL on Browse and queue every mod for download in one pass
- **Inline profile rename** directly on the profile card
- Settings → Support card with a Discord link

### Changed
- Header spacing tightened; control heights normalized across pages
- Radiance font metrics rebalanced so labels align with icons

### Removed
- Apt-publish job dropped from the release pipeline until a host with 100 MB+ artifact support is picked

## [1.9.1] - 2026-05

### Added
- **Managed-install detection** in the auto-updater: when Grimoire is installed via a system package manager (deb, AUR, etc.) the in-app updater routes the user to the package manager instead of trying to overwrite the binary

### Changed
- Signed apt repo published to `gh-pages` (later reverted in 1.9.2 pending a larger-artifact host)

## [1.9.0] - 2026-05

### Added
- **Configurable accent color.** Settings → Appearance picker writes a custom accent across the app; HUD-style active card preview reflects the choice live

### Fixed
- Installs and download flows hardened: progress accounting, retry behavior, and mod-card polish
- Variant and locker interactions further refined on the back of 1.8.x work
- Settings/Profiles appearance row inlined and the picker converted to a modal so the layout doesn't shift while choosing

## [1.8.1] - 2026-05

### Added
- **AUR auto-publish.** Tag releases now bump and push `grimoire-bin` to the AUR automatically (PKGBUILD + .SRCINFO)
- **Install date** shown on mod cards and variant rows

### Security
- **Renderer sandbox** enabled in the Electron BrowserWindow
- **`shell.openExternal` URL scheme allowlist** so a malicious link inside a mod description can't open arbitrary protocols

### Fixed
- Linux/Proton: `deadlock.exe` is now detected via `pgrep -f` so the "Is the game running?" status matches reality

## [1.8.0] - 2026-05

### Added
- **Collapsible sidebar** with a thematic icon set and refined hierarchy
- **Frosted-glass hero page** in the Locker with natural-aspect previews and toggle-off for the active skin
- **Multi-variant skin prompt** in the Locker so users explicitly pick a variant before applying
- **Aggregated release notes** in the updater modal (consolidates every version skipped since the user's last update)
- **Wand icon** for Launch Modded; in-app links re-route to the system browser
- **Variant pills** + Browse deep-link from the Conflicts page; default behavior is "ignore" until the user opts in

### Changed
- App-wide tinted CTA style and larger Locker thumbnails for parity with the new sidebar
- Sidebar/toolbar chrome refined; view-toggle height aligned to siblings
- Profile-card action buttons sized to fit their labels

### Fixed
- Browse: zero counts render as `0` instead of `NaNm` for likes/views/downloads
- Locker favorites persist correctly, hover-to-favorite works, and navigation hardening fixes the hero-portrait zoom regression

## [1.7.3] - 2026-05

### Added
- **1-Click lifecycle toast.** GameBanana 1-Click installs surface a real-time download/extract toast (recovering the file id and labels along the way), so the user can see progress instead of guessing

### Fixed
- Mod Details modal hides the "modified" date when it matches the "added" date instead of showing the same line twice

## [1.7.2] - 2026-05

### Added
- **Variant reorder inside the picker.** Now that variants can be co-loaded (1.7.1 multi-select), the relative load order between siblings matters — later loads win overlapping files. Picker rows now expose both ▲/▼ chevron buttons and full drag-and-drop (GripVertical handle), wired through the same `reorderMods` pipeline the Installed page already uses. Cross-section moves are blocked in both UIs so reordering can't silently flip a variant's on/off status
- **"Ignore all" bulk action** on the Conflicts page header. Visible whenever active conflicts exist; click → confirm dialog ("Ignore all 8 conflicts?") → moves every active pair to the *Ignored* section in one batch. Individual *Unignore* still restores pairs one at a time

### Fixed
- **Sidebar conflict-badge no longer goes stale** after Ignore / Unignore. The badge useEffect only re-ran when the mods list changed, which doesn't happen for ignore-conflict (it just persists settings). Page now dispatches a `grimoire:conflicts-changed` window event so the Sidebar re-fetches the count immediately instead of waiting for an app restart

### Changed
- Dropped the redundant *Active* text badge on variant picker rows — the accent-colored outline plus the filled checkbox already convey the same state
- The group-card drag tooltip now matches the actual behavior; group cards have been draggable as a contiguous block since the 1.7 variant-grouping feature, but a stale comment had claimed otherwise

## [1.7.1] - 2026-05

### Fixed
- **Installed-page variant grouping** no longer forces mutual exclusion. Mods that ship multiple complementary VPKs in one archive (e.g. Dallas PAYDAY's model + voice lines, QoL Lock + optional addons) can now have any combination of variants enabled simultaneously. The picker switched from radio buttons to checkboxes and stays open between toggles so users can flip several without re-opening it; the card-level toggle flips the whole mod on or off as a unit
- **Multi-VPK install picker** now defaults to *all* VPKs checked instead of just the first. Previously this silently dropped complementary content (e.g. installing only the model and forgetting the voice-lines VPK)

## [1.7.0] - 2026-05

### Added
- **Steam Launch Options** field on the Autoexec page. Writes `-high -nojoy` (or whatever you set) into Steam's `localconfig.vdf` for Deadlock right before the launch URL fires. Surgical byte-level edits with a `.grimoire.bak` backup and atomic temp+rename; fails closed if the file structure doesn't match what we expect. Read-only status row shows the on-disk value and warns when Steam is currently running
- **Multi-VPK picker.** Archives containing multiple `.vpk` files (Warden Remodel, etc.) now surface a checkbox modal listing every extracted file instead of silently keeping the first and unlinking the rest. Applies to both regular installs and the 1-Click flow
- **Human-readable VPK labels** in the multi-VPK picker. Hero asset paths, materials/skybox folders, panorama theme folders, and map folders are detected and labeled (e.g. *"Abrams"*, *"Galaxy skybox"*); raw filename is shown muted underneath when nothing distinctive matches
- **Multi-version picker.** Quick-download on a mod card with more than one downloadable file now opens the mod-details modal so the user picks the file explicitly. Single-file mods still quick-install in one click
- **Variant grouping on the Installed page.** Multi-variant downloads of the same GameBanana mod collapse into a single card. Click the card to open a picker that lets the user switch the active variant (mutual exclusion), rename variants inline, delete individual variants, or disable the whole group. Drag-reorder moves a group as a block
- **"Active variant" tag** on grouped Installed cards — Layers-iconed pill anchored to the bottom-left of the thumbnail shows which preset is live
- **"Enable now" affordance** when a freshly-downloaded mod lands disabled — appears on the sidebar download-complete toast *and* as a yellow Enable pill in the Browse mod-details file row, so users don't have to bounce to Installed to flip it on
- **Ignore conflicts.** Conflicts page gains a per-card Ignore action and an "Ignored (N)" panel at the bottom with Unignore. Pairs persist in app settings and are stripped by the backend detector
- **Sibling-variant auto-disable toast** with a *View* action — previously silent on re-download, easy to mistake for data loss. Gated behind a new `autoDisableSiblingVariants` setting (default on)
- **"Update all" button** on the Installed page header — visible when one or more mods carry the Update badge. Re-downloads each flagged mod serially through the existing download queue and restores each one's pre-update enabled state (downloads always land disabled by default). Per-item failures are caught so one bad mod doesn't halt the rest

### Changed
- **Mod Details modal redesign.** Single-row header (status + category + title + date/download metadata + close), responsive two-column body at lg+ with independently scrollable image and content columns, vertical preview stack so users scroll naturally through every screenshot, click-to-zoom lightbox using GameBanana's full-resolution asset, and visually separated Files / Comments sections. Modal grows to `max-w-6xl` on wide screens so it stops leaving dark gutters on 1080p+ displays
- Mod Details now shows **all installed siblings** of the same GameBanana mod with an explicit *Active* badge on the enabled row, matching the Browse view
- **GameBanana per-file headers** (`_sDescription`) now feed variant labels by default: rows read *"Gold w/ alt candle"* instead of `pak04_dir.vpk`. User renames still win. New installs only — no backfill
- Letterboxed preview thumbs in the mod-details modal use a **blurred backdrop** instead of harsh black bars
- **Autoexec page** reorganized: Launch Options card moves into the right column above "Your Commands" so the launch stack reads top-to-bottom: launch args → autoexec commands → file status
- Installed page default view is **Cards (grid)** instead of List for new users; existing localStorage preference still wins
- Sidebar download-complete toast removed in favor of the card-level Enable pill (less redundant — the user's eye is already on the card they clicked)

### Fixed
- **Browse-tab state survives navigation.** Search query, filters, view mode, sort, loaded mods, page state, and scroll position all persist when switching tabs and returning. Scroll restore had a latent bug — cleanup ran after React detached the ref, so saved `scrollTop` was always 0
- **Search input debounced** (250ms). Stops blanking results into a skeleton grid on every keystroke; inline spinner shows in the input while debouncing or refetching
- **FTS5 fallback to substring LIKE** when prefix search returns zero rows, so creative mod names and typos still surface something
- Quick-download no longer silently picks a variant on multi-file mods

## [1.6.2] - 2026-05

### Changed
- Installed-tab UX polish: faster variant swap, drag/view improvements

### Fixed
- Update modal release-notes styling
- Crosshair preview now clears when the active preset is deselected

## [1.6.1] - 2026-04

### Added
- Windows portable build (`Grimoire-Portable-x.y.z.exe`) published alongside the NSIS installer for users who prefer not to install

### Fixed
- Browse: 18+ / Installed / Outdated overlay tags on mod cards no longer paint over the sticky search bar when scrolling

## [1.6.0] - 2026-04

### Added
- **GameBanana 1-Click installer integration.** Click the Grimoire button on any compatible Deadlock mod page and the archive downloads, extracts, and registers automatically. Implements the full [GameBanana 1-Click spec](https://gamebanana.com/wikis/1999):
  - Registers the `grimoire:` URL scheme via the Windows installer (NSIS), with a runtime fallback for portable launches
  - Supports both URL formats — `grimoire:[archive_url]` and the extended `grimoire:[archive_url],[mod_type],[mod_id]` (the latter enriches the install with mod name, thumbnail, category, and NSFW flag from the GameBanana API)
  - Accepts ZIP, RAR, and 7z archives. Decompression binaries ship with the app
  - Magic-byte format detection so misnamed extensions on `/dl/<id>` redirect URLs still route correctly
  - Pre-extraction scan flags executable / script files (`.exe`, `.dll`, `.bat`, `.ps1`, `.vbs`, `.msi`, `.scr`, `.jar`, etc.) and surfaces a confirmation modal listing them
  - Honors the `.disable_gb1click` and `.disable_gb1click_grimoire` opt-out files anywhere in the archive
  - Trusted-domain validator rejects any non-`gamebanana.com` URL before a connection is opened
- Top-of-window toast on 1-click installs: *"Installing &lt;Mod Name&gt; from GameBanana…"*

### Changed
- Defense-in-depth: the extract pipeline writes only `.vpk` files into the addons folder, so 1-click archives can never deliver a binary to disk even if a user accepts the suspicious-files prompt
- Installed list now refreshes live the moment any download completes — no more navigate-away-and-back to see new mods

## [1.5.5] - 2026-04

### Fixed
- Browse: hero filter now applies on the Sound tab
- Browse: audio play button on searched mods
- Larger default window size

## [1.5.0] - 2026-04

### Added
- Drag-and-drop file import on the Installed page
- Filters popover and section icon toggles in Browse
- Shimmer placeholder while hero gallery images load
- Skeleton loaders in the Locker
- Redesigned mod overlay
- Confirm dialogs before destructive operations (clear autoexec, disable conflict, etc.)

### Changed
- WCAG contrast and focus-visibility pass across the app
- Routed pages now use a usable full-height parent layout
- Settings, Profiles, Autoexec, and Conflicts pages share a unified PageHeader

### Fixed
- Three pre-existing TypeScript errors and remaining unused-decl warnings
- Browse mod-card overlay buttons get a darker contrast ring

## [1.4.0] - 2026

### Added
- Available-update flag on installed mods
- Open mod-details overlay from a card's image or info action
- Carousel spinner and fade while the next mod-detail image loads

### Changed
- Tag primitive: tighter padding, softer styling, no more wrapping `pak##` filenames
- Sound cards in Installed now reuse the locker hero render
- Load priority pill moved onto the grid card thumbnail
- Empty states in Installed, Browse, Profiles, and Conflicts route through a shared `EmptyState` primitive

### Fixed
- 10-second conflict poll no longer triggers a Windows system sound
- Browse list now clears when switching section or filters
- Update/reinstall replaces the old VPK instead of leaving stragglers
- Disabled mods raised above AA contrast in Installed

## [1.3.0] - 2026

### Added
- Launch Modded / Launch Vanilla buttons with a crash-safe vanilla stash
- Drag-and-drop reorder and custom VPK import on Installed
- Centered Download More modal with search and outdated filter
- Open Mods Folder button on Installed
- Hide-outdated-mods setting

### Fixed
- Multi-mod rename now batches metadata migration so thumbnails are preserved

## [1.2.0] - 2026

### Added
- GameBanana comments inside the mod-details modal
- Outdated-mod warnings based on the last update date
- Overlay mod cards and sticky Browse header

### Fixed
- Use the correct GameBanana API field name for mod update dates
- Remove Ozone platform switches that caused a white screen on Linux

### Removed
- Dead "auto-configure" toggle

## [1.1.0] - 2026

### Added
- Launch banner for `gameinfo.gi` status
- Locker renders and nameplates for newly added heroes

### Fixed
- Removed Mina-specific messaging from the cleanup-addons feature

## [1.0.10] - 2026

### Added
- Enhanced hero search and download-queue UI
- Auto-sync on first launch
- Update indicator in sidebar and first-run welcome modal

### Fixed
- VPK conflict detection ignores metadata files and validates the directory tree
- Various release-workflow fixes

## [1.0.0] - 2026

Initial public release. Repo rebranded from `modmanager` to `grimoire`.

[1.7.0]: https://github.com/Slush97/grimoire/releases/tag/v1.7.0
[1.6.2]: https://github.com/Slush97/grimoire/releases/tag/v1.6.2
[1.6.1]: https://github.com/Slush97/grimoire/releases/tag/v1.6.1
[1.6.0]: https://github.com/Slush97/grimoire/releases/tag/v1.6.0
[1.5.5]: https://github.com/Slush97/grimoire/releases/tag/v1.5.5
[1.5.0]: https://github.com/Slush97/grimoire/releases/tag/v1.5.0
[1.4.0]: https://github.com/Slush97/grimoire/releases/tag/v1.4.0
[1.3.0]: https://github.com/Slush97/grimoire/releases/tag/v1.3.0
[1.2.0]: https://github.com/Slush97/grimoire/releases/tag/v1.2.0
[1.1.0]: https://github.com/Slush97/grimoire/releases/tag/v1.1.0
[1.0.10]: https://github.com/Slush97/grimoire/releases/tag/v1.0.10
[1.0.0]: https://github.com/Slush97/grimoire/releases/tag/v1.0.0
