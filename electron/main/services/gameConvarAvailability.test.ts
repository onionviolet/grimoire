import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getGameConvarAvailability, hasConvarName, resetGameConvarAvailabilityCache } from './gameConvarAvailability';

const names = (...list: string[]) => Buffer.from('\x00junk\x00' + list.map((name) => name + '\x00Some help text.\x00').join(''), 'latin1');

describe('game convar availability', () => {
    let game: string;
    const library = (parts: string[], bytes: Buffer) => {
        mkdirSync(join(game, ...parts.slice(0, -1)), { recursive: true });
        writeFileSync(join(game, ...parts), bytes);
    };
    const client = (bytes: Buffer) => library(['game', 'citadel', 'bin', 'win64', 'client.dll'], bytes);
    const server = (bytes: Buffer) => library(['game', 'citadel', 'bin', 'win64', 'server.dll'], bytes);

    beforeEach(() => {
        game = mkdtempSync(join(tmpdir(), 'convar-availability-'));
        resetGameConvarAvailabilityCache();
    });
    afterEach(() => rmSync(game, { recursive: true, force: true }));

    it('does not find a removed setting inside a longer one that remains', () => {
        const bytes = names('citadel_unit_status_allies_see_thru_walls_max_distance_old', 'xcitadel_flag');
        expect(hasConvarName(bytes, 'citadel_unit_status_allies_see_thru_walls')).toBe(false);
        expect(hasConvarName(bytes, 'citadel_flag')).toBe(false);
        expect(hasConvarName(names('citadel_flag'), 'citadel_flag')).toBe(true);
    });

    it('tells settings the game draws with from server-only and missing ones', async () => {
        client(names('citadel_damage_text_show_effectiveness', 'citadel_unit_status_allies_see_thru_walls'));
        server(names('minimap_update_rate_hz', 'citadel_damage_text_show_effectiveness'));
        expect(await getGameConvarAvailability(game, [
            'citadel_damage_text_show_effectiveness', 'citadel_unit_status_allies_see_thru_walls',
            'minimap_update_rate_hz', 'citadel_unit_status_use_v2',
        ])).toEqual({
            citadel_damage_text_show_effectiveness: 'client',
            citadel_unit_status_allies_see_thru_walls: 'client',
            minimap_update_rate_hz: 'server',
            citadel_unit_status_use_v2: 'missing',
        });
    });

    it('says nothing when the game files cannot be read', async () => {
        expect(await getGameConvarAvailability(null, ['citadel_flag'])).toBeNull();
        expect(await getGameConvarAvailability(game, ['citadel_flag'])).toBeNull();
        server(names('citadel_flag'));
        expect(await getGameConvarAvailability(game, ['citadel_flag'])).toBeNull();
    });

    it('checks again after a game update', async () => {
        client(names('citadel_flag'));
        expect(await getGameConvarAvailability(game, ['citadel_flag'])).toEqual({ citadel_flag: 'client' });
        client(names('citadel_other', 'padding so the size changes'));
        expect(await getGameConvarAvailability(game, ['citadel_flag'])).toEqual({ citadel_flag: 'missing' });
    });
});
