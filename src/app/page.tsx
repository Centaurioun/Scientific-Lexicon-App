import type { Metadata } from 'next';
import { HomeWorkspace } from '@/features/home/HomeWorkspace';

export const metadata: Metadata = {
  title: {
    absolute: 'Home — TermForge',
  },
  description: 'Start terminology discovery, lexicon curation, writing review, and local data management in TermForge.',
};

export default function HomePage() {
  return <HomeWorkspace />;
}
