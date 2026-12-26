'use client';

import Link from 'next/link';
import { AppHeader } from '@/components/AppHeader';
import { ContextualHelp } from '@/components/ContextualHelp';
import { useGlobalSearchSelector } from '@/features/global-search/GlobalSearchProvider';
import type { AllowedWorkspaceRoute, WorkspaceWritingMode } from '@/features/global-search/global-search-types';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

function HomeAction({ href, label, primary = false }: {
  readonly href: AllowedWorkspaceRoute;
  readonly label: string;
  readonly primary?: boolean;
}) {
  const navigateFromShell = useGlobalSearchSelector((s) => s.navigateFromShell);
  return <Link href={href} className={primary ? 'btn btn-primary' : 'btn btn-subtle'}
    onClick={event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey ||
          event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateFromShell({ kind: 'workspace-route', route: href, label }, event.currentTarget);
    }}>{label}</Link>;
}

function WritingAction({ mode, label }: {
  readonly mode: WorkspaceWritingMode;
  readonly label: string;
}) {
  const navigateFromShell = useGlobalSearchSelector((s) => s.navigateFromShell);
  return <button type="button" className="btn btn-subtle" onClick={event => {
    navigateFromShell({ kind: 'workspace-route', route: '/writing-qa',
      label, writingMode: mode }, event.currentTarget);
  }}>{label}</button>;
}

export default function HomePage() {
  const { t } = useUiLocale();
  return (
    <>
      <AppHeader />
      <main className="shell">
        <header className="masthead">
          <p className="eyebrow">{t('home.eyebrow')}</p>
          <h1>{t('home.title')}</h1>
          <p className="lede">{t('home.intro')}<span className="sr-only">TermForge</span></p>
        </header>
        <section className="overview-grid-d" aria-label={t('home.tasks')}>
          <article className="overview-card" data-testid="home-card-discover">
            <div>
              <p className="status-label">{t('nav.discover')}</p>
              <h2>{t('home.discoverTitle')}</h2>
              <p>{t('home.discoverBody')}</p>
              <ContextualHelp label={t('home.documentHelp')} description={t('home.documentHelpBody')}
                example={t('home.documentHelpExample')} testId="home-document-language-help" />
            </div>
            <div className="hub-actions">
              <HomeAction href="/extraction" label={t('home.start')} primary />
            </div>
          </article>
          <article className="overview-card" data-testid="home-card-lexicon">
            <div>
              <p className="status-label">{t('nav.lexicon')}</p>
              <h2>{t('home.lexiconTitle')}</h2>
              <p>{t('home.lexiconBody')}</p>
            </div>
            <div className="hub-actions"><HomeAction href="/library" label={t('home.manageTerms')} /></div>
          </article>
          <article className="overview-card" data-testid="home-card-review">
            <div>
              <p className="status-label">{t('nav.review')}</p>
              <h2>{t('home.reviewTitle')}</h2>
              <p>{t('home.reviewBody')}</p>
            </div>
            <div className="hub-actions"><HomeAction href="/enrichment" label={t('home.reviewTerms')} /></div>
          </article>
          <article className="overview-card" data-testid="home-card-studio">
            <div>
              <p className="status-label">{t('nav.writing')}</p>
              <h2>{t('home.writingTitle')}</h2>
              <p>{t('home.writingBody')}</p>
            </div>
            <div className="hub-actions">
              <WritingAction mode="single-document" label={t('home.checkManuscript')} />
              <WritingAction mode="bilingual-pair" label={t('home.compareTranslations')} />
            </div>
          </article>
          <article className="overview-card" data-testid="home-card-phrasebank">
            <div>
              <p className="status-label">{t('nav.phrasebank')}</p>
              <h2>{t('home.phraseTitle')}</h2>
              <p>{t('home.phraseBody')}</p>
            </div>
            <div className="hub-actions"><HomeAction href="/phrasebank" label={t('home.managePhrases')} /></div>
          </article>
          <article className="overview-card" data-testid="home-card-data">
            <div>
              <p className="status-label">{t('nav.data')}</p>
              <h2>{t('home.dataTitle')}</h2>
              <p>{t('home.dataBody')}</p>
            </div>
            <div className="hub-actions"><HomeAction href="/exchange" label={t('home.manageData')} /></div>
          </article>
        </section>
        <footer className="stack-sm">
          <div>{t('home.privacy')}</div>
          <div className="small muted">{t('home.testBoundary')}</div>
        </footer>
      </main>
    </>
  );
}
