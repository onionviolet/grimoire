import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Pause, Play, RotateCcw, Volume2 } from 'lucide-react';

import { foundryVoiceclip } from '../../lib/api';
import { Button } from '../common/ui';
import { useAppStore } from '../../stores/appStore';
import {
    MAX_GAIN_DB,
    MIN_WINDOW_MS,
    seedTrimWindow,
    type SeededSoundWindow,
    type SoundImportSeed,
} from './soundTuning';

/** Pre-mint edits the editor reports up to the swap panel. All optional: an
 *  untouched clip reports `{}` (whole clip, no gain). */
export interface SoundImportEdits {
    trimStartMs?: number;
    trimEndMs?: number;
    gainDb?: number;
}

interface SoundImportEditorProps {
    loopSelection?: boolean;
    /** The user's picked MP3 (decoded in-renderer via Web Audio, no IPC). */
    file: File;
    /** A clip path of the sound being replaced (`HeroSound.vsnd[0]`), decoded as
     *  the loudness target for the "match volume" normalizer. Omit to hide it. */
    targetClipPath?: string | null;
    /** Called whenever the authored edits change (debounced by React state). Must
     *  be referentially stable (wrap in useCallback). */
    onChange: (edits: SoundImportEdits) => void;
    /**
     * Optional starting point: the trim window, gain, and loop mode a change
     * already recorded, so a retune opens on what it is retuning instead of on
     * the whole clip at unity gain.
     *
     * Strictly additive. Omit it and the editor behaves exactly as it always
     * has (whole clip, unity gain, manual gain untouched across file picks).
     *
     * Read once per decoded file, at decode time, so an inline object literal
     * cannot re-trigger decoding. Changing it after a file is decoded does not
     * move the handles; pick the file again to re-seed.
     */
    initialEdits?: SoundImportSeed;
}

const WAVE_HEIGHT = 64;
const WAVE_BUCKETS = 600;
// MIN_WINDOW_MS (handle drags cannot invert the window) and MAX_GAIN_DB (a
// near-silent import cannot be boosted into noise) live in ./soundTuning so the
// seeding math and this editor cannot drift apart.

/** Peak amplitude across channels per waveform bucket. */
function computePeaks(buffer: AudioBuffer, buckets: number): Float32Array {
    const count = Math.min(buffer.length, buckets);
    const out = new Float32Array(count);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const samples = buffer.getChannelData(channel);
        for (let i = 0; i < count; i++) {
            const start = Math.floor(i * samples.length / count);
            const end = Math.floor((i + 1) * samples.length / count);
            let max = out[i];
            for (let j = start; j < end; j++) max = Math.max(max, Math.abs(samples[j]));
            out[i] = max;
        }
    }
    return out;
}

/** RMS amplitude across all channels over a sample range (the loudness proxy the
 *  normalizer matches). Strides long buffers to stay cheap on big clips. */
function rmsOf(buffer: AudioBuffer, startSample: number, endSample: number): number {
    const s = Math.max(0, startSample);
    const e = Math.min(buffer.length, endSample);
    if (e <= s) return 0;
    const stride = Math.max(1, Math.floor((e - s) / 200_000));
    let sum = 0;
    let count = 0;
    for (let c = 0; c < buffer.numberOfChannels; c++) {
        const d = buffer.getChannelData(c);
        for (let i = s; i < e; i += stride) {
            sum += d[i] * d[i];
            count++;
        }
    }
    return count ? Math.sqrt(sum / count) : 0;
}

/** Read a Tailwind theme color var, falling back to a literal for canvas use. */
function themeColor(varName: string, fallback: string): string {
    const v = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
    return v || fallback;
}

function fmt(ms: number): string {
    return `${(ms / 1000).toFixed(2)}s`;
}

/**
 * Trim + normalize editor for an imported MP3. Decodes the file with Web Audio
 * (no backend, no ffmpeg), draws a waveform, exposes draggable in/out handles
 * and a play-selection preview, and computes a "match volume" gain by comparing
 * the selected region's loudness against the clip it replaces. The actual trim /
 * gain are applied losslessly in Rust at mint time; this only authors the
 * numbers and previews them.
 */
export function SoundImportEditor({
    file,
    targetClipPath,
    onChange,
    initialEdits,
    loopSelection = false,
}: SoundImportEditorProps) {
    const { t } = useTranslation();
    const soundVolume = useAppStore((s) => s.soundVolume);

    const ctxRef = useRef<AudioContext | null>(null);
    const [buffer, setBuffer] = useState<AudioBuffer | null>(null);
    const [decodeError, setDecodeError] = useState<string | null>(null);

    const [startMs, setStartMs] = useState(0);
    const [endMs, setEndMs] = useState(0);

    const [normalize, setNormalize] = useState(false);
    const [targetBuffer, setTargetBuffer] = useState<AudioBuffer | null>(null);
    const [compareRequested, setCompareRequested] = useState(false);
    const [zoomed, setZoomed] = useState(false);
    const targetRms = useMemo(() => targetBuffer ? rmsOf(targetBuffer, 0, targetBuffer.length) : null, [targetBuffer]);
    const [targetState, setTargetState] = useState<'idle' | 'loading' | 'missing'>('idle');
    const [gainDb, setGainDb] = useState(0);
    /** Hand-dialed loudness, added on top of any normalizer match. This is the
     *  half that makes retuning a stock clip useful: matching a clip against
     *  itself is always 0 dB, so "punchier" has to come from here. */
    const [manualGainDb, setManualGainDb] = useState(0);

    /** How the seed (if any) landed on the clip that was actually decoded. Null
     *  until a decode completes, and null forever when nothing was seeded. */
    const [seeded, setSeeded] = useState<SeededSoundWindow | null>(null);
    /** The seed is read at decode time only, so passing a fresh object literal
     *  every render cannot restart the decode or fight the user's dragging. */
    const seedRef = useRef<SoundImportSeed | undefined>(initialEdits);
    seedRef.current = initialEdits;

    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const srcRef = useRef<AudioBufferSourceNode | null>(null);
    const [playing, setPlaying] = useState<'stock' | 'edited' | null>(null);
    const [playheadMs, setPlayheadMs] = useState<number | null>(null);

    const acquireCtx = useCallback((): AudioContext => {
        const Ctor =
            window.AudioContext ??
            (window as unknown as { webkitAudioContext?: typeof AudioContext })
                .webkitAudioContext;
        ctxRef.current ??= new Ctor!();
        return ctxRef.current;
    }, []);

    // Decode the picked file to an AudioBuffer for the waveform + measurement.
    useEffect(() => {
        let cancelled = false;
        setBuffer(null);
        setDecodeError(null);
        setZoomed(false);
        setSeeded(null);
        (async () => {
            try {
                const ab = await file.arrayBuffer();
                const decoded = await acquireCtx().decodeAudioData(ab.slice(0));
                if (cancelled) return;
                setBuffer(decoded);
                // Fit whatever was seeded to the clip that was actually decoded:
                // a recorded window may be longer than a different file the user
                // picked, and an out-of-range selection is not a selection.
                const seed = seedRef.current;
                const fitted = seedTrimWindow(seed, decoded.duration * 1000);
                setStartMs(fitted.startMs);
                setEndMs(fitted.endMs);
                // Only a seeded editor touches the gain. Without a seed the
                // manual gain survives a file change exactly as it always has.
                if (seed) {
                    setSeeded(fitted);
                    setManualGainDb(fitted.gainDb);
                }
            } catch {
                if (!cancelled) {
                    setDecodeError(
                        t('foundry.sound.import.decodeError', 'Could not read this MP3 for preview.')
                    );
                }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [file, acquireCtx, t]);

    const durationMs = buffer ? buffer.duration * 1000 : 0;
    const peaks = useMemo(() => (buffer ? computePeaks(buffer, WAVE_BUCKETS) : null), [buffer]);

    // Load a reference on demand for A/B playback or volume matching.
    const needsReference = normalize || compareRequested;
    useEffect(() => {
        setTargetBuffer(null);
        setTargetState('idle');
        if (!needsReference || !targetClipPath) return;
        let cancelled = false;
        setTargetState('loading');
        (async () => {
            try {
                const url = await foundryVoiceclip(targetClipPath);
                if (!url) {
                    if (!cancelled) setTargetState('missing');
                    return;
                }
                const ab = await (await fetch(url)).arrayBuffer();
                const decoded = await acquireCtx().decodeAudioData(ab.slice(0));
                if (cancelled) return;
                setTargetBuffer(decoded);
                setTargetState('idle');
            } catch {
                if (!cancelled) setTargetState('missing');
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [needsReference, targetClipPath, acquireCtx]);

    // Recompute the match gain from the selected region whenever it (or the
    // target) changes. Gain matches what actually ships: the trimmed region.
    useEffect(() => {
        if (!normalize || !buffer || targetRms === null) {
            setGainDb(0);
            return;
        }
        const rate = buffer.sampleRate;
        const userRms = rmsOf(
            buffer,
            Math.floor((startMs / 1000) * rate),
            Math.floor((endMs / 1000) * rate)
        );
        if (userRms < 1e-6 || targetRms < 1e-6) {
            setGainDb(0);
            return;
        }
        const raw = 20 * Math.log10(targetRms / userRms);
        const clamped = Math.max(-MAX_GAIN_DB, Math.min(MAX_GAIN_DB, raw));
        setGainDb(Math.round(clamped * 10) / 10);
    }, [normalize, buffer, targetRms, startMs, endMs]);

    // What actually ships: the normalizer's match (when enabled) plus whatever the
    // user dialed by hand, clamped once so the two can't stack into noise.
    const effectiveGainDb = useMemo(() => {
        const raw = (normalize ? gainDb : 0) + manualGainDb;
        const clamped = Math.max(-MAX_GAIN_DB, Math.min(MAX_GAIN_DB, raw));
        return Math.round(clamped * 10) / 10;
    }, [normalize, gainDb, manualGainDb]);

    // Report authored edits upward. Trim only when the window is narrower than the
    // whole clip; gain only when it is a real change.
    useEffect(() => {
        // Nothing to report until a decode lands. Reporting {} here would wipe
        // edits restored from a draft before the clip has even loaded.
        if (!buffer) return;
        const full = Math.round(buffer.duration * 1000);
        const trimmed = startMs > 0 || endMs < full;
        onChange({
            trimStartMs: trimmed ? startMs : undefined,
            trimEndMs: trimmed ? endMs : undefined,
            gainDb: effectiveGainDb !== 0 ? effectiveGainDb : undefined,
        });
    }, [buffer, startMs, endMs, effectiveGainDb, onChange]);

    const stopPlayback = useCallback(() => {
        if (srcRef.current) {
            srcRef.current.onended = null;
            try {
                srcRef.current.stop();
            } catch {
                /* already stopped */
            }
            srcRef.current = null;
        }
        setPlaying(null);
        setPlayheadMs(null);
    }, []);

    // Tear down audio on unmount.
    useEffect(
        () => () => {
            stopPlayback();
            ctxRef.current?.close().catch(() => {});
            ctxRef.current = null;
        },
        [stopPlayback]
    );

    const playPreview = useCallback((mode: 'stock' | 'edited') => {
        const audio = mode === 'stock' ? targetBuffer : buffer;
        if (!audio) return;
        stopPlayback();
        if (playing === mode) return;
        const ctx = acquireCtx();
        if (ctx.state === 'suspended') void ctx.resume();
        const src = ctx.createBufferSource();
        src.buffer = audio;
        const gainNode = ctx.createGain();
        gainNode.gain.value = mode === 'stock' ? soundVolume : 10 ** (effectiveGainDb / 20) * soundVolume;
        src.connect(gainNode).connect(ctx.destination);

        const offset = mode === 'stock' ? 0 : startMs / 1000;
        const span = mode === 'stock' ? audio.duration : Math.max(0, (endMs - startMs) / 1000);
        const startedAt = ctx.currentTime;
        const repeat = loopSelection && mode === 'edited' && span > 0;
        if (repeat) {
            src.loop = true;
            src.loopStart = offset;
            src.loopEnd = offset + span;
            src.start(0, offset);
        } else src.start(0, offset, span);
        srcRef.current = src;
        setPlaying(mode);
        src.onended = () => {
            if (srcRef.current === src) stopPlayback();
        };
        const tick = () => {
            if (srcRef.current !== src) return;
            const elapsed = ctx.currentTime - startedAt;
            setPlayheadMs(startMs + (repeat ? elapsed % span : elapsed) * 1000);
            if (repeat || elapsed < span) requestAnimationFrame(tick);
        };
        if (mode === 'edited') requestAnimationFrame(tick);
    }, [buffer, targetBuffer, playing, stopPlayback, acquireCtx, effectiveGainDb, soundVolume, startMs, endMs, loopSelection]);

    // Stop a running preview if the window moves under it.
    useEffect(() => {
        if (playing) stopPlayback();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [startMs, endMs, buffer, targetBuffer, effectiveGainDb, loopSelection]);

    // Draw the waveform, the dimmed out-of-selection regions, and the playhead.
    useEffect(() => {
        const canvas = canvasRef.current;
        const cont = containerRef.current;
        if (!canvas || !cont || !peaks) return;
        const w = cont.clientWidth;
        const h = WAVE_HEIGHT;
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.max(1, Math.floor(w * dpr));
        canvas.height = Math.floor(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        const g = canvas.getContext('2d');
        if (!g) return;
        g.scale(dpr, dpr);
        g.clearRect(0, 0, w, h);

        const accent = themeColor('--color-accent', '#b07a3c');
        const muted = themeColor('--color-text-secondary', '#9a8a72');
        const mid = h / 2;
        const sx = durationMs ? (startMs / durationMs) * w : 0;
        const ex = durationMs ? (endMs / durationMs) * w : w;
        const barW = Math.max(1, w / peaks.length);

        for (let i = 0; i < peaks.length; i++) {
            const x = (i / peaks.length) * w;
            const amp = Math.max(0.5, peaks[i] * mid);
            g.fillStyle = x >= sx && x <= ex ? accent : muted;
            g.fillRect(x, mid - amp, barW, amp * 2);
        }
        g.fillStyle = 'rgba(0,0,0,0.28)';
        if (sx > 0) g.fillRect(0, 0, sx, h);
        if (ex < w) g.fillRect(ex, 0, w - ex, h);

        if (playheadMs != null && durationMs) {
            const px = (playheadMs / durationMs) * w;
            g.fillStyle = '#ffffff';
            g.fillRect(px - 0.5, 0, 1.5, h);
        }
    }, [peaks, startMs, endMs, durationMs, playheadMs, zoomed]);

    const trimBounds = (which: 'start' | 'end') => {
        const total = Math.round(durationMs);
        const minimumWindow = Math.min(total, MIN_WINDOW_MS);
        return which === 'start' ? [0, Math.max(0, endMs - minimumWindow)] : [startMs + minimumWindow, total];
    };

    const nudgeTrim = (which: 'start' | 'end') => (event: React.KeyboardEvent) => {
        const [min, max] = trimBounds(which);
        const current = which === 'start' ? startMs : endMs;
        const step = event.shiftKey ? 100 : 10;
        const next = { ArrowLeft: current - step, ArrowDown: current - step, ArrowRight: current + step, ArrowUp: current + step, Home: min, End: max }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        (which === 'start' ? setStartMs : setEndMs)(Math.max(min, Math.min(max, next)));
    };

    const dragHandle = useCallback(
        (which: 'start' | 'end') => (e: React.PointerEvent) => {
            e.preventDefault();
            const cont = containerRef.current;
            if (!cont || !durationMs) return;
            const move = (ev: PointerEvent) => {
                const rect = cont.getBoundingClientRect();
                const frac = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
                const ms = Math.round(frac * durationMs);
                if (which === 'start') {
                    setStartMs(Math.min(ms, endMs - MIN_WINDOW_MS));
                } else {
                    setEndMs(Math.max(ms, startMs + MIN_WINDOW_MS));
                }
            };
            const up = () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
        },
        [durationMs, startMs, endMs]
    );

    /** Put the handles and the loudness back where the seed opened them, so the
     *  starting point stays reachable after any amount of dragging. */
    const restoreSeed = useCallback(() => {
        if (!seeded) return;
        setStartMs(seeded.startMs);
        setEndMs(seeded.endMs);
        setManualGainDb(seeded.gainDb);
    }, [seeded]);

    const resetTrim = useCallback(() => {
        if (!buffer) return;
        setStartMs(0);
        setEndMs(Math.round(buffer.duration * 1000));
    }, [buffer]);

    if (decodeError) {
        return <p className="mt-2 text-2xs text-red-400">{decodeError}</p>;
    }
    if (!buffer) {
        return (
            <p className="mt-2 flex items-center gap-1.5 text-2xs text-text-secondary">
                <Loader2 size={12} className="animate-spin" />
                {t('foundry.sound.import.decoding', 'Reading audio...')}
            </p>
        );
    }

    const leftPct = durationMs ? (startMs / durationMs) * 100 : 0;
    const rightPct = durationMs ? (endMs / durationMs) * 100 : 100;
    const trimmed = startMs > 0 || endMs < Math.round(buffer.duration * 1000);
    const selectionPeaks = peaks?.slice(Math.floor(leftPct * peaks.length / 100), Math.ceil(rightPct * peaks.length / 100));
    const gain = 10 ** (effectiveGainDb / 20);
    const clippingRisk = selectionPeaks?.some(peak => peak * gain > 1);

    return (
        <div className="mt-2 space-y-2">
            {/* Waveform + draggable in/out handles */}
            <div className="overflow-x-auto">
            <div ref={containerRef} className="relative select-none" style={{ height: WAVE_HEIGHT, width: zoomed ? '300%' : '100%' }}>
                <canvas ref={canvasRef} className="block h-full w-full rounded-sm bg-bg-secondary" />
                <div
                    role="slider"
                    aria-label={t('foundry.sound.import.trimStart', 'Trim start')}
                    aria-valuemin={trimBounds('start')[0]}
                    aria-valuemax={trimBounds('start')[1]}
                    aria-valuenow={Math.round(startMs)}
                    onKeyDown={nudgeTrim('start')}
                    tabIndex={0}
                    onPointerDown={dragHandle('start')}
                    className="absolute top-0 z-10 h-full w-2 -translate-x-1/2 cursor-ew-resize rounded-sm bg-accent/80 hover:bg-accent"
                    style={{ left: `${leftPct}%` }}
                />
                <div
                    role="slider"
                    aria-label={t('foundry.sound.import.trimEnd', 'Trim end')}
                    aria-valuemin={trimBounds('end')[0]}
                    aria-valuemax={trimBounds('end')[1]}
                    aria-valuenow={Math.round(endMs)}
                    onKeyDown={nudgeTrim('end')}
                    tabIndex={0}
                    onPointerDown={dragHandle('end')}
                    className="absolute top-0 z-10 h-full w-2 -translate-x-1/2 cursor-ew-resize rounded-sm bg-accent/80 hover:bg-accent"
                    style={{ left: `${rightPct}%` }}
                />
            </div>
            </div>
            {loopSelection && (
                <div className="flex flex-wrap items-end gap-3 text-xs text-text-secondary">
                    {(['start', 'end'] as const).map(which => {
                        const [min, max] = trimBounds(which);
                        const value = which === 'start' ? startMs : endMs;
                        return <label key={which} className="grid gap-1">
                            {which === 'start' ? t('foundry.sound.swap.loopFrom') : t('foundry.sound.swap.loopTo')}
                            <input key={value} type="number" min={min} max={max} defaultValue={value}
                                className="w-28 rounded-sm border border-border bg-bg-secondary px-2 py-1 tabular-nums text-text-primary"
                                onKeyDown={event => {
                                    if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
                                }}
                                onBlur={({ currentTarget }) => {
                                    const ms = currentTarget.valueAsNumber;
                                    const next = Number.isFinite(ms) ? Math.min(max, Math.max(min, Math.round(ms))) : value;
                                    currentTarget.value = String(next);
                                    (which === 'start' ? setStartMs : setEndMs)(next);
                                }} />
                        </label>;
                    })}
                    <p className="min-w-36 flex-1">{t('foundry.sound.swap.loopWindow')}</p>
                </div>
            )}
            {/* Transport + trim readout */}
            <div className="flex flex-wrap items-center gap-2">
                <button
                    type="button"
                    onClick={() => playPreview('edited')}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-bg-tertiary text-accent transition-colors hover:bg-accent/15"
                    title={t('foundry.sound.import.playSelection', 'Play selection')}
                >
                    {playing === 'edited' ? <Pause size={14} /> : <Play size={14} className="translate-x-px" />}
                </button>
                <span className="text-2xs tabular-nums text-text-secondary">
                    {fmt(startMs)} - {fmt(endMs)}
                    <span className="text-text-secondary/60"> ({fmt(endMs - startMs)})</span>
                </span>
                <Button size="sm" variant="ghost" aria-pressed={zoomed} onClick={() => setZoomed(value => !value)}>
                    {zoomed ? t('foundry.sound.import.zoomOut') : t('foundry.sound.import.zoomIn')}
                </Button>
                {targetClipPath && <Button size="sm" variant="ghost" disabled={targetState === 'missing'} isLoading={targetState === 'loading'}
                    onClick={() => targetBuffer ? playPreview('stock') : setCompareRequested(true)}>
                    {playing === 'stock' ? t('foundry.sound.import.stopStock') : targetBuffer ? t('foundry.sound.import.playStock') : t('foundry.sound.import.loadStock')}
                </Button>}
                {trimmed && (
                    <button
                        type="button"
                        onClick={resetTrim}
                        className="ml-auto flex items-center gap-1 text-2xs text-text-secondary transition-colors hover:text-text-primary"
                        title={t('foundry.sound.import.resetTrim', 'Use the whole clip')}
                    >
                        <RotateCcw size={11} />
                        <span>{t('foundry.sound.import.reset', 'Reset')}</span>
                    </button>
                )}
            </div>
            {clippingRisk && <p className="text-xs text-state-warning">{t('foundry.sound.import.clippingRisk')}</p>}

            {/* What the seed did, when the editor was opened on an existing
                change. Says so even when the recorded window did not fit, which
                is the case a silent seed would hide. */}
            {seeded && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-text-secondary">
                    <span>
                        {seeded.fit === 'dropped'
                            ? t(
                                  'soundTools.seed.dropped',
                                  'The recorded trim window does not fit this clip, so the whole clip is selected. Set a new window with the handles.'
                              )
                            : seeded.fit === 'clamped'
                              ? t(
                                    'soundTools.seed.clamped',
                                    'The recorded trim window ran past the end of this clip, so it was pulled in to fit.'
                                )
                              : seeded.seededTrim || seeded.gainDb !== 0
                                ? t(
                                      'soundTools.seed.applied',
                                      'Opened on the recorded trim and loudness.'
                                  )
                                : t(
                                      'soundTools.seed.none',
                                      'Nothing was recorded to open on, so this is the whole clip at the original loudness.'
                                  )}
                    </span>
                    {initialEdits?.loop === 'on' && (
                        <span>{t('soundTools.seed.loopOn', 'The rebuild keeps looping on.')}</span>
                    )}
                    {initialEdits?.loop === 'off' && (
                        <span>{t('soundTools.seed.loopOff', 'The rebuild keeps looping off.')}</span>
                    )}
                    {(startMs !== seeded.startMs ||
                        endMs !== seeded.endMs ||
                        manualGainDb !== seeded.gainDb) && (
                        <button
                            type="button"
                            onClick={restoreSeed}
                            className="flex items-center gap-1 transition-colors hover:text-text-primary"
                        >
                            <RotateCcw size={11} />
                            <span>
                                {t('soundTools.seed.restore', 'Back to what was recorded')}
                            </span>
                        </button>
                    )}
                </div>
            )}

            {/* Normalizer */}
            {targetClipPath && (
                <label className="flex cursor-pointer items-center gap-2 text-2xs text-text-secondary">
                    <input
                        type="checkbox"
                        checked={normalize}
                        onChange={(e) => setNormalize(e.target.checked)}
                        className="accent-accent"
                    />
                    <Volume2 size={12} />
                    <span className="text-text-primary">
                        {t('foundry.sound.import.matchVolume', 'Match the original volume')}
                    </span>
                    {normalize && targetState === 'loading' && (
                        <Loader2 size={11} className="animate-spin" />
                    )}
                    {normalize && targetState === 'missing' && (
                        <span className="text-amber-500">
                            {t('foundry.sound.import.matchUnavailable', 'original unavailable')}
                        </span>
                    )}
                    {normalize && targetRms !== null && (
                        <span className="tabular-nums text-accent">
                            {gainDb >= 0 ? '+' : ''}
                            {gainDb.toFixed(1)} dB
                        </span>
                    )}
                </label>
            )}

            {/* Hand-dialed loudness, on top of the normalizer */}
            <div className="flex items-center gap-2 text-[11px] text-text-secondary">
                <span className="shrink-0 text-text-primary">
                    {t('foundry.sound.import.gain', 'Loudness')}
                </span>
                <input
                    type="range"
                    min={-MAX_GAIN_DB}
                    max={MAX_GAIN_DB}
                    step={0.5}
                    value={manualGainDb}
                    aria-label={t('foundry.sound.import.gain', 'Loudness')}
                    onChange={(e) => setManualGainDb(Number(e.target.value))}
                    className="min-w-0 flex-1 accent-accent"
                />
                <span className="w-14 shrink-0 text-right tabular-nums text-accent">
                    {effectiveGainDb >= 0 ? '+' : ''}
                    {effectiveGainDb.toFixed(1)} dB
                </span>
                {manualGainDb !== 0 && (
                    <button
                        type="button"
                        onClick={() => setManualGainDb(0)}
                        className="shrink-0 transition-colors hover:text-text-primary"
                        title={t('foundry.sound.import.resetGain', 'Back to the original loudness')}
                    >
                        <RotateCcw size={11} />
                    </button>
                )}
            </div>
        </div>
    );
}
