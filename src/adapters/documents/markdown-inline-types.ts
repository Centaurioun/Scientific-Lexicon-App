import type { ExcludedRange } from '@/domain/document-input';

export interface ParseMarkdownOptions {
  /** B1-09: Opt-in academic Markdown dialect excluding inline/display math, Pandoc citations, and bounded LaTeX commands. */
  readonly enableAcademicMarkupExclusion?: boolean;
}

export interface LineSlice {
  readonly start: number;
  readonly end: number; // end of line content before CR/LF
  readonly rawEnd: number; // end including line terminator
  readonly content: string;
}

export interface InlineScanContext {
  readonly text: string;
  readonly blockStart: number;
  readonly blockEnd: number;
  readonly excluded: ExcludedRange[];
  readonly warnings: Set<string>;
}
