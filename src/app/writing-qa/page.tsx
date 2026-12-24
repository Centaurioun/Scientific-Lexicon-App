import type { Metadata } from 'next';
import { WritingQaWorkspace } from '@/features/writing-qa/WritingQaWorkspace';

export const metadata: Metadata = {
  title: 'Manuscript & Translation Review',
  description:
    'Session-only deterministic advisory QA for canonical scientific terminology, literal editorial rules, and manually paired EN/TR scientific segments.',
};

export default function WritingQaPage() {
  return <WritingQaWorkspace />;
}
