'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useOptionalGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import { isAllowedWorkspaceRoute } from '@/features/global-search/global-search-types';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';

export interface NavItem {
  href: string;
  label: string;
}

export const IMPLEMENTED_NAV_ITEMS: NavItem[] = [
  { href: '/', label: 'Home' },
  { href: '/extraction', label: 'Discover' },
  { href: '/library', label: 'Lexicon' },
  { href: '/enrichment', label: 'Review & Improve' },
  { href: '/writing-qa', label: 'Writing Studio' },
  { href: '/phrasebank', label: 'Phrasebank' },
  { href: '/turkish', label: 'Turkish Tools' },
  { href: '/exchange', label: 'Data Management' },
  { href: '/settings', label: 'Settings' },
];

const GROUPS: Readonly<Record<string, string>> = {
  '/extraction': 'Terminology',
  '/writing-qa': 'Academic tools',
  '/exchange': 'Workspace',
};

export function routeMatchesHub(href: string, pathname: string): boolean {
  return href === pathname;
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
  const { state: modelState, runtimeState } = useLocalModel();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const activeLabel = navItems.find(item => routeMatchesHub(item.href, pathname))?.label
    ?? 'Workspace';

  useEffect(() => { setMenuOpen(false); }, [pathname]);

  function followWorkspace(event: MouseEvent<HTMLAnchorElement>, href: string, label: string) {
    // Preserve real link semantics for opening a separate tab or window.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey ||
        event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!isAllowedWorkspaceRoute(href)) {
      event.preventDefault();
      return;
    }
    if (!globalSearch) return;
    event.preventDefault();
    const followed = globalSearch.navigateFromShell(
      { kind: 'workspace-route', route: href, label }, event.currentTarget,
    );
    if (followed && href === pathname && menuOpen) {
      setMenuOpen(false);
      menuToggle.current?.focus();
    }
  }

  function closeMenu() {
    setMenuOpen(false);
    menuToggle.current?.focus();
  }

  return (
    <header
      className="app-header unified-app-header"
      onKeyDown={event => {
        if (event.key === 'Escape' && menuOpen && !globalSearch?.isOpen) {
          event.preventDefault();
          closeMenu();
        }
      }}
    >
      <div className="unified-rail" data-testid="workspace-navigation-rail">
        <div className="brand-group">
          <Link href="/" className="brand-mark"
            onClick={event => followWorkspace(event, '/', 'Home')}>TermForge</Link>
          <span className="brand-subtitle">Scientific workbench</span>
          <button ref={menuToggle} type="button" className="workspace-menu-toggle btn"
            data-testid="workspace-menu-toggle" aria-expanded={menuOpen}
            aria-controls="workspace-navigation"
            onClick={() => setMenuOpen(open => !open)}>
            {menuOpen ? 'Close menu' : 'Menu'}
          </button>
        </div>

        <nav id="workspace-navigation" className="app-nav unified-nav"
          data-menu-open={menuOpen} aria-label="Workspace navigation">
          {navItems.filter(item => isAllowedWorkspaceRoute(item.href)).map(item => {
            const active = routeMatchesHub(item.href, pathname);
            return (
              <div key={item.href} className="workspace-nav-entry"
                data-quick-settings={item.href === '/settings' ? 'true' : undefined}>
                {GROUPS[item.href] && (
                  <div className="workspace-nav-group">{GROUPS[item.href]}</div>
                )}
                <Link href={item.href}
                  className={active ? 'nav-link active' : 'nav-link'}
                  aria-current={active ? 'page' : undefined}
                  data-testid={item.href === '/settings' ? 'settings-nav-trigger' : undefined}
                  onClick={event => followWorkspace(event, item.href, item.label)}>
                  {item.label}
                </Link>
              </div>
            );
          })}
        </nav>

        <div className="workspace-rail-status">
          <span className="workspace-nav-group">Local workspace</span>
          <span data-testid="shell-model-state">Model: {modelState.statusLabel}</span>
          <span data-testid="shell-runtime-state">Runtime: {runtimeState.statusLabel}</span>
          <span>Default: exact + lexical</span>
        </div>
      </div>

      <div className="app-header-inner unified-topbar">
        <span className="workspace-breadcrumb">Workspace / <strong>{activeLabel}</strong></span>
        <div className="header-meta">
          <button
            type="button"
            className="global-search-trigger"
            data-testid="global-search-trigger"
            aria-label="Open Global Search (Cmd+K or Ctrl+K)"
            aria-keyshortcuts="Meta+K Control+K"
            aria-haspopup="dialog"
            aria-expanded={globalSearch?.isOpen ?? false}
            onClick={event => globalSearch?.openSearch(event.currentTarget)}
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
              <summary className="tag tag-mono" data-testid="header-revision"
                style={{ cursor: 'pointer', listStyle: 'none' }}>Rev {revision}</summary>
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
