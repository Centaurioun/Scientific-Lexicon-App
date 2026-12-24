import type { Metadata } from 'next';
import { LibraryWorkspace } from '@/features/library/LibraryWorkspace';

export const metadata: Metadata = {
  title: 'Lexicon',
  description: 'Browse, curate, and organize canonical scientific concepts and expressions.',
};

export default function LibraryPage() {
  return <LibraryWorkspace />;
}
