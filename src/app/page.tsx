import Link from 'next/link';
import { AppHeader } from '@/components/AppHeader';

export default function HomePage() {
  return (
    <>
      <AppHeader />
      <main className="shell">
        <header className="masthead">
          <p className="eyebrow">SCIENTIFIC LEXICON</p>
          <h1>TermForge</h1>
          <p className="lede">
            A private, local-first concept-centric workbench for scientific terminology in English
            and Turkish. All canonical records, local NLP candidate discovery, exports, and backups
            remain inside your browser.
          </p>
        </header>

        <section className="overview-grid" aria-label="TermForge task hubs">
          <article className="overview-card">
            <div>
              <p className="status-label">DISCOVER</p>
              <h2>Find scientific terminology</h2>
              <p>
                Inspect English, Turkish, and mixed-language candidates with source context, then
                move reviewed terms into your lexicon.
              </p>
            </div>
            <div className="hub-actions">
              <Link href="/extraction" className="btn btn-primary">
                Terminology discovery
              </Link>
              <Link href="/turkish" className="btn btn-subtle">
                Turkish analysis
              </Link>
            </div>
          </article>

          <article className="overview-card">
            <div>
              <p className="status-label">LEXICON</p>
              <h2>Manage concepts and evidence</h2>
              <p>
                Review canonical concepts, multilingual expressions, provenance, domains, and
                source enrichment through the existing approval flow.
              </p>
            </div>
            <div className="hub-actions">
              <Link href="/library" className="btn btn-primary">
                Concept library
              </Link>
              <Link href="/enrichment" className="btn btn-subtle">
                Source enrichment
              </Link>
            </div>
          </article>

          <article className="overview-card">
            <div>
              <p className="status-label">ACADEMIC STUDIO</p>
              <h2>Write and compare scientific text</h2>
              <p>
                Use English and Turkish Writing QA, editorial profiles, Phrasebank, and reviewed
                bilingual comparison in one workflow.
              </p>
            </div>
            <div className="hub-actions">
              <Link href="/writing-qa" className="btn btn-primary">
                Writing QA
              </Link>
              <Link href="/phrasebank" className="btn btn-subtle">
                Phrasebank
              </Link>
            </div>
          </article>

          <article className="overview-card">
            <div>
              <p className="status-label">DATA &amp; RECOVERY</p>
              <h2>Move and protect your data</h2>
              <p>
                Import and export supported formats, create backups, restore, migrate, and inspect
                local data integrity.
              </p>
            </div>
            <div>
              <Link href="/exchange" className="btn btn-primary">
                Import, export &amp; recovery
              </Link>
            </div>
          </article>
        </section>

        <footer>
          The production library starts empty. Synthetic fixtures only until G4 real-data readiness
          and S3 intake safeguards are satisfied.
        </footer>
      </main>
    </>
  );
}
