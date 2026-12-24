import type { Metadata } from 'next';
import { PhrasebankWorkspace } from '@/features/phrasebank/PhrasebankWorkspace';

export const metadata: Metadata = {
  title: 'Phrasebank',
  description: 'Collect reusable academic phrases, collocations, and editorial rules.',
};

export default function PhrasebankPage() {
  return <PhrasebankWorkspace />;
}
