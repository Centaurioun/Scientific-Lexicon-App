import Link from 'next/link';
import { AppHeader } from '@/components/AppHeader';

export default function HomePage() {
  return (
    <>
      <AppHeader />
      <main className="shell">
        <header className="masthead">
          <p className="eyebrow">YOUR RESEARCH WORKSPACE</p>
          <h1>Work with scientific language</h1>
          <p className="lede">
            Find, organize and review scientific terminology without a mandatory document project.
            <span className="sr-only">TermForge</span>
          </p>
        </header>

        <section className="overview-grid-d" aria-label="TermForge task hubs">
          <article className="overview-card" data-testid="home-card-discover">
            <div>
              <p className="status-label">01 / DISCOVER</p>
              <h2>Find scientific terms</h2>
              <p>
                Load a document, discover candidates and review suggestions before adding terms to
                your library.
              </p>
            </div>
            <div className="hub-actions">
              <Link href="/extraction" className="btn btn-primary">
                Start an analysis
              </Link>
              <Link href="/turkish" className="btn btn-subtle">
                Turkish analysis
              </Link>
            </div>
          </article>

          <article className="overview-card" data-testid="home-card-lexicon">
            <div>
              <p className="status-label">02 / LEXICON</p>
              <h2>Manage your terminology</h2>
              <p>
                Find meanings, translations, variants and relations. Import a terminology list.
              </p>
            </div>
            <div className="hub-actions">
              <Link href="/library" className="btn btn-subtle">
                Open Lexicon
              </Link>
              <Link href="/enrichment" className="btn btn-subtle">
                Source enrichment
              </Link>
            </div>
          </article>

          <article className="overview-card" data-testid="home-card-studio">
            <div>
              <p className="status-label">03 / ACADEMIC STUDIO</p>
              <h2>Review a manuscript or translation</h2>
              <p>
                Check your terminology, compare English and Turkish texts and manage academic
                phrases.
              </p>
            </div>
            <div className="hub-actions">
              <Link href="/writing-qa" className="btn btn-subtle">
                Open Studio
              </Link>
              <Link href="/phrasebank" className="btn btn-subtle">
                Phrasebank
              </Link>
            </div>
          </article>

          <article className="overview-card" data-testid="home-card-data">
            <div>
              <p className="status-label">04 / DATA MANAGEMENT</p>
              <h2>Manage your data</h2>
              <p>
                Import, export and back up your library. Review recovery options separately.
              </p>
            </div>
            <div className="hub-actions">
              <Link href="/exchange" className="btn btn-subtle">
                Manage data
              </Link>
            </div>
          </article>
        </section>

        <footer className="stack-sm">
          <div>
            Local by default. External AI is optional and requires a separate review of what will be
            sent.
          </div>
          <div className="small muted">
            The production library starts empty. Synthetic fixtures only until G4 real-data
            readiness and S3 intake safeguards are satisfied.
          </div>
        </footer>
      </main>
    </>
  );
}
