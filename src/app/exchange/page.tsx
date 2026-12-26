import type { Metadata } from 'next';
import { ExportWorkspace } from '@/features/exchange/ExportWorkspace';

export const metadata: Metadata = {
  title: 'Data Management',
  description: 'Import approved synthetic data, export tables, and manage verified local backups.',
};

export default function ExchangePage() {
  return <ExportWorkspace />;
}
