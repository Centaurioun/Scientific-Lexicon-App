'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useOptionalGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import { isAllowedWorkspaceRoute } from '@/features/global-search/global-search-types';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { WORKSPACE_DESTINATIONS, getWorkspaceDestination, translate } from '@/features/ui-locale/locale-catalog';
import { makeBackgroundInert } from '@/components/modal-inert';

export interface NavItem {
  href: string;
  label: string;
}

export const IMPLEMENTED_NAV_ITEMS: NavItem[] = WORKSPACE_DESTINATIONS.map(item => ({
  href: item.href, label: translate('en', item.labelKey),
}));

export function routeMatchesHub(href: string, pathname: string): boolean {
  return href === pathname;
}

const DRAWER_FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

function getVisibleFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(DRAWER_FOCUSABLE_SELECTOR)).filter(
    (element) => element.getClientRects().length > 0 && !element.closest('[inert]'),
  );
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
  const isGlobalSearchOpen = globalSearch?.isOpen ?? false;
  const { state: modelState, runtimeState } = useLocalModel();
  const { locale, setLocale, t } = useUiLocale();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const navDrawerRef = useRef<HTMLDivElement>(null);
  const wasMenuOpenRef = useRef(false);
  const activeDestination = getWorkspaceDestination(pathname ?? '');
  const activeLabel = activeDestination ? t(activeDestination.labelKey) : t('shell.workspace');

  useEffect(() => {
    setMenuOpen(false);
    if (typeof document !== 'undefined') {
      const mainEl = document.querySelector('main');
      if (mainEl && !mainEl.id) {
        mainEl.id = 'main-workspace';
      }
    }
  }, [pathname]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia('(min-width: 1100px)');
    const handleViewportChange = (event: MediaQueryListEvent | MediaQueryList) => {
      if (event.matches) {
        setMenuOpen(false);
      }
    };
    handleViewportChange(mediaQuery);
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleViewportChange);
      return () => mediaQuery.removeEventListener('change', handleViewportChange);
    }
    mediaQuery.addListener(handleViewportChange);
    return () => mediaQuery.removeListener(handleViewportChange);
  }, []);

  useEffect(() => {
    if (!menuOpen || isGlobalSearchOpen) return;
    return makeBackgroundInert(navDrawerRef.current, {
      exclude: [menuToggle.current],
    });
  }, [menuOpen, isGlobalSearchOpen]);

  useEffect(() => {
    if (menuOpen && !wasMenuOpenRef.current) {
      wasMenuOpenRef.current = true;
      if (!isGlobalSearchOpen) {
        const focusable = getVisibleFocusableElements(navDrawerRef.current);
        focusable[0]?.focus();
      }
    } else if (!menuOpen && wasMenuOpenRef.current) {
      wasMenuOpenRef.current = false;
      const toggle = menuToggle.current;
      if (
        !isGlobalSearchOpen &&
        toggle &&
        toggle.isConnected &&
        toggle.getClientRects().length > 0 &&
        !toggle.closest('[inert]')
      ) {
        toggle.focus();
      }
    }
  }, [menuOpen, isGlobalSearchOpen]);

  useEffect(() => {
    if (!menuOpen || isGlobalSearchOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuOpen(false);
        return;
      }
      if (event.key === 'Tab' && navDrawerRef.current) {
        const focusable = getVisibleFocusableElements(navDrawerRef.current);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (event.shiftKey) {
          if (!active || active === first || !navDrawerRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !navDrawerRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [menuOpen, isGlobalSearchOpen]);

  function handleSkipToMain(event: MouseEvent<HTMLAnchorElement>) {
    if (typeof document === 'undefined') return;
    const mainEl =
      document.getElementById('main-workspace') ?? document.querySelector('main');
    if (mainEl instanceof HTMLElement) {
      event.preventDefault();
      if (!mainEl.id) mainEl.id = 'main-workspace';
      if (!mainEl.hasAttribute('tabindex')) {
        mainEl.setAttribute('tabindex', '-1');
      }
      mainEl.focus();
    }
  }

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
    }
  }

  return (
    <header className="app-header unified-app-header">
      <a
        href="#main-workspace"
        className="skip-to-main-link"
        data-testid="skip-to-main-link"
        onClick={handleSkipToMain}
      >
        {locale === 'tr' ? 'Ana içeriğe geç' : 'Skip to main content'}
      </a>
      <div className="unified-rail" data-testid="workspace-navigation-rail">
        <div className="brand-group">
          <Link href="/" className="brand-mark"
            onClick={event => followWorkspace(event, '/', t('nav.home'))}>TermForge</Link>
          <span className="brand-subtitle">{t('shell.brandSubtitle')}</span>
          <button ref={menuToggle} type="button" className="workspace-menu-toggle btn"
            data-testid="workspace-menu-toggle" aria-expanded={menuOpen}
            aria-controls="workspace-navigation"
            onClick={() => setMenuOpen(open => !open)}>
            {t(menuOpen ? 'shell.closeMenu' : 'shell.menu')}
          </button>
        </div>

        <div
          ref={navDrawerRef}
          role={menuOpen ? 'dialog' : undefined}
          aria-modal={menuOpen ? 'true' : undefined}
          aria-label={menuOpen ? t('shell.navigation') : undefined}
        >
          <nav id="workspace-navigation" className="app-nav unified-nav"
            data-menu-open={menuOpen} aria-label={t('shell.navigation')}>
            {navItems.filter(item => isAllowedWorkspaceRoute(item.href)).map(item => {
              const destination = getWorkspaceDestination(item.href);
              const label = destination ? t(destination.labelKey) : item.label;
              const active = routeMatchesHub(item.href, pathname);
              return (
                <div key={item.href} className="workspace-nav-entry"
                  data-quick-settings={item.href === '/settings' ? 'true' : undefined}>
                  {destination?.groupKey && (
                    <div className="workspace-nav-group">{t(destination.groupKey)}</div>
                  )}
                  <Link href={item.href}
                    className={active ? 'nav-link active' : 'nav-link'}
                    aria-current={active ? 'page' : undefined}
                    data-testid={item.href === '/settings' ? 'settings-nav-trigger' : item.href==='/enrichment'?'nav-enrichment-link':item.href==='/phrasebank'?'nav-phrasebank-link':item.href==='/writing-qa'?'nav-writing-qa-link':item.href==='/turkish'?'nav-turkish-link':undefined}
                    onClick={event => followWorkspace(event, item.href, label)}>
                    {label}
                  </Link>
                </div>
              );
            })}
          </nav>
        </div>

        <div className="workspace-rail-status">
          <span className="workspace-nav-group">{t('shell.localWorkspace')}</span>
          <span data-testid="shell-model-state" data-model-status={modelState.status}>
            {t('shell.model')}: {t(`install.${modelState.status}`)}
          </span>
          <span data-testid="shell-runtime-state" data-runtime-status={runtimeState.status}>
            {t('shell.runtime')}: {t(`runtime.${runtimeState.status}`)}
            {runtimeState.backend !== 'none' ? ` · ${runtimeState.backend.toUpperCase()}` : ''}
          </span>
          <span>{t('shell.defaultSearch')}</span>
        </div>
      </div>

      <div className="app-header-inner unified-topbar">
        <span className="workspace-breadcrumb">{t('shell.workspace')} / <strong>{activeLabel}</strong></span>
        <div className="header-meta">
          <button type="button" className="global-search-trigger"
            data-testid="global-search-trigger" aria-label={t('shell.openSearch')}
            aria-keyshortcuts="Meta+K Control+K" aria-haspopup="dialog"
            aria-expanded={isGlobalSearchOpen}
            onClick={event => globalSearch?.openSearch(event.currentTarget)}>
            <span aria-hidden="true">⌕</span>
            <span>{t('shell.search')}</span>
            <kbd className="global-search-kbd">⌘K / Ctrl+K</kbd>
          </button>
          <div className="ui-locale-control" role="group" aria-label={t('shell.language')}>
            <button type="button" lang="en" data-testid="ui-locale-en"
              aria-pressed={locale === 'en'} onClick={() => setLocale('en')}>English</button>
            <button type="button" lang="tr" data-testid="ui-locale-tr"
              aria-pressed={locale === 'tr'} onClick={() => setLocale('tr')}>Türkçe</button>
          </div>
          <span className="small muted" data-testid="header-workspace-status">{t('shell.localWorkspace')}</span>
          {typeof revision === 'number' && (
            <details className="small header-technical-details">
              <summary className="tag">{t('shell.details')}</summary>
              <span className="muted small">{t('shell.revisionDetails')}:
                {' '}<span data-testid="header-revision">Rev {revision}</span>
              </span>
            </details>
          )}
        </div>
      </div>
    </header>
  );
}
