'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useOptionalGlobalSearch } from '@/features/global-search/GlobalSearchProvider';

export interface NavItem {
  href: string;
  label: string;
}

export const IMPLEMENTED_NAV_ITEMS: NavItem[] = [
  { href: '/extraction', label: 'Discover' },
  { href: '/library', label: 'Lexicon' },
  { href: '/writing-qa', label: 'Academic Studio' },
  { href: '/exchange', label: 'Data Management' },
];

export function routeMatchesHub(href: string, pathname: string): boolean {
  if (href === '/extraction') return ['/extraction', '/turkish'].includes(pathname);
  if (href === '/library') return ['/library', '/enrichment'].includes(pathname);
  if (href === '/writing-qa') return ['/writing-qa', '/phrasebank'].includes(pathname);
  if (href === '/exchange') return pathname === '/exchange';
  return pathname === href;
}

export function AppHeader({
  navItems = IMPLEMENTED_NAV_ITEMS,
  revision,
}: {
  navItems?: NavItem[];
  revision?: number | null;
}) {
  const pathname = usePathname();
  const globalSearch = useOptionalGlobalSearch();

  return (
    <header className="app-header">
      <div className="app-header-inner">
        <div className="brand-group">
          <Link href="/" className="brand-mark">
            TermForge
          </Link>
          <span className="brand-subtitle">SCIENTIFIC LEXICON</span>
        </div>

        <nav className="app-nav" aria-label="Workspace navigation">
          {navItems.map((item) => {
            const isActive = routeMatchesHub(item.href, pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={isActive ? 'nav-link active' : 'nav-link'}
                aria-current={isActive ? 'page' : undefined}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="header-meta">
          <button
            type="button"
            className={pathname === '/settings' ? 'nav-link active' : 'nav-link'}
            data-testid="settings-nav-trigger"
            aria-current={pathname === '/settings' ? 'page' : undefined}
            disabled={!globalSearch}
            onClick={(event) => globalSearch?.navigateFromShell(
              { kind: 'workspace-route', route: '/settings', label: 'Settings' },
              event.currentTarget,
            )}
          >
            Settings
          </button>
          <button
            type="button"
            className="global-search-trigger"
            data-testid="global-search-trigger"
            aria-label="Open Global Search (Cmd+K or Ctrl+K)"
            aria-keyshortcuts="Meta+K Control+K"
            aria-haspopup="dialog"
            aria-expanded={globalSearch?.isOpen ?? false}
            onClick={(event) => globalSearch?.openSearch(event.currentTarget)}
          >
            <span aria-hidden="true">⌕</span>
            <span>Search</span>
            <kbd className="global-search-kbd">⌘K / Ctrl+K</kbd>
          </button>
          <span className="small muted" data-testid="header-workspace-status">
            Local workspace · EN / TR
          </span>
          {typeof revision === 'number' && (
            <details className="small" style={{ display: 'inline-block' }}>
              <summary
                className="tag tag-mono"
                data-testid="header-revision"
                style={{ cursor: 'pointer', listStyle: 'none' }}
              >
                Rev {revision}
              </summary>
              <span className="muted small" style={{ marginLeft: '0.35rem' }}>
                Browser-local IndexedDB snapshot revision {revision}
              </span>
            </details>
          )}
        </div>
      </div>
    </header>
  );
}
