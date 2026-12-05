import type {
  DenseVectorOmissionReason,
  ExactMatchTier,
  HybridMatchedField,
  HybridRetrievalCoverage,
} from '@/application/hybrid-retrieval';
import type { SharedDocumentSession } from '@/application/document-session-context';
import type { ReviewGroup } from '@/application/review-groups';
import type { ExtractionRun } from '@/domain/extraction';
import type { PhrasebankWorkspaceRecord } from '@/domain/phrasebank-persistence';
import type { LibrarySnapshot } from '@/domain/schema';
import type { LocalEmbeddingSpaceIdentity } from '@/domain/semantic-embeddings';

export const ALLOWED_WORKSPACE_ROUTES = [
  '/',
  '/extraction',
  '/library',
  '/enrichment',
  '/phrasebank',
  '/writing-qa',
  '/turkish',
  '/exchange',
  '/settings',
] as const;

export type AllowedWorkspaceRoute = (typeof ALLOWED_WORKSPACE_ROUTES)[number];

export function isAllowedWorkspaceRoute(value: string): value is AllowedWorkspaceRoute {
  return (ALLOWED_WORKSPACE_ROUTES as readonly string[]).includes(value);
}

export type GlobalSearchCategory =
  | 'all'
  | 'lexicon'
  | 'phrasebank'
  | 'discover'
  | 'documents'
  | 'navigation';

export type GlobalSearchResultCategory = Exclude<GlobalSearchCategory, 'all'>;

export const SETTINGS_PANEL_KEYS = ['general', 'local-model-settings', 'semantic-index', 'ai-connection-settings', 'search-preferences', 'privacy-storage', 'advanced-diagnostics'] as const;
export type SettingsPanelKey = (typeof SETTINGS_PANEL_KEYS)[number];

export type WorkspaceWritingMode = 'single-document' | 'bilingual-pair';

export type GlobalNavigationIntent =
  | {
      readonly kind: 'lexicon-concept';
      readonly route: '/library';
      readonly conceptId: string;
      readonly expectedGeneration: string;
      readonly expectedRevision: number;
      readonly includeArchived?: boolean;
    }
  | {
      readonly kind: 'lexicon-expression';
      readonly route: '/library';
      readonly conceptId: string;
      readonly expressionId: string;
      readonly expectedGeneration: string;
      readonly expectedRevision: number;
      readonly includeArchived?: boolean;
    }
  | {
      readonly kind: 'phrasebank-entry';
      readonly route: '/phrasebank';
      readonly phraseId: string;
      readonly expectedWorkspaceId: string;
      readonly expectedWorkspaceGeneration: string;
      readonly expectedRevision: number;
      readonly includeArchived?: boolean;
    }
  | {
      readonly kind: 'phrasebank-rule';
      readonly route: '/phrasebank';
      readonly ruleId: string;
      readonly expectedWorkspaceId: string;
      readonly expectedWorkspaceGeneration: string;
      readonly expectedRevision: number;
      readonly includeArchived?: boolean;
    }
  | {
      readonly kind: 'discover-group';
      readonly route: '/extraction';
      readonly groupKey: string;
      readonly primaryOccurrenceId: string | null;
      readonly expectedRunId: string;
      readonly expectedEpoch: number;
      readonly expectedDocumentId?: string | null;
    }
  | {
      readonly kind: 'session-document';
      readonly route: '/extraction' | '/writing-qa';
      readonly role: 'source' | 'target';
      readonly documentId: string;
      readonly sessionId: string;
      readonly expectedEpoch: number;
    }
  | {
      readonly kind: 'retained-document';
      readonly route: '/extraction';
      readonly documentId: string;
      readonly expectedGeneration: string;
      readonly expectedRevision: number;
    }
  | {
      readonly kind: 'workspace-route';
      readonly route: AllowedWorkspaceRoute;
      readonly label: string;
      /** Only Home task entry uses this fixed, RAM-only mode; never a searchable result or URL parameter. */
      readonly writingMode?: WorkspaceWritingMode;
    }
  | {
      readonly kind: 'settings-panel';
      readonly route: '/settings';
      readonly panel: SettingsPanelKey;
      readonly label: string;
    };

export interface PendingGlobalFocusIntent {
  readonly token: number;
  readonly issuedAtEpoch: number;
  readonly intent: GlobalNavigationIntent;
}

export type GlobalSearchCollectionStatus = 'ready' | 'empty' | 'unavailable';

export interface GlobalSearchCollectionAvailability {
  readonly lexicon: GlobalSearchCollectionStatus;
  readonly lexiconError: string | null;
  readonly phrasebank: GlobalSearchCollectionStatus;
  readonly phrasebankError: string | null;
  readonly discover: 'ready' | 'empty';
  readonly documents: GlobalSearchCollectionStatus;
  readonly retainedDocumentsUnavailable: boolean;
  readonly navigation: 'ready';
}

export interface GlobalSearchResultItem {
  readonly id: string;
  readonly category: GlobalSearchResultCategory;
  readonly recordKind:
    | 'lexicon-concept'
    | 'lexicon-expression'
    | 'phrasebank-entry'
    | 'phrasebank-rule'
    | 'discover-group'
    | 'session-document'
    | 'retained-document'
    | 'workspace-route'
    | 'settings-panel';
  readonly title: string;
  readonly subtitle: string;
  readonly matchedSurface: string | null;
  readonly matchedField: HybridMatchedField | 'metadata' | 'action' | null;
  readonly language: string | null;
  readonly badgeLabel: string;
  readonly archived: boolean;
  readonly protectedForm: boolean;
  readonly exactMatchTier: ExactMatchTier;
  readonly lexicalRank: number | null;
  readonly lexicalScore: number | null;
  readonly denseRank: number | null;
  readonly denseCosine: number | null;
  readonly denseOmissionReason: DenseVectorOmissionReason | null;
  readonly rrfScore: number;
  readonly advisoryLabel: string;
  readonly intent: GlobalNavigationIntent;
}

export interface GlobalSearchInventorySources {
  readonly librarySnapshot: LibrarySnapshot | null;
  readonly libraryError?: string | null;
  readonly phrasebankRecord: PhrasebankWorkspaceRecord | null;
  readonly phrasebankError?: string | null;
  readonly activeRun: ExtractionRun | null;
  readonly discoverGroups: readonly ReviewGroup[];
  readonly discoverEpoch: number;
  readonly discoverPolicyIdentity?: string;
  readonly sharedSource: SharedDocumentSession | null;
  readonly sharedTarget: SharedDocumentSession | null;
  readonly sourceTitle?: string | null;
  readonly targetTitle?: string | null;
}

export interface GlobalSearchResponse {
  readonly query: string;
  readonly isEmptyQuery: boolean;
  readonly mode: 'navigation-defaults' | 'exact-and-lexical-only' | 'hybrid-rrf';
  readonly spaceIdentity: LocalEmbeddingSpaceIdentity | null;
  readonly availability: GlobalSearchCollectionAvailability;
  readonly items: readonly GlobalSearchResultItem[];
  readonly totalMatchedCount: number;
  readonly hasMore: boolean;
  readonly categoryCounts: Readonly<Record<GlobalSearchCategory, number>>;
  readonly archivedExcludedCount: number;
  readonly retrievalCoverage: HybridRetrievalCoverage | null;
}

export type TargetValidationResult =
  | { readonly valid: true }
  | { readonly valid: false; readonly reason: string };

export interface UnsavedNavigationGuardRegistration {
  readonly id: string;
  readonly route: AllowedWorkspaceRoute;
  readonly hasUnsavedChanges: () => boolean;
  readonly summary: () => string;
}
