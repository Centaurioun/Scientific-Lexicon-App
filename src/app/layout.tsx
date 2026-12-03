import type { Metadata } from 'next';
import './globals.css';
import { AiSessionProvider } from '@/features/ai-session/AiSessionProvider';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';

export const metadata: Metadata = {
  title: 'TermForge — Scientific Lexicon',
  description: 'Private, local-first scientific terminology workspace.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <AiSessionProvider>
          <DocumentContextProvider>{children}</DocumentContextProvider>
        </AiSessionProvider>
      </body>
    </html>
  );
}
