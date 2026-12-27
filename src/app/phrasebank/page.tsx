import type { Metadata } from 'next';
import { PhrasebankWorkspace } from '@/features/phrasebank/PhrasebankWorkspace';

export const metadata: Metadata = {
  title: 'Phrasebank',
  description: 'Curate reusable academic phrases and editorial writing rules.',
};

export default function PhrasebankPage() {
  return <PhrasebankWorkspace />;
}
