import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { crc32 } from 'zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./modMerger', () => ({ runVpkmergeStdout: vi.fn(async () => '') }));
vi.mock('./vpk', () => ({ parseVpkDirectoryCached: vi.fn(() => []), readVpkEntryBytes: vi.fn(() => null) }));

import { panelTypeNamedIn, panelTypesInLayout, panoramaPanelUses, panoramaReferences, plainPanoramaSource, resetPanoramaReferencesForTests } from './panoramaDependencies';
import { parseVpkDirectoryCached, readVpkEntryBytes } from './vpk';

const HUD = 'panorama/layout/hud.vxml_c';

describe('panelTypesInLayout', () => {
    it('marks the top panel as the root and lists nested panels with their lines', () => {
        const text = [
            '<!-- xml reconstructed by vpkmerge -->',
            '<root>',
            '\t<styles><include src="s2r://panorama/styles/hud.vcss" /></styles>',
            '\t<CitadelHud>',
            '\t\t<Panel id="a" />',
            '\t\t<CitadelChatWheel id="ChatWheel" />',
            '\t</CitadelHud>',
            '</root>',
        ].join('\n');
        expect(panelTypesInLayout(HUD, text)).toEqual([
            { from: HUD, type: 'CitadelHud', line: 4, root: true },
            { from: HUD, type: 'Panel', line: 5, root: false },
            { from: HUD, type: 'CitadelChatWheel', line: 6, root: false },
        ]);
    });

    it('counts snippet bodies as created panels but never as the root (stock citadel_tarot_tile shape)', () => {
        const text = '<root><snippets><snippet name="TileStat"><Panel class="TileStat"><Label /></Panel></snippet></snippets>'
            + '<CitadelTarotTile><Image id="TileImage" /></CitadelTarotTile></root>';
        const uses = panelTypesInLayout('panorama/layout/tarot/citadel_tarot_tile.vxml_c', text);
        expect(uses.filter(use => use.root).map(use => use.type)).toEqual(['CitadelTarotTile']);
        expect(uses.filter(use => !use.root).map(use => use.type)).toEqual(['Panel', 'Label', 'Image']);
    });

    it('ignores commented-out panels, closing tags and non-layout files', () => {
        const text = '<root>\n<Hud>\n<!-- <CitadelChatWheel /> -->\n</Hud>\n</root>';
        expect(panelTypesInLayout(HUD, text).map(use => use.type)).toEqual(['Hud']);
        expect(panelTypesInLayout('panorama/styles/hud.vcss_c', '<Panel>')).toEqual([]);
    });
});

describe('panelTypeNamedIn', () => {
    const binary = Buffer.from('\0CitadelDamageImpact\0xCitadelChatWheelPanel\0Label\0', 'latin1');

    it('matches a whole name and not one inside a longer identifier', () => {
        expect(panelTypeNamedIn('CitadelDamageImpact', [binary])).toBe(true);
        expect(panelTypeNamedIn('Label', [binary])).toBe(true);
        expect(panelTypeNamedIn('CitadelChatWheel', [binary])).toBe(false);
    });

    it('searches every binary given', () => {
        expect(panelTypeNamedIn('CitadelRadialAbilities', [binary, Buffer.from('\0CitadelRadialAbilities\0')])).toBe(true);
        expect(panelTypeNamedIn('CitadelRadialAbilities', [])).toBe(false);
    });
});

/** A compiled resource with one unrelated block before DATA, as the real files have. */
function resource(data: Buffer): Buffer {
    const header = Buffer.alloc(16 + 24 + 4);
    header.writeUInt32LE(header.length + data.length, 0);
    header.writeUInt16LE(12, 4);
    header.writeUInt32LE(8, 8);
    header.writeUInt32LE(2, 12);
    header.write('RED2', 16, 'latin1');
    header.writeUInt32LE(40 - 20, 20);
    header.writeUInt32LE(4, 24);
    header.write('DATA', 28, 'latin1');
    header.writeUInt32LE(44 - 32, 32);
    header.writeUInt32LE(data.length, 36);
    return Buffer.concat([header, data]);
}

function plainLayout(text: string): Buffer {
    const body = Buffer.from(text, 'utf8');
    const head = Buffer.alloc(6);
    head.writeUInt32LE(crc32(body), 0);
    return resource(Buffer.concat([head, body]));
}

const INTENTS = 'panorama/layout/hud_playerintents.vxml_c';
const SCRIPT = 'panorama/scripts/utils.vts_c';
const XML = '<root>\n<styles><include src="s2r://panorama/styles/gone.vcss" /></styles>\n<Panel>\n<CitadelGone id="bot\u00e3o" />\n</Panel>\n</root>';

describe('plainPanoramaSource', () => {
    it('reads an uncompressed layout and an uncompressed script', () => {
        expect(plainPanoramaSource(INTENTS, plainLayout(XML))).toBe(XML);
        expect(plainPanoramaSource(SCRIPT, resource(Buffer.from('// utils')))).toBe('// utils');
    });

    it('rejects damaged, truncated and packed content', () => {
        const damaged = plainLayout(XML);
        damaged[damaged.length - 3] ^= 1;
        expect(plainPanoramaSource(INTENTS, damaged)).toBeNull();
        expect(plainPanoramaSource(INTENTS, plainLayout(XML).subarray(0, -1))).toBeNull();
        expect(plainPanoramaSource(INTENTS, Buffer.from('short'))).toBeNull();
        expect(plainPanoramaSource(SCRIPT, resource(Buffer.from([0x05, 0, 0x33, 0x56])))).toBeNull();
        expect(plainPanoramaSource(SCRIPT, resource(Buffer.alloc(0)))).toBeNull();
    });
});

describe('a pack vpkmerge leaves undecoded', () => {
    let dir: string;
    let vpk: string;
    beforeEach(() => {
        resetPanoramaReferencesForTests();
        dir = mkdtempSync(join(tmpdir(), 'panorama-plain-'));
        vpk = join(dir, 'pak46_dir.vpk');
        writeFileSync(vpk, 'x');
        vi.mocked(parseVpkDirectoryCached).mockReturnValue([INTENTS, SCRIPT, 'panorama/images/logo.vtex_c']);
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    it('still yields its includes and panel types, so a broken one is caught', async () => {
        vi.mocked(readVpkEntryBytes).mockImplementation((_, path) => path === INTENTS ? plainLayout(XML) : resource(Buffer.from('// utils')));
        expect(await panoramaReferences(vpk, [INTENTS, SCRIPT])).toEqual([{ from: INTENTS, to: 'panorama/styles/gone.vcss_c', kind: 'include' }]);
        expect((await panoramaPanelUses(vpk))?.map(use => use.type)).toEqual(['Panel', 'CitadelGone']);
    });

    it('stays unreadable when one file is damaged', async () => {
        const damaged = plainLayout(XML);
        damaged[damaged.length - 3] ^= 1;
        vi.mocked(readVpkEntryBytes).mockImplementation((_, path) => path === INTENTS ? damaged : resource(Buffer.from('// utils')));
        expect(await panoramaReferences(vpk, [INTENTS, SCRIPT])).toBeNull();
    });
});
