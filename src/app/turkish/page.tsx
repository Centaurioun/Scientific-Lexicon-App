import type { Metadata } from 'next';
import { TurkishWorkspace } from '@/features/turkish/TurkishWorkspace';

export const metadata: Metadata = {
  title: 'Turkish Word Analysis',
  description: 'Analyze Turkish scientific morphology, roots, and inflectional patterns.',
};

export default function TurkishPage() {
  return <TurkishWorkspace />;
}
