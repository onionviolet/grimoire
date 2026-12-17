import { describe, expect, it } from 'vitest';
import { editDistance, heroNamed, parseSearchQuery, splitHero, Vocabulary } from './searchQuery';

describe('parseSearchQuery', () => {
  it('keeps plain words and quoted phrases', () => {
    expect(parseSearchQuery('blue "bunny suit"').terms).toEqual([{ text: 'blue', phrase: false }, { text: 'bunny suit', phrase: true }]);
  });

  it('reads every operator', () => {
    const query = parseSearchQuery('by:ertplay hero:"grey talon" type:sound is:trashed is:sfw likes:>50 likes:<=90 -hud -"top bar"');
    expect(query).toMatchObject({ by: ['ertplay'], hero: 'Grey Talon', sections: ['Sound'], removed: true, nsfw: false, minLikes: 51, maxLikes: 90, excluded: ['hud', 'top bar'], terms: [] });
  });

  it('turns dates into whole periods', () => {
    const at = (...parts: [number, number, number]) => new Date(...parts).getTime() / 1000;
    expect(parseSearchQuery('added:2026-12')).toMatchObject({ after: at(2026, 11, 1), before: at(2027, 0, 1) - 1 });
    expect(parseSearchQuery('after:2026-10-05 before:2026-11')).toMatchObject({ after: at(2026, 9, 5), before: at(2026, 10, 1) - 1 });
  });

  it('treats an operator it cannot read as ordinary words', () => {
    for (const text of ['Deadlock:Reborn', 'hero:nobody', 'likes:many', 'after:soon', 'is:cool', 'type:hat']) {
      const query = parseSearchQuery(text);
      expect(query.terms.map(term => term.text)).toEqual([text]);
      expect(query.minLikes ?? query.after ?? query.hero).toBeUndefined();
    }
  });
});

describe('heroes in a search', () => {
  it('knows full names, aliases and short names', () => {
    expect(['Grey Talon', 'gt', 'geist', 'mo and krill', 'nurse harrow'].map(heroNamed)).toEqual(['Grey Talon', 'Grey Talon', 'Lady Geist', 'Mo & Krill', 'Nurse Harrow']);
    expect(heroNamed('hazelnut')).toBeNull();
  });

  it('takes the longest name out of the words', () => {
    const { hero, rest } = splitHero(parseSearchQuery('robot grey talon blue').terms);
    expect([hero, rest.map(term => term.text)]).toEqual(['Grey Talon', ['robot', 'blue']]);
  });
});

describe('Vocabulary', () => {
  const words = Vocabulary.from(['QOL Lock', 'Lock screen', 'Vindicta bunny', 'Vindicta red', 'Yoruichi Calico', 'Minimap']);
  it('splits joined words and fixes close spellings, commonest first', () => {
    expect(words.suggest('qollock')).toEqual(['qol lock']);
    expect(words.suggest('vindcita')).toEqual(['vindicta']);
    expect(Vocabulary.from(['yoruichi', 'yoru yoru', 'chi chi']).suggest('yoruchi')).toEqual(['yoruichi', 'yoru chi']);
  });
  it('does not guess at short words, numbers or nonsense', () => {
    expect(['lok', '2026', 'xyzzyplugh'].map(word => words.suggest(word))).toEqual([[], [], []]);
  });
  it('finds prefixes', () => expect([words.startsAny('yoru'), words.startsAny('zzz')]).toEqual([true, false]));
  it('counts a swap as one edit and stops at the limit', () => expect([editDistance('haze', 'hzae', 2), editDistance('haze', 'wraith', 2)]).toEqual([1, 3]));
});
