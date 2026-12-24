import type { Metadata } from 'next';
import { HomeWorkspace } from '@/features/home/HomeWorkspace';

export const metadata: Metadata = {
  title: 'Home — TermForge',
  description: 'Find, organize, and review scientific terminology and academic language in one workspace.',
};

export default function HomePage() {
  return <HomeWorkspace />;
}
