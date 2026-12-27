import type { Metadata } from 'next';
import './globals.css';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { LiveAnnouncerProvider } from '@/components/LiveAnnouncerProvider';
import { AiSessionProvider } from '@/features/ai-session/AiSessionProvider';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import { GlobalSearchProvider } from '@/features/global-search/GlobalSearchProvider';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { ReviewInboxProvider } from '@/features/review-inbox/ReviewInboxProvider';
import { SemanticIndexProvider } from '@/features/semantic-index/SemanticIndexProvider';
import { isTrustedLoopbackHostEnabled } from '@/server/local-model/loopback-guard';

export const metadata: Metadata = {
  title: 'TermForge — Scientific Lexicon',
  description: 'Private, local-first scientific terminology workspace.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const loopbackHostEnabled = isTrustedLoopbackHostEnabled();
  return (
    <html lang="en">
      <body>
        <UiLocaleProvider>
          <LiveAnnouncerProvider>
            <AiSessionProvider>
              <LocalModelProvider loopbackHostEnabled={loopbackHostEnabled}>
                <DocumentContextProvider>
                  <SemanticIndexProvider>
                    <ReviewInboxProvider>
                      <GlobalSearchProvider>{children}</GlobalSearchProvider>
                    </ReviewInboxProvider>
                  </SemanticIndexProvider>
                </DocumentContextProvider>
              </LocalModelProvider>
            </AiSessionProvider>
          </LiveAnnouncerProvider>
        </UiLocaleProvider>
      </body>
    </html>
  );
}
