import React, { useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { assessReviewGroupsScientificQuality } from '@/application/candidate-quality';
import type { CurationCartItemDraft } from '@/application/curation-cart';
import type { GroundedAiRelationProposal } from '@/application/discover-ai-review';
import { projectReviewGroups, type ReviewGroup } from '@/application/review-groups';
import type { ChangePayload } from '@/domain/changes';
import type { ExtractionRun } from '@/domain/extraction';
import type { LibrarySnapshot, Occurrence } from '@/domain/schema';
import { AiSessionProvider, useAiSession } from '@/features/ai-session/AiSessionProvider';
import {
  AiReviewPanel,
  type CanonicalCommitReceiptNotification,
} from '@/features/extraction/AiReviewPanel';
import type { DiscoverSourceLanguageMode } from '@/features/extraction/bulk-approval-coordinator';
import { UiLocaleProvider, useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import {
  conceptFixture,
  expressionFixture,
  snapshotFixture,
} from '../fixtures/canonical-v2';

export interface Q03ContextSpec {
  readonly runId: string;
  readonly text: string;
  readonly surfaces: readonly string[];
  readonly libraryGeneration?: string;
  readonly libraryRevision?: number;
  readonly existingConcepts?: ReadonlyArray<{ id: string; text: string }>;
  readonly sourceLanguage?: DiscoverSourceLanguageMode;
  readonly researchField?: string;
  readonly visibleSurfaces?: readonly string[];
  readonly selectedSurfaces?: readonly string[];
  readonly rejectedSurfaces?: readonly string[];
}

export interface Q03ContextBundle {
  readonly run: ExtractionRun;
  readonly groups: readonly ReviewGroup[];
  readonly visibleGroups: readonly ReviewGroup[];
  readonly explicitSelectedGroupKeys: ReadonlySet<string>;
  readonly rejectedOccurrenceIds: ReadonlySet<string>;
  readonly snapshot: LibrarySnapshot;
  readonly qualityByGroupKey: ReturnType<typeof assessReviewGroupsScientificQuality>;
  readonly sourceLanguage: DiscoverSourceLanguageMode;
  readonly researchField: string;
}

export function buildContextFromSpec(spec: Q03ContextSpec): Q03ContextBundle {
  const libGen = spec.libraryGeneration ?? '00000000-0000-4000-8000-000000000010';
  const libRev = spec.libraryRevision ?? 1;
  const sourceLanguage = spec.sourceLanguage ?? 'en';
  const researchField = spec.researchField ?? 'Periodontology';

  const concepts = (spec.existingConcepts ?? []).map((c) => conceptFixture(c.id));
  const expressions = (spec.existingConcepts ?? []).map((c, idx) =>
    expressionFixture(`expr-${idx}-${c.id}`, c.id, c.text),
  );
  const snapshot: LibrarySnapshot = {
    ...snapshotFixture({ concepts, expressions }, libGen),
    libraryRevision: libRev,
  };

  const occurrences: Occurrence[] = [];
  let searchFrom = 0;
  for (let idx = 0; idx < spec.surfaces.length; idx += 1) {
    const surface = spec.surfaces[idx]!;
    let start = spec.text.indexOf(surface, searchFrom);
    if (start < 0) {
      start = spec.text.indexOf(surface);
    }
    if (start < 0) {
      throw new Error(`Surface "${surface}" not found in run text "${spec.text}"`);
    }
    const end = start + surface.length;
    searchFrom = end;
    occurrences.push({
      id: `occ-${spec.runId}-${idx}`,
      start,
      end,
      surface,
      state: 'new-candidate',
      resolvedConceptId: null,
      conceptIds: [],
      expressionIds: [],
    });
  }

  const run: ExtractionRun = {
    id: spec.runId,
    text: spec.text,
    algorithmVersion: 's1-v1',
    libraryGeneration: libGen,
    libraryRevision: libRev,
    occurrences,
  };

  const groups = projectReviewGroups({ scopeId: run.id, occurrences });
  const visibleGroups = spec.visibleSurfaces
    ? groups.filter((g) => spec.visibleSurfaces!.includes(g.displaySurface))
    : groups;
  const explicitSelectedGroupKeys = new Set(
    (spec.selectedSurfaces ?? [])
      .map((s) => groups.find((g) => g.displaySurface === s)?.key)
      .filter((k): k is string => Boolean(k)),
  );
  const rejectedOccurrenceIds = new Set(
    (spec.rejectedSurfaces ?? []).flatMap(
      (s) => groups.find((g) => g.displaySurface === s)?.occurrences.map((o) => o.id) ?? [],
    ),
  );
  const qualityByGroupKey = assessReviewGroupsScientificQuality(
    groups,
    run.text,
    sourceLanguage,
  );

  return {
    run,
    groups,
    visibleGroups,
    explicitSelectedGroupKeys,
    rejectedOccurrenceIds,
    snapshot,
    qualityByGroupKey,
    sourceLanguage,
    researchField,
  };
}

export interface Q03CallbackLog {
  stageOrProposeCalls: Array<{
    draftsCount: number;
    mode: string;
    notice: string | null | undefined;
  }>;
  stageOrProposePayloads: Array<{
    mode: string;
    notice: string | null | undefined;
    drafts: CurationCartItemDraft[];
  }>;
  proposePayloadCalls: number;
  proposeBatchesCalls: number;
  proposeBatchesDetails: Array<{
    batches: readonly ChangePayload[];
    targetIdsByBatch: readonly (readonly string[])[];
    summaryNotice?: string | null;
  }>;
  phrasebankCalls: number;
  phrasebankDetails: Array<{
    surfaces: Array<{ surface: string; rationale: string }>;
    section?: string;
  }>;
  rejectedTargetGroupCalls: Array<readonly string[]>;
  callbackOrder: string[];
  proposedRelationsCalls: Array<{ count: number; surfaces: string[] }>;
  selectGroupCalls: Array<{ groupKey: string; occurrenceId: string }>;
  returnToCandidatesCalls: number;
  unhandledErrors: string[];
}

export interface Q03MountedHandle {
  switchContext: (spec: Q03ContextSpec) => void;
  setDrawerHidden: (hidden: boolean) => void;
  unmountPanelOnly: () => void;
  remountPanel: () => void;
  setCallerToken: (token: string) => void;
  refreshProviderStatus: () => Promise<void>;
  emitCanonicalCommitReceipt: (targetIds: readonly string[], committedRevision: number) => void;
  emitCanonicalCancelSeq: () => void;
  setLocale: (loc: 'en' | 'tr') => void;
  getContextInfo: () => {
    runId: string;
    libraryRevision: number;
    groupKeys: Record<string, string>;
  };
  getLogs: () => Q03CallbackLog;
  dispose: () => void;
}

declare global {
  interface Window {
    __q03LocalReviewGate?: {
      intercept: <T>(realCall: () => Promise<T>, params: unknown) => Promise<T>;
    };
    __q03PacketPlanGate?: {
      intercept: <T>(realCall: () => Promise<T>, params: unknown) => Promise<T>;
    };
    __q03ClipboardWrites?: string[];
    __q03Downloads?: Array<{ download: string; content: string }>;
    TermForgeQ03Harness?: {
      mount: (initialSpec: Q03ContextSpec) => Q03MountedHandle;
    };
  }
}

function HarnessHost({
  initialContext,
  logs,
  onBindHandle,
}: {
  initialContext: Q03ContextBundle;
  logs: Q03CallbackLog;
  onBindHandle: (api: {
    switchContext: (spec: Q03ContextSpec) => void;
    setDrawerHidden: (hidden: boolean) => void;
    unmountPanelOnly: () => void;
    remountPanel: () => void;
    setCallerToken: (token: string) => void;
    refreshProviderStatus: () => Promise<void>;
    emitCanonicalCommitReceipt: (targetIds: readonly string[], committedRevision: number) => void;
    emitCanonicalCancelSeq: () => void;
    setLocale: (loc: 'en' | 'tr') => void;
    getContextInfo: () => {
      runId: string;
      libraryRevision: number;
      groupKeys: Record<string, string>;
    };
  }) => void;
}) {
  const { setLocale } = useUiLocale();
  const { setCallerAccessToken, refreshProviderStatus } = useAiSession();
  const [ctx, setCtx] = useState<Q03ContextBundle>(initialContext);
  const [drawerHidden, setDrawerHidden] = useState(false);
  const [panelMounted, setPanelMounted] = useState(true);
  const [commitReceipt, setCommitReceipt] = useState<CanonicalCommitReceiptNotification | null>(
    null,
  );
  const [cancelSeq, setCancelSeq] = useState(0);

  useEffect(() => {
    onBindHandle({
      switchContext: (spec) => setCtx(buildContextFromSpec(spec)),
      setDrawerHidden: (hidden) => setDrawerHidden(hidden),
      unmountPanelOnly: () => setPanelMounted(false),
      remountPanel: () => setPanelMounted(true),
      setCallerToken: (tok) => setCallerAccessToken(tok),
      refreshProviderStatus: () => refreshProviderStatus(),
      emitCanonicalCommitReceipt: (targetIds, committedRevision) =>
        setCommitReceipt((prev) => ({
          seq: (prev?.seq ?? 0) + 1,
          targetIds: [...targetIds],
          committedRevision,
        })),
      emitCanonicalCancelSeq: () => setCancelSeq((s) => s + 1),
      setLocale: (loc) => setLocale(loc),
      getContextInfo: () => ({
        runId: ctx.run.id,
        libraryRevision: ctx.snapshot.libraryRevision,
        groupKeys: Object.fromEntries(ctx.groups.map((g) => [g.displaySurface, g.key])),
      }),
    });
  }, [ctx, onBindHandle, refreshProviderStatus, setCallerAccessToken, setLocale]);

  return (
    <div>
      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem' }}>
        <button type="button" data-testid="q03-locale-en" onClick={() => setLocale('en')}>
          EN
        </button>
        <button type="button" data-testid="q03-locale-tr" onClick={() => setLocale('tr')}>
          TR
        </button>
        <button
          type="button"
          data-testid="q03-toggle-drawer"
          onClick={() => setDrawerHidden((h) => !h)}
        >
          Toggle Drawer
        </button>
      </div>
      <div
        data-testid="discover-optional-ai-drawer"
        hidden={drawerHidden}
        style={{ display: drawerHidden ? undefined : 'block' }}
      >
        {panelMounted && (
          <AiReviewPanel
            panelVisible={!drawerHidden}
            run={ctx.run}
            groups={ctx.groups}
            visibleGroups={ctx.visibleGroups}
            visibleGroupsCount={ctx.visibleGroups.length}
            explicitSelectedGroupKeys={ctx.explicitSelectedGroupKeys}
            rejectedOccurrenceIds={ctx.rejectedOccurrenceIds}
            sourceLanguage={ctx.sourceLanguage}
            researchField={ctx.researchField}
            qualityByGroupKey={ctx.qualityByGroupKey}
            snapshot={ctx.snapshot}
            lastCommittedCanonicalReceipt={commitReceipt}
            lastCancelledCanonicalSeq={cancelSeq}
            onReturnToCandidates={() => {
              logs.returnToCandidatesCalls += 1;
            }}
            onSelectGroupAndOccurrence={(groupKey, occurrenceId) => {
              logs.selectGroupCalls.push({ groupKey, occurrenceId });
            }}
            onStageOrProposeDrafts={async (
              drafts: CurationCartItemDraft[],
              mode: 'stage-cart' | 'propose-batches',
              partialNotice?: string | null,
            ) => {
              logs.callbackOrder.push(`stageOrPropose:${mode}`);
              logs.stageOrProposeCalls.push({
                draftsCount: drafts.length,
                mode,
                notice: partialNotice,
              });
              logs.stageOrProposePayloads.push({
                mode,
                notice: partialNotice,
                drafts: [...drafts],
              });
            }}
            onProposeCanonicalPayload={async (_payload: ChangePayload) => {
              logs.callbackOrder.push('proposePayload');
              logs.proposePayloadCalls += 1;
            }}
            onProposeCanonicalBatches={async (batches, targetIdsByBatch, summaryNotice) => {
              logs.callbackOrder.push('proposeBatches');
              logs.proposeBatchesCalls += 1;
              logs.proposeBatchesDetails.push({
                batches: [...batches],
                targetIdsByBatch: targetIdsByBatch.map((ids) => [...ids]),
                summaryNotice,
              });
            }}
            onRejectTargetGroups={(groupKeys) => {
              logs.callbackOrder.push('rejectTargetGroups');
              logs.rejectedTargetGroupCalls.push([...groupKeys]);
            }}
            onRouteToPhrasebank={async (surfaces, section) => {
              logs.callbackOrder.push('routeToPhrasebank');
              logs.phrasebankCalls += 1;
              logs.phrasebankDetails.push({
                surfaces: [...surfaces],
                section,
              });
            }}
            onProposedRelationsChange={(relations: readonly GroundedAiRelationProposal[]) => {
              logs.proposedRelationsCalls.push({
                count: relations.length,
                surfaces: relations.map((r) => `${r.fromPreferredLabel}->${r.toPreferredLabel}`),
              });
            }}
          />
        )}
      </div>
    </div>
  );
}

function mount(initialSpec: Q03ContextSpec): Q03MountedHandle {
  const rootEl = document.getElementById('fixture-root');
  if (!rootEl) throw new Error('Missing #fixture-root');

  const logs: Q03CallbackLog = {
    stageOrProposeCalls: [],
    stageOrProposePayloads: [],
    proposePayloadCalls: 0,
    proposeBatchesCalls: 0,
    proposeBatchesDetails: [],
    phrasebankCalls: 0,
    phrasebankDetails: [],
    rejectedTargetGroupCalls: [],
    callbackOrder: [],
    proposedRelationsCalls: [],
    selectGroupCalls: [],
    returnToCandidatesCalls: 0,
    unhandledErrors: [],
  };

  window.__q03ClipboardWrites = [];
  window.__q03Downloads = [];

  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          window.__q03ClipboardWrites?.push(text);
        },
      },
    });
  } catch {
    // Ignore if non-configurable
  }

  let latestApi: Parameters<Parameters<typeof HarnessHost>[0]['onBindHandle']>[0] | null = null;
  const initialContext = buildContextFromSpec(initialSpec);
  const root: Root = createRoot(rootEl);

  root.render(
    <UiLocaleProvider>
      <AiSessionProvider>
        <HarnessHost
          initialContext={initialContext}
          logs={logs}
          onBindHandle={(api) => {
            latestApi = api;
          }}
        />
      </AiSessionProvider>
    </UiLocaleProvider>,
  );

  return {
    switchContext: (spec) => latestApi?.switchContext(spec),
    setDrawerHidden: (hidden) => latestApi?.setDrawerHidden(hidden),
    unmountPanelOnly: () => latestApi?.unmountPanelOnly(),
    remountPanel: () => latestApi?.remountPanel(),
    setCallerToken: (token) => latestApi?.setCallerToken(token),
    refreshProviderStatus: async () => {
      await latestApi?.refreshProviderStatus();
    },
    emitCanonicalCommitReceipt: (targetIds, rev) =>
      latestApi?.emitCanonicalCommitReceipt(targetIds, rev),
    emitCanonicalCancelSeq: () => latestApi?.emitCanonicalCancelSeq(),
    setLocale: (loc) => latestApi?.setLocale(loc),
    getContextInfo: () =>
      latestApi?.getContextInfo() ?? {
        runId: '',
        libraryRevision: 0,
        groupKeys: {},
      },
    getLogs: () => logs,
    dispose: () => root.unmount(),
  };
}

export { mount };

if (typeof window !== 'undefined') {
  window.TermForgeQ03Harness = { mount };
}
