import { describe, expect, it, vi } from 'vitest';

vi.mock('./modDatabase', () => ({ getCachedCategoryTree: vi.fn(), saveCachedCategoryTree: vi.fn() }));
import { parseLicense } from './gamebanana';

describe('parseLicense', () => {
    it('maps the GameBanana checklist and text', () => {
        expect(parseLicense(' <b>CC</b> ', { yes: ['Download'], ask: ['Modify'], no: ['Sell'] }))
            .toEqual({ allowed: ['Download'], ask: ['Modify'], denied: ['Sell'], html: '<b>CC</b>' });
    });
    it('reads a missing group as empty and no license at all as undefined', () => {
        expect(parseLicense('', { yes: ['Download'] })).toEqual({ allowed: ['Download'], ask: [], denied: [] });
        for (const checklist of [null, undefined, [], {}, { yes: [''] }]) expect(parseLicense('', checklist)).toBeUndefined();
    });
});
