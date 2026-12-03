import type { Metadata } from 'next';
import './globals.css';
import { AiSessionProvider } from '@/features/ai-session/AiSessionProvider';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { SemanticIndexProvider } from '@/features/semantic-index/SemanticIndexProvider';

export const metadata: Metadata = {
  title: 'TermForge — Scientific Lexicon',
  description: 'Private, local-first scientific terminology workspace.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <AiSessionProvider>
          <LocalModelProvider>
            <DocumentContextProvider>
              <SemanticIndexProvider>{children}</SemanticIndexProvider>
            </DocumentContextProvider>
          </LocalModelProvider>
        </AiSessionProvider>
      </body>
    </html>
  );
}
