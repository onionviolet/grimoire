import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { getHeroFacePosition, getHeroRenderPath, type HeroCategory } from '../../lib/lockerUtils';

export interface HeroStripItem { hero: HeroCategory; skins: number; active: boolean }

/** Every hero along the bottom of the hero page, so switching takes one click. */
export function HeroStrip({ items, currentId, onSelect }: {
  items: readonly HeroStripItem[]; currentId: number; onSelect: (hero: HeroCategory) => void;
}) {
  const { t } = useTranslation();
  const currentRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { currentRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [currentId]);
  // A vertical wheel does nothing on a sideways list. Registered by hand: React's wheel listener is passive.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      event.preventDefault();
      list.scrollLeft += event.deltaY;
    };
    list.addEventListener('wheel', onWheel, { passive: false });
    return () => list.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <nav aria-label={t('locker.hero.allHeroes')} className="always-dark shrink-0 border-t border-border bg-bg-primary" data-hero-strip>
      <div ref={listRef} className="flex gap-2 overflow-x-auto px-4 py-2 scrollbar-glass">
        {items.map(({ hero, skins, active }) => {
          const current = hero.id === currentId;
          const face = getHeroFacePosition(hero.name);
          return (
            <button key={hero.id} ref={current ? currentRef : undefined} type="button" title={hero.name}
              aria-current={current ? 'page' : undefined} onClick={() => { if (!current) onSelect(hero); }}
              aria-label={skins > 0 ? `${hero.name}: ${t('locker.hero.skinCount', { count: skins })}` : hero.name}
              className={`relative h-20 w-16 shrink-0 cursor-pointer overflow-hidden rounded-sm border bg-bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                current ? 'border-accent' : 'border-border hover:border-hl/30'}`}>
              <img src={getHeroRenderPath(hero.name)} alt="" loading="lazy" draggable={false}
                className={`h-full w-full object-cover transition-opacity ${active || current ? '' : 'opacity-50 hover:opacity-90'}`}
                style={{ objectPosition: `${face.x}% 20%` }} />
              {skins > 0 && <span className={`absolute bottom-1 left-1 rounded-sm bg-black/70 px-1 text-2xs tabular-nums ${active ? 'text-accent' : 'text-white'}`}>{skins}</span>}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
