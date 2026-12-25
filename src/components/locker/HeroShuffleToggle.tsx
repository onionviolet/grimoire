import { useTranslation } from 'react-i18next';
import { useAppStore } from '../../stores/appStore';
import { Button } from '../common/ui';

export default function HeroShuffleToggle({ heroName }: { heroName: string }) {
  const { t } = useTranslation();
  const enabled = useAppStore(s => s.shuffleOnLaunch);
  const paused = useAppStore(s => s.pausedShuffleHeroes.has(heroName));
  const toggle = useAppStore(s => s.toggleHeroShufflePaused);
  if (!enabled && !paused) return null;
  return <Button variant="secondary" className="w-full" onClick={() => toggle(heroName)}>
    {paused ? t('locker.hero.resumeShuffle', { hero: heroName }) : t('locker.hero.pauseShuffle', { hero: heroName })}
  </Button>;
}
