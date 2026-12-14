import { describe, expect, it, vi } from 'vitest';

vi.mock('./modMerger', () => ({ runVpkmergeStdout: vi.fn() }));

import { panelTypeNamedIn, panelTypesInLayout } from './panoramaDependencies';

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
