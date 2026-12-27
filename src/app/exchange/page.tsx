import type { Metadata } from 'next';
import { ExportWorkspace } from '@/features/exchange/ExportWorkspace';

export const metadata: Metadata = {
  title: 'Data Management',
  description: 'Export, back up, restore, and inspect local TermForge workspace data.',
};

export default function ExchangePage() {
  return <ExportWorkspace />;
}
