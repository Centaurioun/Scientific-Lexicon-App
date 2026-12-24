import type { Metadata } from 'next';
import { EnrichmentWorkspace } from '@/features/enrichment/EnrichmentWorkspace';

export const metadata: Metadata = {
  title: 'Terminology Review',
  description: 'Review staged terminology proposals, evidence, and canonical changes.',
};

export default function EnrichmentPage() {
  return <EnrichmentWorkspace />;
}
