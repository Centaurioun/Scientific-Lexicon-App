import type { Metadata } from 'next';
import { TurkishWorkspace } from '@/features/turkish/TurkishWorkspace';

export const metadata: Metadata = {
  title: 'Turkish Word Analysis',
  description: 'Inspect Turkish scientific terminology morphology and surface forms.',
};

export default function TurkishPage() {
  return <TurkishWorkspace />;
}
