import type { Metadata } from 'next';
import { SettingsWorkspace } from '@/features/settings/SettingsWorkspace';

export const metadata: Metadata = {
  title: 'Settings — TermForge',
  description: 'Manage optional local search assistance and AI connections.',
};

export default function SettingsPage() {
  return <SettingsWorkspace />;
}
