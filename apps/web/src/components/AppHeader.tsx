import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  Link,
  type LinkProps,
  type Location,
  type Params,
  useLocation,
  useMatches,
} from 'react-router-dom';

import logoSoftDark from '../../assets/logo-mark-soft-dark.png';
import logoSoftLight from '../../assets/logo-mark-soft-light.png';
import { useTheme } from '../theme/themeContext';
import { GlobalSearch } from './GlobalSearch';
import { LanguageSelector } from './LanguageSelector';
import { NavMenu } from './NavMenu';
import { ThemeToggle } from './ThemeToggle';

/** The `handle` of a route whose page has a back link in the header. */
export interface BackLinkHandle {
  back: {
    link: (
      params: Params,
      location: Location,
    ) => Pick<LinkProps, 'to' | 'state'>;
    /** A translation key. */
    label: string;
  };
}

/**
 * Rendered once, in the layout route. A header in each page would be replaced
 * when the page has loaded, with the text and the focus of its search.
 */
export const AppHeader = () => {
  const { t } = useTranslation();
  const matches = useMatches();
  const location = useLocation();
  const match = matches[matches.length - 1];
  const back = (match.handle as BackLinkHandle | undefined)?.back;
  const { theme } = useTheme();
  const logoSrc = theme === 'dark' ? logoSoftDark : logoSoftLight;

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border bg-surface/80 backdrop-blur">
      <div className="container mx-auto flex h-app-header items-center justify-between px-4">
        <div className="flex items-center gap-2 sm:gap-3.5">
          {back && (
            <Link
              {...back.link(match.params, location)}
              className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3.5 py-2 text-sm font-semibold text-ink-soft transition-colors hover:text-ink hover:border-accent hover:bg-surface-2 shrink-0"
            >
              <ArrowLeft size={18} />
              <span className="max-sm:sr-only whitespace-nowrap">
                {t(back.label)}
              </span>
            </Link>
          )}
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-full bg-accent-soft px-3 py-1.5 hover:opacity-90 transition-opacity"
          >
            <img src={logoSrc} alt="" aria-hidden className="h-7 w-auto" />
            <span className="max-sm:sr-only font-display font-extrabold tracking-[-0.022em] text-accent-soft-ink text-xl">
              Athena
            </span>
          </Link>
        </div>

        <nav className="flex items-center gap-1 sm:gap-2 lg:gap-4">
          <GlobalSearch />
          <ThemeToggle />
          <LanguageSelector />
          <NavMenu />
        </nav>
      </div>
    </header>
  );
};
