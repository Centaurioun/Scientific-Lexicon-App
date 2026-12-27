import type { Metadata } from 'next';
import { ExtractionWorkspace } from '@/features/extraction/ExtractionWorkspace';

export const metadata: Metadata = {
  title: 'Discover',
  description: 'Extract and review candidate scientific terminology from session documents.',
};

export default function ExtractionPage() {
  return <ExtractionWorkspace />;
}
