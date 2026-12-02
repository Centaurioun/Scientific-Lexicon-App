import type { Metadata } from 'next';
import './globals.css';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';

export const metadata: Metadata = {
  title: 'TermForge — Scientific Lexicon',
  description: 'Private, local-first scientific terminology workspace.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body><DocumentContextProvider>{children}</DocumentContextProvider></body>
    </html>
  );
}
