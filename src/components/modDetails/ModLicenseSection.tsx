import { useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import DOMPurify from 'dompurify';
import { ChevronDown, ChevronRight, Scale } from 'lucide-react';
import type { GameBananaLicense } from '../../types/gamebanana';

/**
 * The author's permissions, for information only. Nothing in Grimoire is
 * blocked or warned about because of them.
 */
export function ModLicenseSection({ license, onLinkClick }: {
  license: GameBananaLicense;
  onLinkClick: (event: MouseEvent<HTMLElement>) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const groups = [
    { key: 'allowed', label: t('modDetails.license.allowed'), items: license.allowed },
    { key: 'ask', label: t('modDetails.license.ask'), items: license.ask },
    { key: 'denied', label: t('modDetails.license.denied'), items: license.denied },
  ].filter(group => group.items.length > 0);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <section data-mod-license>
      <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open}
        className="group mb-2 flex w-full cursor-pointer items-center gap-2 text-left">
        <Chevron className="h-3.5 w-3.5 shrink-0 text-text-secondary" aria-hidden />
        <Scale className="h-3.5 w-3.5 shrink-0 text-text-secondary" aria-hidden />
        <span className="text-xs font-semibold uppercase tracking-wide text-text-secondary transition-colors group-hover:text-text-primary">
          {t('modDetails.license.title')}
        </span>
      </button>
      {open && (
        <div className="space-y-3 rounded-lg border border-border bg-bg-tertiary/40 p-3 text-sm text-text-primary">
          {groups.map(group => (
            <div key={group.key}>
              <h4 className="mb-1 text-xs font-medium text-text-secondary">{group.label}</h4>
              <ul className="list-disc space-y-0.5 pl-5">
                {group.items.map(item => <li key={item}>{item}</li>)}
              </ul>
            </div>
          ))}
          {license.html && (
            // Images are dropped: license badges load from third-party hosts.
            <div className="text-xs text-text-secondary [&_a]:text-accent [&_a]:hover:underline" onClick={onLinkClick}
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(license.html, { FORBID_TAGS: ['img', 'style'], FORBID_ATTR: ['style'] }) }} />
          )}
        </div>
      )}
    </section>
  );
}
