import { runTurkishAnalysis } from '@/application/turkish-engine';
import {
  exportTurkishAnalysisReport,
  type ExportedTurkishReport,
  type TurkishExportFormat,
} from '@/application/turkish-export';
import type { LibrarySnapshot } from '@/domain/schema';
import {
  buildSyntheticTurkishCanonicalSnapshot,
  SYNTHETIC_TURKISH_MARKDOWN_FIXTURE,
} from '@/domain/synthetic-turkish-fixtures';
import {
  TURKISH_ANALYSIS_SCHEMA_VERSION,
  TURKISH_LIMITS,
  type TurkishAnalysisMode,
  type TurkishAnalysisResult,
  type TurkishDocumentFormat,
} from '@/domain/turkish-analysis';

export type TurkishControllerStatus = 'idle' | 'running' | 'ready' | 'error';

export interface TurkishControllerState {
  readonly status: TurkishControllerStatus;
  readonly errorMessage: string | null;
  readonly mode: TurkishAnalysisMode;
  readonly format: TurkishDocumentFormat;
  readonly text: string;
  readonly includeMorphologyHypotheses: boolean;
  readonly includeUnknownDiscovery: boolean;
  readonly includeEnglishExactInMixed: boolean;
  readonly enableAcademicMarkupExclusion: boolean;
  readonly maxOccurrences: number;
  readonly usingSyntheticDemoSnapshot: boolean;
  readonly canonicalSnapshot: LibrarySnapshot | null;
  readonly result: TurkishAnalysisResult | null;
  readonly selectedSpanKey: string | null;
}

export class TurkishSessionController {
  private state: TurkishControllerState;
  private listeners = new Set<() => void>();
  private activeAbort: AbortController | null = null;
  private runToken = 0;
  private disposed = false;

  constructor() {
    this.state = {
      status: 'idle',
      errorMessage: null,
      mode: 'mixed',
      format: 'markdown',
      text: '',
      includeMorphologyHypotheses: true,
      includeUnknownDiscovery: true,
      includeEnglishExactInMixed: true,
      enableAcademicMarkupExclusion: false,
      maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      usingSyntheticDemoSnapshot: false,
      canonicalSnapshot: null,
      result: null,
      selectedSpanKey: null,
    };
  }

  getState(): TurkishControllerState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private invalidateResult(patch: Partial<TurkishControllerState>): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    this.runToken += 1;
    this.state = {
      ...this.state,
      ...patch,
      status: 'idle',
      errorMessage: null,
      result: null,
      selectedSpanKey: null,
    };
    this.emit();
  }

  setCanonicalSnapshot(snapshot: LibrarySnapshot | null): void {
    if (this.state.usingSyntheticDemoSnapshot) return;
    const prevGeneration = this.state.canonicalSnapshot?.libraryGeneration ?? null;
    const nextGeneration = snapshot?.libraryGeneration ?? null;
    const prevRev = this.state.canonicalSnapshot?.libraryRevision ?? null;
    const nextRev = snapshot?.libraryRevision ?? null;
    const prevCount = this.state.canonicalSnapshot?.expressions.length ?? 0;
    const nextCount = snapshot?.expressions.length ?? 0;
    if (prevGeneration !== nextGeneration || prevRev !== nextRev || prevCount !== nextCount) {
      this.invalidateResult({ canonicalSnapshot: snapshot });
    } else {
      this.state = { ...this.state, canonicalSnapshot: snapshot };
      this.emit();
    }
  }

  enableSyntheticDemoTermbase(browserSnapshot: LibrarySnapshot | null): void {
    const demo = buildSyntheticTurkishCanonicalSnapshot();
    this.invalidateResult({
      usingSyntheticDemoSnapshot: true,
      canonicalSnapshot: demo,
    });
    void browserSnapshot;
  }

  disableSyntheticDemoTermbase(browserSnapshot: LibrarySnapshot | null): void {
    this.invalidateResult({
      usingSyntheticDemoSnapshot: false,
      canonicalSnapshot: browserSnapshot,
    });
  }

  loadSyntheticMarkdownFixture(): void {
    this.invalidateResult({
      mode: 'mixed',
      format: 'markdown',
      text: SYNTHETIC_TURKISH_MARKDOWN_FIXTURE.text,
      includeMorphologyHypotheses: true,
      includeUnknownDiscovery: true,
      includeEnglishExactInMixed: true,
    });
  }

  setMode(mode: TurkishAnalysisMode): void {
    if (mode === this.state.mode) return;
    this.invalidateResult({ mode });
  }

  setFormat(format: TurkishDocumentFormat): void {
    if (format === this.state.format) return;
    this.invalidateResult({ format });
  }

  setText(text: string): void {
    this.invalidateResult({ text });
  }

  setIncludeMorphologyHypotheses(enabled: boolean): void {
    this.invalidateResult({ includeMorphologyHypotheses: enabled });
  }

  setIncludeUnknownDiscovery(enabled: boolean): void {
    this.invalidateResult({ includeUnknownDiscovery: enabled });
  }

  setIncludeEnglishExactInMixed(enabled: boolean): void {
    this.invalidateResult({ includeEnglishExactInMixed: enabled });
  }

  setEnableAcademicMarkupExclusion(enabled: boolean): void {
    this.invalidateResult({ enableAcademicMarkupExclusion: enabled });
  }

  setMaxOccurrences(maxOccurrences: number): void {
    this.invalidateResult({ maxOccurrences });
  }

  setSelectedSpanKey(spanKey: string | null): void {
    this.state = { ...this.state, selectedSpanKey: spanKey };
    this.emit();
  }

  clearSession(browserSnapshot: LibrarySnapshot | null): void {
    this.invalidateResult({
      text: '',
      usingSyntheticDemoSnapshot: false,
      canonicalSnapshot: browserSnapshot,
    });
  }

  cancelAnalysis(): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    this.runToken += 1;
    if (this.state.status === 'running') {
      this.state = {
        ...this.state,
        status: 'idle',
        errorMessage: 'Türkçe analiz çalışması iptal edildi.',
      };
      this.emit();
    }
  }

  async runAnalysis(): Promise<TurkishAnalysisResult | null> {
    if (this.disposed) return null;
    if (this.activeAbort) {
      this.activeAbort.abort();
    }
    const abortController = new AbortController();
    this.activeAbort = abortController;
    const myToken = ++this.runToken;

    this.state = {
      ...this.state,
      status: 'running',
      errorMessage: null,
      result: null,
      selectedSpanKey: null,
    };
    this.emit();

    try {
      const snap = this.state.canonicalSnapshot;
      const result = await runTurkishAnalysis({
        request: {
          schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
          mode: this.state.mode,
          format: this.state.format,
          text: this.state.text,
          includeMorphologyHypotheses: this.state.includeMorphologyHypotheses,
          includeUnknownDiscovery: this.state.includeUnknownDiscovery,
          includeEnglishExactInMixed: this.state.includeEnglishExactInMixed,
          ...(this.state.enableAcademicMarkupExclusion
            ? { enableAcademicMarkupExclusion: true }
            : {}),
          libraryRevision: snap?.libraryRevision ?? null,
          selectedExpressionIds: null,
          maxOccurrences: this.state.maxOccurrences,
        },
        snapshot: snap,
        signal: abortController.signal,
      });

      if (this.disposed || myToken !== this.runToken || abortController.signal.aborted) {
        return null;
      }

      this.activeAbort = null;
      this.state = {
        ...this.state,
        status: 'ready',
        errorMessage: null,
        result,
        selectedSpanKey: result.combinedSpans[0]?.spanKey ?? null,
      };
      this.emit();
      return result;
    } catch (err) {
      if (this.disposed || myToken !== this.runToken) {
        return null;
      }
      this.activeAbort = null;
      if (err instanceof DOMException && err.name === 'AbortError') {
        this.state = {
          ...this.state,
          status: 'idle',
          errorMessage: 'Analiz iptal edildi.',
        };
        this.emit();
        return null;
      }
      this.state = {
        ...this.state,
        status: 'error',
        errorMessage:
          err instanceof Error ? err.message : 'Türkçe analiz sırasında beklenmeyen hata oluştu.',
        result: null,
      };
      this.emit();
      return null;
    }
  }

  buildExport(
    format: TurkishExportFormat,
    includeExcerpts: boolean,
    syntheticExcerptConsent: boolean,
  ): ExportedTurkishReport {
    if (!this.state.result) {
      throw new Error('Dışa aktarılacak güncel bir analiz sonucu yok. Önce analizi çalıştırın.');
    }
    return exportTurkishAnalysisReport({
      result: this.state.result,
      format,
      includeExcerpts,
      syntheticExcerptConsent,
      rawText: this.state.text,
    });
  }

  activate(): void {
    this.disposed = false;
  }

  dispose(): void {
    this.disposed = true;
    this.runToken += 1;
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    if (this.state.status === 'running') {
      this.state = { ...this.state, status: 'idle' };
    }
    this.listeners.clear();
  }
}
