import type { Metadata } from 'next';
import { LibraryWorkspace } from '@/features/library/LibraryWorkspace';

export const metadata: Metadata = {
  title: 'Lexicon',
  description: 'Browse, search, and curate canonical scientific concepts and expressions.',
};

export default function LibraryPage() {
  return <LibraryWorkspace />;
}
