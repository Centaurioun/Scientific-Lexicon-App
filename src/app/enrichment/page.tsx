import type { Metadata } from 'next';
import { EnrichmentWorkspace } from '@/features/enrichment/EnrichmentWorkspace';

export const metadata: Metadata = {
  title: 'Terminology Review',
  description: 'Review incomplete concepts and approve verified terminology enrichments.',
};

export default function EnrichmentPage() {
  return <EnrichmentWorkspace />;
}
