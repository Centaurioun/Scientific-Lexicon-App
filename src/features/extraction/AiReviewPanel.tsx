'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AiProvidersStatusResponse,
} from '@/application/ai-providers';
import type { ScientificCandidateAssessment } from '@/application/candidate-quality';
import type { CurationCartItemDraft } from '@/application/curation-cart';
import {
  buildDiscoverAiReviewPacketPlan,
  buildProviderReviewPrompt,
  isDiscoverAiPacketPlanFresh,
  mergeEvaluatedDiscoverAiReviews,
  resolveDiscoverAiReviewScope,
  runCompleteLocalRuleReview,
  validateAndGroundDiscoverAiReviewResponse,
  type DiscoverAiCoverageSummary,
  type DiscoverAiMultiPacketPlan,
  type DiscoverAiPacketExecutionStatus,
  type EvaluatedDiscoverAiReview,
  type GroundedAiGroupRecommendation,
  type GroundedAiMissingTermProposal,
  type GroundedAiRelationProposal,
} from '@/application/discover-ai-review';
import {
  createInitialAiReviewLedger,
  DiscoverAiPlanExecutionController,
  reduceAiReviewLedger,
  summarizeAiReviewLedger,
  type AiReviewLedgerState,
  type AiReviewLiveIdentity,
} from '@/features/extraction/ai-review-controller';
import type { ReviewGroup } from '@/application/review-groups';
import type {
  DiscoverAiProviderId,
  DiscoverAiReviewPacketV1,
} from '@/domain/discover-ai-review';
import type { ExtractionRun } from '@/domain/extraction';
import type { ImradSection } from '@/domain/phrasebank';
import type { LanguageUse, LibrarySnapshot } from '@/domain/schema';

import {
  inferDiscoverExpressionLanguage,
  type DiscoverSourceLanguageMode,
} from '@/features/extraction/bulk-approval-coordinator';

export interface AiReviewPanelProps {
  run: ExtractionRun;
  /** Full run review groups (or active scope groups) */
  groups: readonly ReviewGroup[];
  /** Currently visible filtered groups in the Discover table (for UI informational note only) */
  visibleGroupsCount?: number;
  /** Explicitly selected subset of group keys in the Discover table */
  explicitSelectedGroupKeys?: ReadonlySet<string>;
  /** Session-rejected occurrence IDs */
  rejectedOccurrenceIds?: ReadonlySet<string>;
  /** Active source language mode ('en' | 'tr' | 'mixed') so Turkish terms are never saved as 'en' */
  sourceLanguage?: DiscoverSourceLanguageMode;
  /** Active research field for domain context retrieval */
  researchField?: string;
  qualityByGroupKey: ReadonlyMap<string, ScientificCandidateAssessment>;
  snapshot: LibrarySnapshot;
  onSelectGroupAndOccurrence: (groupKey: string, occurrenceId: string) => void;
  onStageOrProposeDrafts: (
    drafts: CurationCartItemDraft[],
    mode: 'stage-cart' | 'propose-batches',
    partialCoverageNotice?: string | null,
  ) => Promise<void>;
  onRouteToPhrasebank: (
    surfaces: Array<{ surface: string; rationale: string }>,
    section?: ImradSection,
  ) => Promise<void>;
  onProposedRelationsChange?: (relations: readonly GroundedAiRelationProposal[]) => void;
}

function toLanguageUse(tag: 'en' | 'en-US' | 'en-GB' | 'tr'): LanguageUse {
  return { kind: 'language', tag };
}

export function AiReviewPanel({
  run,
  groups,
  visibleGroupsCount,
  explicitSelectedGroupKeys,
  rejectedOccurrenceIds,
  sourceLanguage = 'en',
  researchField,
  qualityByGroupKey,
  snapshot,
  onSelectGroupAndOccurrence,
  onStageOrProposeDrafts,
  onRouteToPhrasebank,
  onProposedRelationsChange,
}: AiReviewPanelProps) {
  const [providerStatus, setProviderStatus] = useState<AiProvidersStatusResponse | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<DiscoverAiProviderId>('manual-packet');
  const [scopeMode, setScopeMode] = useState<'all-eligible' | 'selected-subset'>('all-eligible');
  const [refinementInstruction, setRefinementInstruction] = useState('');
  const [consentedPlanDigest, setConsentedPlanDigest] = useState<string | null>(null);
  const [chatgptOauthToken, setChatgptOauthToken] = useState('');
  const [callerAccessToken, setCallerAccessToken] = useState('');
  const [inspectedPacketIdx, setInspectedPacketIdx] = useState(0);

  const [ledger, setLedger] = useState<AiReviewLedgerState | null>(null);
  const [evaluatedReview, setEvaluatedReview] = useState<EvaluatedDiscoverAiReview | null>(null);
  const [reviewOriginMode, setReviewOriginMode] = useState<'none' | 'local' | 'external' | 'imported'>('none');

  const [selectedGroupKeys, setSelectedGroupKeys] = useState<Set<string>>(new Set());
  const [selectedMissingIds, setSelectedMissingIds] = useState<Set<string>>(new Set());
  const [selectedRelationIds, setSelectedRelationIds] = useState<Set<string>>(new Set());

  const [importJsonText, setImportJsonText] = useState('');
  const [showPacketInspector, setShowPacketInspector] = useState(false);
  const [showConnectionSettings, setShowConnectionSettings] = useState(false);
  const [isRunningProvider, setIsRunningProvider] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const resolvedScope = useMemo(() => {
    return resolveDiscoverAiReviewScope({
      allRunGroups: groups,
      visibleFilteredGroupCount: visibleGroupsCount ?? groups.length,
      scopeMode,
      selectedGroupKeys: explicitSelectedGroupKeys,
      rejectedOccurrenceIds,
    });
  }, [groups, visibleGroupsCount, scopeMode, explicitSelectedGroupKeys, rejectedOccurrenceIds]);

  const eligibleGroups = resolvedScope.eligibleGroupsForReview;

  const controllerRef = useRef<DiscoverAiPlanExecutionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new DiscoverAiPlanExecutionController();
  }

  const activeProviderMeta = useMemo(() => {
    return providerStatus?.providers[selectedProvider];
  }, [providerStatus, selectedProvider]);

  const effectiveModelId = useMemo(() => {
    if (selectedProvider === 'manual-packet') return 'local-rule-v1';
    return activeProviderMeta?.defaultModelId ?? 'gemini-2.5-flash';
  }, [selectedProvider, activeProviderMeta]);

  const liveIdentityRef = useRef<AiReviewLiveIdentity>({
    run,
    groups: eligibleGroups,
    snapshot,
    providerId: selectedProvider,
    modelId: effectiveModelId,
    refinementInstruction,
  });

  liveIdentityRef.current = {
    run,
    groups: eligibleGroups,
    snapshot,
    providerId: selectedProvider,
    modelId: effectiveModelId,
    refinementInstruction,
  };

  useEffect(() => {
    const controller = controllerRef.current;
    return () => {
      controller?.dispose();
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/ai-review/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: AiProvidersStatusResponse | null) => {
        if (active && data) {
          setProviderStatus(data);
        }
      })
      .catch(() => {
        // Offline / local fallback remains available
      });
    return () => {
      active = false;
    };
  }, []);

  const packetPlan: DiscoverAiMultiPacketPlan | null = ledger?.plan ?? null;

  const refreshPacketPlan = useCallback(async () => {
    controllerRef.current?.invalidateAndAbort();
    setIsRunningProvider(false);
    try {
      const plan = await buildDiscoverAiReviewPacketPlan({
        run,
        groups: eligibleGroups,
        qualityByGroupKey,
        snapshot,
        sourceLanguage,
        researchField,
        providerId: selectedProvider,
        modelId: effectiveModelId,
        refinementInstruction,
      });
      setLedger(createInitialAiReviewLedger(plan));
      setInspectedPacketIdx(0);
      return plan;
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to build AI review packet plan.');
      return null;
    }
  }, [run, eligibleGroups, qualityByGroupKey, snapshot, sourceLanguage, researchField, selectedProvider, effectiveModelId, refinementInstruction]);

  useEffect(() => {
    let cancelled = false;
    void refreshPacketPlan().then((plan) => {
      if (cancelled || !plan) return;
      setEvaluatedReview(null);
      setReviewOriginMode('none');
      setSelectedGroupKeys(new Set());
      setSelectedMissingIds(new Set());
      setSelectedRelationIds(new Set());
    });
    return () => {
      cancelled = true;
      controllerRef.current?.invalidateAndAbort();
    };
  }, [refreshPacketPlan]);

  // Consent is strictly bound to the current plan digest + selected provider + model + snapshot
  const activeConsentKey = useMemo(() => {
    if (!packetPlan) return null;
    return `${selectedProvider}:${effectiveModelId}:${packetPlan.planDigest}:${snapshot.libraryGeneration}:${snapshot.libraryRevision}`;
  }, [packetPlan, selectedProvider, effectiveModelId, snapshot.libraryGeneration, snapshot.libraryRevision]);

  const userConsented = activeConsentKey !== null && consentedPlanDigest === activeConsentKey;

  const setUserConsented = (checked: boolean) => {
    if (checked && activeConsentKey) {
      setConsentedPlanDigest(activeConsentKey);
    } else {
      setConsentedPlanDigest(null);
    }
  };

  const safeInspectedIdx =
    packetPlan && packetPlan.packets.length > 0
      ? Math.min(inspectedPacketIdx, packetPlan.packets.length - 1)
      : 0;

  const activePacket: DiscoverAiReviewPacketV1 | null = useMemo(() => {
    return packetPlan?.packets[safeInspectedIdx]?.packet ?? null;
  }, [packetPlan, safeInspectedIdx]);

  const packetByteLength = useMemo(() => {
    return packetPlan?.totalByteLength ?? 0;
  }, [packetPlan]);

  const coverageSummary: DiscoverAiCoverageSummary = useMemo(() => {
    if (reviewOriginMode === 'local' && evaluatedReview) {
      return {
        totalEligibleGroups: eligibleGroups.length,
        fullRunGroupCount: resolvedScope.fullRunGroupCount,
        scopeMode: resolvedScope.scopeMode,
        outsideSelectedSubsetCount: resolvedScope.outsideSelectedSubsetCount,
        excludedBySessionRejectionCount: resolvedScope.excludedBySessionRejectionCount,
        pendingCount: 0,
        runningCount: 0,
        reviewedCount: evaluatedReview.groundedGroups.length,
        failedCount: 0,
        excludedOrCancelledCount: Math.max(
          0,
          eligibleGroups.length - evaluatedReview.groundedGroups.length,
        ),
        isComplete: evaluatedReview.groundedGroups.length === eligibleGroups.length,
        isPartial:
          evaluatedReview.groundedGroups.length > 0 &&
          evaluatedReview.groundedGroups.length < eligibleGroups.length,
      };
    }
    if (ledger) {
      const s = summarizeAiReviewLedger(ledger);
      return {
        totalEligibleGroups: s.totalEligibleGroups,
        fullRunGroupCount: resolvedScope.fullRunGroupCount,
        scopeMode: resolvedScope.scopeMode,
        outsideSelectedSubsetCount: resolvedScope.outsideSelectedSubsetCount,
        excludedBySessionRejectionCount: resolvedScope.excludedBySessionRejectionCount,
        pendingCount: s.pendingGroups,
        runningCount: s.runningGroups,
        reviewedCount: s.reviewedGroups,
        failedCount: s.failedGroups,
        excludedOrCancelledCount: s.cancelledGroups + s.excludedOrOmittedGroups,
        isComplete: s.isComplete,
        isPartial: s.isPartial,
      };
    }
    return {
      totalEligibleGroups: eligibleGroups.length,
      fullRunGroupCount: resolvedScope.fullRunGroupCount,
      scopeMode: resolvedScope.scopeMode,
      outsideSelectedSubsetCount: resolvedScope.outsideSelectedSubsetCount,
      excludedBySessionRejectionCount: resolvedScope.excludedBySessionRejectionCount,
      pendingCount: eligibleGroups.length,
      runningCount: 0,
      reviewedCount: 0,
      failedCount: 0,
      excludedOrCancelledCount: 0,
      isComplete: eligibleGroups.length === 0,
      isPartial: false,
    };
  }, [reviewOriginMode, evaluatedReview, ledger, eligibleGroups.length, resolvedScope]);

  const applyEvaluatedReview = useCallback(
    (
      evaluated: EvaluatedDiscoverAiReview,
      options: { autoSelectLowRisk: boolean; origin: 'local' | 'external' | 'imported' },
    ) => {
      setEvaluatedReview(evaluated);
      setReviewOriginMode(options.origin);
      if (options.autoSelectLowRisk) {
        setSelectedGroupKeys(
          new Set(
            evaluated.groundedGroups
              .filter((g) => g.defaultSelected)
              .map((g) => g.recommendation.groupKey),
          ),
        );
        setSelectedMissingIds(
          new Set(
            evaluated.groundedMissingTerms
              .filter((m) => m.defaultSelected && m.isSourceGrounded)
              .map((m) => m.proposal.proposalId),
          ),
        );
        setSelectedRelationIds(
          new Set(
            evaluated.groundedRelations
              .filter((r) => r.defaultSelected && r.isValid)
              .map((r) => r.proposal.proposalId),
          ),
        );
      } else {
        // Unified Design D F05: Do not pre-check recommendations by default after local review
        setSelectedGroupKeys(new Set());
        setSelectedMissingIds(new Set());
        setSelectedRelationIds(new Set());
      }
      if (onProposedRelationsChange) {
        onProposedRelationsChange(evaluated.groundedRelations.filter((r) => r.isValid));
      }
    },
    [onProposedRelationsChange],
  );

  const handleRunLocalPrioritizer = async () => {
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const evaluated = await runCompleteLocalRuleReview({
        run,
        groups: eligibleGroups,
        qualityByGroupKey,
        snapshot,
        sourceLanguage,
        researchField,
      });

      // Also mark all packets in plan as completed locally for consistent UI state
      if (ledger) {
        setLedger({
          ...ledger,
          plan: {
            ...ledger.plan,
            packets: ledger.plan.packets.map((p) => ({
              ...p,
              status: 'completed' as DiscoverAiPacketExecutionStatus,
              errorMessage: undefined,
            })),
          },
        });
      }

      // Do NOT pre-check items automatically; user uses "Select recommended" or manual checkboxes
      applyEvaluatedReview(evaluated, {
        autoSelectLowRisk: false,
        origin: 'local',
      });

      const recommendedCount = evaluated.groundedGroups.filter(
        (g) => g.defaultSelected,
      ).length;

      setStatusMessage(
        `Local rule review complete across all ${evaluated.groundedGroups.length} eligible candidate groups (${recommendedCount} recommended low-risk items; ${resolvedScope.fullRunGroupCount} total in run). Use "Select recommended" or review individual items below.`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Local rule review could not complete.',
      );
    }
  };

  const runControlledExternalPlan = async (
    mode: 'start-or-resume' | 'retry-failed' | 'continue-remaining',
  ) => {
    setErrorMessage(null);
    setStatusMessage(null);

    if (!userConsented) {
      setErrorMessage(
        'Please check the per-run consent box acknowledging the exact candidate groups and context snippets that will be sent to the selected provider.',
      );
      return;
    }

    const currentPlan = packetPlan;
    if (
      !currentPlan ||
      !isDiscoverAiPacketPlanFresh({
        plan: currentPlan,
        run,
        snapshot,
        providerId: selectedProvider,
        modelId: effectiveModelId,
        refinementInstruction,
        totalEligibleGroups: eligibleGroups.length,
      })
    ) {
      await refreshPacketPlan();
      setErrorMessage(
        'Document or Lexicon state changed since the review plan was built. Re-verify the updated packet scope and check per-run consent before continuing.',
      );
      return;
    }

    const endpointMap: Record<DiscoverAiProviderId, string> = {
      'manual-packet': '',
      gemini: '/api/ai-review/gemini',
      'chatgpt-siwc': '/api/ai-review/chatgpt',
      claude: '/api/ai-review/claude',
    };

    const endpoint = endpointMap[selectedProvider];
    if (!endpoint) {
      await handleRunLocalPrioritizer();
      return;
    }

    const controller = controllerRef.current;
    if (!controller) return;

    setIsRunningProvider(true);
    setReviewOriginMode('external');

    try {
      const outcome = await controller.execute({
        plan: currentPlan,
        initialLedger: ledger ?? createInitialAiReviewLedger(currentPlan),
        mode,
        endpoint,
        getLiveIdentity: () => liveIdentityRef.current,
        userConsented: true,
        authHeaders: callerAccessToken.trim()
          ? { 'x-termforge-ai-token': callerAccessToken.trim() }
          : undefined,
        oauthAccessToken:
          selectedProvider === 'chatgpt-siwc' ? chatgptOauthToken.trim() || undefined : undefined,
        onLedgerUpdate: (nextLedger) => {
          setLedger(nextLedger);
          if (nextLedger.mergedEvaluation) {
            setEvaluatedReview(nextLedger.mergedEvaluation);
            onProposedRelationsChange?.(
              nextLedger.mergedEvaluation.groundedRelations.filter((r) => r.isValid),
            );
          }
        },
        onStatusMessage: (msg) => setStatusMessage(msg),
        onErrorMessage: (msg) => setErrorMessage(msg),
      });

      if (outcome.status === 'stale-discarded') {
        setErrorMessage(
          'Document, provider, or Lexicon state changed while the request was in flight. Stale output was safely discarded.',
        );
      }
    } finally {
      setIsRunningProvider(false);
    }
  };

  const handleInvokeExternalProvider = async () => {
    await runControlledExternalPlan('start-or-resume');
  };

  const handleRetryFailedPacketsOnly = async () => {
    await runControlledExternalPlan('retry-failed');
  };

  const handleContinueRemainingPackets = async () => {
    await runControlledExternalPlan('continue-remaining');
  };

  const handleCancelRemainingPackets = () => {
    controllerRef.current?.invalidateAndAbort();
    setIsRunningProvider(false);
    setLedger((prev) =>
      prev
        ? reduceAiReviewLedger(prev, {
            type: 'CANCEL_ALL_PENDING_AND_RUNNING',
            errorMessage: 'Cancelled by user.',
          })
        : prev,
    );
    setStatusMessage('Cancelled remaining unreviewed packets. Completed packets remain available.');
  };

  const handleDownloadPacketJson = async () => {
    const packet = activePacket ?? (await refreshPacketPlan())?.packets[0]?.packet;
    if (!packet) return;
    const blob = new Blob([JSON.stringify(packet, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `termforge-ai-review-packet-${safeInspectedIdx + 1}-${packet.packetDigest.slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage(`Exported DiscoverAiReviewPacketV1 JSON file (Packet ${safeInspectedIdx + 1}).`);
  };

  const handleCopyProviderPrompt = async () => {
    const packet = activePacket ?? (await refreshPacketPlan())?.packets[0]?.packet;
    if (!packet) return;
    const promptText = buildProviderReviewPrompt(packet);
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(promptText);
      setStatusMessage(
        `Copied provider prompt + bounded packet ${safeInspectedIdx + 1} JSON to clipboard. Paste into Gemini, ChatGPT, or Claude and import the JSON response below.`,
      );
    }
  };

  const handleImportResponseJson = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    const plan = packetPlan ?? (await refreshPacketPlan());
    if (!plan || plan.packets.length === 0) return;

    if (!importJsonText.trim()) {
      setErrorMessage('Paste a DiscoverAiReviewResponseV1 JSON payload to import.');
      return;
    }

    // Match against whichever packet in the plan has matching packetDigest, or fallback to inspected packet
    let targetArrayIdx = safeInspectedIdx;
    try {
      const parsed = JSON.parse(importJsonText.trim()) as { packetDigest?: string };
      if (parsed.packetDigest) {
        const matchedIdx = plan.packets.findIndex(
          (p) => p.packet.packetDigest === parsed.packetDigest,
        );
        if (matchedIdx >= 0) {
          targetArrayIdx = matchedIdx;
        }
      }
    } catch {
      // Let validateAndGroundDiscoverAiReviewResponse report the syntax error
    }

    const targetPacketItem = plan.packets[targetArrayIdx]!;
    const grounded = validateAndGroundDiscoverAiReviewResponse({
      rawJsonText: importJsonText.trim(),
      expectedPacket: targetPacketItem.packet,
      run,
      groups: eligibleGroups,
      snapshot,
    });

    if (!grounded.ok) {
      setErrorMessage(grounded.error);
      return;
    }

    const returnedKeys = new Set(grounded.evaluated.groundedGroups.map((g) => g.group.key));
    const omittedGroupKeys = targetPacketItem.packet.candidateGroups
      .map((g) => g.groupKey)
      .filter((key) => !returnedKeys.has(key));

    const baseLedger = ledger ?? createInitialAiReviewLedger(plan);
    const nextLedger = reduceAiReviewLedger(baseLedger, {
      type: 'MARK_COMPLETED',
      packetIndex: targetArrayIdx,
      evaluated: grounded.evaluated,
      omittedGroupKeys,
    });
    setLedger(nextLedger);

    const merged =
      nextLedger.mergedEvaluation ??
      mergeEvaluatedDiscoverAiReviews([grounded.evaluated]);

    applyEvaluatedReview(merged, {
      autoSelectLowRisk: false,
      origin: 'imported',
    });

    setStatusMessage(
      `Imported and grounded ${grounded.evaluated.groundedGroups.length} group recommendations for packet ${targetPacketItem.packetIndex} of ${plan.packets.length}${
        omittedGroupKeys.length > 0 ? ` (${omittedGroupKeys.length} omitted group(s) not marked reviewed)` : ''
      }.`,
    );
  };

  const toggleGroupSelection = (groupKey: string) => {
    setSelectedGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const toggleMissingSelection = (proposalId: string) => {
    setSelectedMissingIds((prev) => {
      const next = new Set(prev);
      if (next.has(proposalId)) next.delete(proposalId);
      else next.add(proposalId);
      return next;
    });
  };

  const handleSelectAllLowRisk = () => {
    if (!evaluatedReview) return;
    setSelectedGroupKeys(
      new Set(
        evaluatedReview.groundedGroups
          .filter((g) => g.defaultSelected)
          .map((g) => g.recommendation.groupKey),
      ),
    );
    setSelectedMissingIds(
      new Set(
        evaluatedReview.groundedMissingTerms
          .filter((m) => m.defaultSelected && m.isSourceGrounded)
          .map((m) => m.proposal.proposalId),
      ),
    );
  };

  const handleDeselectAll = () => {
    setSelectedGroupKeys(new Set());
    setSelectedMissingIds(new Set());
    setSelectedRelationIds(new Set());
  };

  const handleApproveSelectedRecommendations = async (
    commitMode: 'stage-cart' | 'propose-batches',
  ) => {
    if (!evaluatedReview) return;
    setErrorMessage(null);
    setStatusMessage(null);

    const drafts: CurationCartItemDraft[] = [];
    const phrasebankProposals: Array<{ surface: string; rationale: string }> = [];

    for (const item of evaluatedReview.groundedGroups) {
      if (!selectedGroupKeys.has(item.recommendation.groupKey)) continue;
      if (!item.isValid) continue;

      const rec = item.recommendation;
      if (rec.recommendedAction === 'propose-phrasebank') {
        phrasebankProposals.push({
          surface: item.group.displaySurface,
          rationale: rec.rationale || 'AI Review academic phraseology recommendation',
        });
        continue;
      }

      const repOcc = item.group.occurrences[0];
      if (!repOcc) continue;
      const lang: LanguageUse = inferDiscoverExpressionLanguage(
        item.group.displaySurface,
        sourceLanguage,
      );

      if (rec.recommendedAction === 'approve-create-concept') {
        drafts.push({
          kind: 'createConcept',
          occurrenceId: repOcc.id,
          start: repOcc.start,
          end: repOcc.end,
          surface: rec.suggestedSurface || item.group.displaySurface,
          language: lang,
          role: rec.suggestedRole || 'preferred',
          ...(rec.homonymOverrideReason
            ? { homonymOverrideReason: rec.homonymOverrideReason }
            : {}),
        });
      } else if (rec.recommendedAction === 'approve-link-existing' && rec.targetConceptId) {
        drafts.push({
          kind: 'addExpression',
          occurrenceId: repOcc.id,
          start: repOcc.start,
          end: repOcc.end,
          surface: item.group.displaySurface,
          targetConceptId: rec.targetConceptId,
          language: lang,
          role:
            rec.suggestedRole === 'preferred'
              ? 'alternative'
              : rec.suggestedRole || 'alternative',
        });
      }
    }

    for (const missing of evaluatedReview.groundedMissingTerms) {
      if (!selectedMissingIds.has(missing.proposal.proposalId)) continue;
      if (!missing.isSourceGrounded || !missing.verifiedSpan) continue;

      const prop = missing.proposal;
      const lang = toLanguageUse(prop.languageTag);
      const occId = `occ:${missing.verifiedSpan.start}:${missing.verifiedSpan.end}`;

      if (prop.targetConceptId) {
        drafts.push({
          kind: 'addExpression',
          occurrenceId: occId,
          start: missing.verifiedSpan.start,
          end: missing.verifiedSpan.end,
          surface: prop.surface,
          targetConceptId: prop.targetConceptId,
          language: lang,
          role:
            prop.suggestedRole === 'preferred'
              ? 'alternative'
              : prop.suggestedRole || 'alternative',
        });
      } else {
        drafts.push({
          kind: 'createConcept',
          occurrenceId: occId,
          start: missing.verifiedSpan.start,
          end: missing.verifiedSpan.end,
          surface: prop.surface,
          language: lang,
          role: prop.suggestedRole || 'preferred',
        });
      }
    }

    if (phrasebankProposals.length > 0) {
      await onRouteToPhrasebank(phrasebankProposals, 'general');
    }

    if (drafts.length === 0) {
      if (phrasebankProposals.length > 0) {
        setStatusMessage(
          `Routed ${phrasebankProposals.length} academic phrase recommendation(s) to Phrasebank.`,
        );
      } else {
        setErrorMessage('No eligible Lexicon or Phrasebank recommendations selected for approval.');
      }
      return;
    }

    const partialNotice = coverageSummary.isPartial
      ? `Partial review coverage: ${coverageSummary.reviewedCount} of ${coverageSummary.totalEligibleGroups} candidate groups were reviewed (${coverageSummary.pendingCount} pending, ${coverageSummary.failedCount} failed, ${coverageSummary.excludedOrCancelledCount} cancelled).`
      : null;

    await onStageOrProposeDrafts(drafts, commitMode, partialNotice);
  };

  const totalCount = Math.max(1, coverageSummary.totalEligibleGroups);
  const reviewedPct = (coverageSummary.reviewedCount / totalCount) * 100;
  const pendingPct =
    ((coverageSummary.pendingCount + coverageSummary.runningCount) / totalCount) * 100;
  const failedPct = (coverageSummary.failedCount / totalCount) * 100;
  const excludedPct = (coverageSummary.excludedOrCancelledCount / totalCount) * 100;

  return (
    <div
      data-testid="discover-ai-review-panel"
      className="stack-md"
      style={{
        padding: '1.25rem',
        backgroundColor: 'var(--d-surface)',
        border: '1px solid var(--d-border)',
        borderRadius: 'var(--radius-md)',
      }}
    >
      {/* Header */}
      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '0.75rem',
          borderBottom: '1px solid var(--d-border)',
          paddingBottom: '0.85rem',
        }}
      >
        <div>
          <p className="status-label">DISCOVER / AI ASSISTANCE</p>
          <h3 style={{ margin: '0.15rem 0', fontSize: '1.35rem' }}>
            Review with AI assistance
          </h3>
          <p className="muted small" style={{ margin: 0 }}>
            AI suggestions never save automatically. Coverage and source text remain visible before
            approval.
          </p>
        </div>

        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
          {activePacket && packetPlan && (
            <div
              data-testid="ai-review-packet-summary"
              className="row-inline"
              style={{ flexWrap: 'wrap', gap: '0.45rem' }}
            >
              <span className="tag">
                Groups: <strong>{packetPlan.totalEligibleGroups}</strong>
              </span>
              <span className="tag">
                Packets: <strong>{packetPlan.packets.length}</strong>
              </span>
              <span className="tag">
                Lexicon Context: <strong>{activePacket.lexiconConcepts.length}</strong>
              </span>
              <span className="tag">
                Payload: <strong>{(packetByteLength / 1024).toFixed(1)} KiB</strong>
              </span>
              <span className="tag tag-mono">
                Digest: {activePacket.packetDigest.slice(0, 12)}
              </span>
            </div>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowConnectionSettings((v) => !v)}
          >
            {showConnectionSettings ? 'Hide AI connections' : 'Manage AI connections'}
          </button>
        </div>
      </div>

      {/* Unified Design D Coverage Bar (Frame 05 & Frame 20) */}
      <div
        data-testid="ai-review-coverage-bar"
        style={{
          padding: '0.85rem 1rem',
          backgroundColor: '#ffffff',
          border: '1px solid var(--d-border)',
          borderRadius: 'var(--radius-sm)',
        }}
      >
        <div
          className="row-inline"
          style={{
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.75rem',
            marginBottom: '0.45rem',
          }}
        >
          <strong style={{ fontSize: '0.95rem' }} data-testid="ai-review-scope-total">
            {coverageSummary.totalEligibleGroups} candidate groups
            {coverageSummary.scopeMode === 'selected-subset'
              ? ` in selected subset (of ${coverageSummary.fullRunGroupCount ?? coverageSummary.totalEligibleGroups} total in run${
                  (coverageSummary.excludedBySessionRejectionCount ?? 0) > 0
                    ? `; ${coverageSummary.excludedBySessionRejectionCount ?? 0} session-rejected`
                    : ''
                })`
              : (coverageSummary.excludedBySessionRejectionCount ?? 0) > 0
                ? ` eligible (${coverageSummary.excludedBySessionRejectionCount ?? 0} session-rejected of ${coverageSummary.fullRunGroupCount ?? coverageSummary.totalEligibleGroups} total in run)`
                : ''}
          </strong>
          <span
            style={{
              fontSize: '0.85rem',
              fontWeight: 600,
              color:
                coverageSummary.reviewedCount > 0 ? 'var(--d-primary)' : 'var(--d-muted)',
            }}
          >
            {coverageSummary.reviewedCount} reviewed
          </span>
          <span style={{ fontSize: '0.85rem', color: 'var(--d-text)' }}>
            {coverageSummary.pendingCount + coverageSummary.runningCount} pending
          </span>
          <span
            style={{
              fontSize: '0.85rem',
              fontWeight: coverageSummary.failedCount > 0 ? 600 : 400,
              color:
                coverageSummary.failedCount > 0 ? 'var(--d-warning)' : 'var(--d-muted)',
            }}
          >
            {coverageSummary.failedCount} failed
          </span>
          <span style={{ fontSize: '0.85rem', color: 'var(--d-muted)' }}>
            {coverageSummary.excludedOrCancelledCount} excluded / cancelled
          </span>
        </div>

        <div
          style={{
            display: 'flex',
            height: '8px',
            width: '100%',
            borderRadius: '4px',
            overflow: 'hidden',
            backgroundColor: '#e2e8dc',
          }}
        >
          {reviewedPct > 0 && (
            <div
              style={{
                width: `${reviewedPct}%`,
                backgroundColor: 'var(--d-primary)',
              }}
            />
          )}
          {pendingPct > 0 && (
            <div
              style={{
                width: `${pendingPct}%`,
                backgroundColor: '#cbd5cb',
              }}
            />
          )}
          {failedPct > 0 && (
            <div
              style={{
                width: `${failedPct}%`,
                backgroundColor: 'var(--d-warning)',
              }}
            />
          )}
          {excludedPct > 0 && (
            <div
              style={{
                width: `${excludedPct}%`,
                backgroundColor: '#94a3b8',
              }}
            />
          )}
        </div>

        <div
          className="row-inline"
          style={{
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            marginTop: '0.4rem',
            fontSize: '0.76rem',
            color: 'var(--d-muted)',
          }}
        >
          <span>
            {coverageSummary.reviewedCount} +{' '}
            {coverageSummary.pendingCount + coverageSummary.runningCount} +{' '}
            {coverageSummary.failedCount} + {coverageSummary.excludedOrCancelledCount} ={' '}
            {coverageSummary.totalEligibleGroups}. Counts refer to candidate groups, not
            occurrences.
            {resolvedScope.visibleFilteredGroupCount !== resolvedScope.fullRunGroupCount && (
              <>
                {' '}
                (Table filter shows {resolvedScope.visibleFilteredGroupCount} of{' '}
                {resolvedScope.fullRunGroupCount} groups; table filters do not reduce AI review
                coverage.)
              </>
            )}
          </span>
          <span>
            {coverageSummary.isComplete
              ? 'Complete coverage across active scope'
              : coverageSummary.isPartial
                ? 'Partial review only — unreviewed or failed groups remain visible'
                : 'Ready to review'}
          </span>
        </div>
      </div>

      {/* Optional Frame 17 AI Connection Settings drawer */}
      {showConnectionSettings && providerStatus && (
        <div
          data-testid="ai-connection-settings-panel"
          style={{
            padding: '1rem',
            backgroundColor: '#f8faf7',
            border: '1px solid var(--d-border)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          <p className="status-label">SETTINGS / AI ASSISTANCE</p>
          <h4 style={{ margin: '0.2rem 0 0.35rem' }}>Manage optional AI connections</h4>
          <p className="small muted" style={{ margin: '0 0 0.75rem' }}>
            Local review works without a provider. Configuration is not evidence of a successful
            connection.
          </p>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '0.6rem',
            }}
          >
            {Object.values(providerStatus.providers).map((p) => (
              <div
                key={p.providerId}
                style={{
                  padding: '0.65rem 0.75rem',
                  backgroundColor: '#ffffff',
                  border: '1px solid var(--d-border)',
                  borderRadius: '6px',
                  fontSize: '0.8rem',
                }}
              >
                <div
                  className="row-inline"
                  style={{ justifyContent: 'space-between', marginBottom: '0.2rem' }}
                >
                  <strong>{p.displayName}</strong>
                  <span
                    className={
                      p.providerId === 'manual-packet' || p.reachabilityStatus === 'reachable'
                        ? 'tag tag-green'
                        : p.configured
                          ? 'tag tag-amber'
                          : 'tag'
                    }
                  >
                    {p.providerId === 'manual-packet'
                      ? 'Local · Available'
                      : p.reachabilityStatus === 'blocked-auth-unconfigured'
                        ? 'Configured · Caller auth closed'
                        : p.reachabilityStatus === 'reachable'
                          ? 'Configured · Reachable'
                          : p.configured
                            ? 'Configured · Unverified'
                            : 'Not configured'}
                  </span>
                </div>
                <div className="muted">{p.setupRequirementNote}</div>
              </div>
            ))}
          </div>
          <label className="small" style={{ display: 'block', marginTop: '0.75rem' }}>
            <strong>Optional server caller access token (session-only, never stored):</strong>
            <input
              type="password"
              className="input"
              data-testid="ai-caller-access-token-input"
              placeholder="Provided by deployment operator when TERMFORGE_EXTERNAL_AI_ENABLED=true"
              value={callerAccessToken}
              onChange={(e) => setCallerAccessToken(e.target.value)}
              style={{ width: '100%', marginTop: '0.25rem' }}
            />
          </label>
        </div>
      )}

      {/* Frame 05 Left / Right cards: Local rule review & External model / transmission preview */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          gap: '1rem',
        }}
      >
        {/* Left Card: Review Mode & Controls */}
        <div
          className="stack-sm"
          style={{
            padding: '1rem',
            backgroundColor: '#f8faf7',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--d-border)',
          }}
        >
          <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <h4 style={{ margin: 0 }}>Review mode</h4>
            <label className="small row-inline" style={{ gap: '0.35rem' }}>
              <span>Scope:</span>
              <select
                className="select"
                data-testid="ai-review-scope-mode-select"
                style={{ width: 'auto', padding: '0.2rem 0.45rem', fontSize: '0.78rem' }}
                value={scopeMode}
                onChange={(e) => setScopeMode(e.target.value as 'all-eligible' | 'selected-subset')}
              >
                <option value="all-eligible">
                  All eligible in run ({resolvedScope.fullRunGroupCount - resolvedScope.excludedBySessionRejectionCount} of {resolvedScope.fullRunGroupCount})
                </option>
                <option value="selected-subset">
                  Selected subset only ({explicitSelectedGroupKeys?.size ?? 0} of {resolvedScope.fullRunGroupCount})
                </option>
              </select>
            </label>
          </div>

          <div
            style={{
              padding: '0.75rem',
              backgroundColor: '#ffffff',
              border: '1px solid var(--d-border)',
              borderRadius: '6px',
            }}
          >
            <div className="row-inline" style={{ justifyContent: 'space-between' }}>
              <strong className="small">Local rule review</strong>
              <span className="tag tag-green">Available offline</span>
            </div>
            <p className="small muted" style={{ margin: '0.25rem 0 0.6rem' }}>
              No external transfer. Rules do not interpret free-text instructions. Evaluates all{' '}
              {eligibleGroups.length} eligible candidate groups against scientific quality, homonym,
              and duplicate policies.
            </p>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="run-local-ai-review-btn"
              onClick={() => void handleRunLocalPrioritizer()}
            >
              Generate Recommendations Locally ({eligibleGroups.length} groups)
            </button>
          </div>

          <div
            style={{
              padding: '0.75rem',
              backgroundColor: '#ffffff',
              border: '1px solid var(--d-border)',
              borderRadius: '6px',
            }}
            className="stack-sm"
          >
            <label className="small">
              <strong>External model or offline packet exchange:</strong>
              <select
                className="select"
                data-testid="ai-review-provider-select"
                value={selectedProvider}
                onChange={(e) =>
                  setSelectedProvider(e.target.value as DiscoverAiProviderId)
                }
                style={{ width: '100%', marginTop: '0.25rem' }}
              >
                <option value="manual-packet">
                  Local Scientific Prioritizer &amp; Offline Packet Exchange (Default)
                </option>
                <option value="gemini">
                  Google Gemini ({providerStatus?.providers.gemini.configured ? 'Configured · Status unverified' : 'Not connected — requires setup'})
                </option>
                <option value="chatgpt-siwc">
                  OpenAI ChatGPT — Sign in with ChatGPT ({providerStatus?.providers['chatgpt-siwc'].configured ? 'OAuth Client Configured' : 'Not configured — manual exchange available'})
                </option>
                <option value="claude">
                  Anthropic Claude API ({providerStatus?.providers.claude.configured ? 'Configured · Status unverified' : 'Not connected — requires setup'})
                </option>
              </select>
            </label>

            {activeProviderMeta && (
              <div
                data-testid="ai-provider-capability-note"
                className="small"
                style={{
                  padding: '0.5rem 0.65rem',
                  borderRadius: '4px',
                  backgroundColor: activeProviderMeta.configured ? '#edf5f0' : 'var(--d-warning-surface)',
                  border: `1px solid ${activeProviderMeta.configured ? '#bfd6c8' : '#e6ccb2'}`,
                  color: activeProviderMeta.configured ? 'var(--d-primary)' : 'var(--d-warning)',
                }}
              >
                <div>
                  <strong>{activeProviderMeta.displayName}</strong> &middot;{' '}
                  {activeProviderMeta.providerId === 'manual-packet'
                    ? 'Local / Manual Exchange Ready'
                    : activeProviderMeta.configured
                      ? 'Configured · Reachability not verified until invoked'
                      : 'Not connected — requires setup'}
                </div>
                <div style={{ marginTop: '0.2rem' }}>{activeProviderMeta.setupRequirementNote}</div>
                <div style={{ marginTop: '0.2rem', fontStyle: 'italic' }}>
                  {activeProviderMeta.costOrBillingDisclosure}
                </div>
              </div>
            )}

            {selectedProvider === 'chatgpt-siwc' && (
              <label className="small">
                Sign in with ChatGPT OAuth 2.0 + PKCE Bearer Token (when SIWC client is registered):
                <input
                  type="password"
                  className="input"
                  placeholder="Paste session OAuth access token or use Packet Export below..."
                  value={chatgptOauthToken}
                  onChange={(e) => setChatgptOauthToken(e.target.value)}
                  style={{ width: '100%', marginTop: '0.25rem' }}
                />
              </label>
            )}

            <label className="small">
              <strong>External Provider Focus Instruction (External / Prompt export only):</strong>
              <input
                type="text"
                className="input"
                data-testid="ai-review-refinement-input"
                placeholder="e.g., Focus on biomedical abbreviations and ignore general academic phrases..."
                value={refinementInstruction}
                onChange={(e) => setRefinementInstruction(e.target.value)}
                style={{ width: '100%', marginTop: '0.25rem' }}
              />
            </label>
          </div>
        </div>

        {/* Right Card: Before External Review / Pre-transmission Preview & Batch Controls (Frame 19 & Frame 20) */}
        <div
          className="stack-sm"
          style={{
            padding: '1rem',
            backgroundColor: '#f8faf7',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--d-border)',
          }}
        >
          <h4 style={{ margin: 0 }}>Before external review</h4>
          <p className="small muted" style={{ margin: 0 }}>
            Inspect exactly which candidate groups, bounded snippets, and relevant Lexicon entries
            will be included. Full manuscript text is never transmitted automatically.
          </p>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr',
              gap: '0.4rem',
              fontSize: '0.82rem',
            }}
          >
            <div
              className="row-inline"
              style={{
                justifyContent: 'space-between',
                padding: '0.45rem 0.65rem',
                backgroundColor: '#ffffff',
                border: '1px solid var(--d-border)',
                borderRadius: '4px',
              }}
            >
              <span>
                <strong>Candidate groups</strong> ({packetPlan?.totalEligibleGroups ?? 0}{' '}
                groups across {packetPlan?.packets.length ?? 1} packet(s))
              </span>
              <span className="tag tag-green">Included</span>
            </div>
            <div
              className="row-inline"
              style={{
                justifyContent: 'space-between',
                padding: '0.45rem 0.65rem',
                backgroundColor: '#ffffff',
                border: '1px solid var(--d-border)',
                borderRadius: '4px',
              }}
            >
              <span>
                <strong>Relevant Lexicon entries</strong> (full active library searched; top{' '}
                {activePacket?.lexiconConcepts.length ?? 0} attached)
              </span>
              <span className="tag tag-green">Included</span>
            </div>
            <div
              className="row-inline"
              style={{
                justifyContent: 'space-between',
                padding: '0.45rem 0.65rem',
                backgroundColor: '#ffffff',
                border: '1px solid var(--d-border)',
                borderRadius: '4px',
              }}
            >
              <span>
                <strong>Full manuscript source text</strong> (kept in temporary browser session)
              </span>
              <span className="tag">Excluded</span>
            </div>
          </div>

          {selectedProvider !== 'manual-packet' && (
            <label
              className="small"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.45rem',
                padding: '0.55rem',
                backgroundColor: '#ffffff',
                border: '1px solid var(--d-border)',
                borderRadius: '4px',
              }}
            >
              <input
                type="checkbox"
                data-testid="ai-review-consent-checkbox"
                checked={userConsented}
                onChange={(e) => setUserConsented(e.target.checked)}
              />
              <span>
                <strong>Per-Run Transmission Consent:</strong> I consent to sending{' '}
                {packetPlan?.totalEligibleGroups ?? 0} candidate groups in{' '}
                {packetPlan?.packets.length ?? 1} bounded packet(s) (
                {(packetByteLength / 1024).toFixed(1)} KiB total) to{' '}
                {activeProviderMeta?.displayName ?? selectedProvider}. Changing scope, instructions,
                or Lexicon state requires re-consent.
              </span>
            </label>
          )}

          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
            {selectedProvider !== 'manual-packet' && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="invoke-external-ai-provider-btn"
                disabled={isRunningProvider}
                onClick={() => void handleInvokeExternalProvider()}
              >
                {isRunningProvider
                  ? 'Requesting Provider Review...'
                  : `Send ${packetPlan?.packets.length ?? 1} packet(s) for review`}
              </button>
            )}

            {coverageSummary.failedCount > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="ai-review-retry-failed-btn"
                disabled={isRunningProvider}
                onClick={() => void handleRetryFailedPacketsOnly()}
              >
                Retry failed packet only
              </button>
            )}

            {coverageSummary.pendingCount > 0 &&
              coverageSummary.reviewedCount > 0 &&
              selectedProvider !== 'manual-packet' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={isRunningProvider}
                  onClick={() => void handleContinueRemainingPackets()}
                >
                  Continue remaining review
                </button>
              )}

            {(isRunningProvider ||
              (coverageSummary.pendingCount > 0 && coverageSummary.reviewedCount > 0)) && (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="ai-review-cancel-remaining-btn"
                onClick={handleCancelRemainingPackets}
              >
                Cancel remaining review
              </button>
            )}

            <button
              type="button"
              className="btn btn-sm"
              data-testid="export-ai-review-packet-btn"
              onClick={() => void handleDownloadPacketJson()}
            >
              Export Packet JSON
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleCopyProviderPrompt()}
            >
              Copy Prompt + Packet
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowPacketInspector((v) => !v)}
            >
              {showPacketInspector
                ? 'Hide Packet / Import JSON'
                : 'Inspect Packet / Import Response JSON'}
            </button>
          </div>

          {/* Multi-packet status list when > 1 packet or when any packet has failed/completed */}
          {packetPlan && packetPlan.packets.length > 1 && (
            <div
              data-testid="ai-review-packet-batch-list"
              className="stack-xs"
              style={{ marginTop: '0.35rem' }}
            >
              <strong className="small">
                Multi-packet review batches ({packetPlan.packets.length} packets · &le; 120 groups &amp; &le; 256 KiB each):
              </strong>
              {packetPlan.packets.map((pkt) => (
                <div
                  key={pkt.packet.packetDigest}
                  className="row-inline"
                  style={{
                    justifyContent: 'space-between',
                    padding: '0.35rem 0.6rem',
                    backgroundColor: '#ffffff',
                    border: '1px solid var(--d-border)',
                    borderRadius: '4px',
                    fontSize: '0.78rem',
                  }}
                >
                  <span>
                    <strong>Packet {pkt.packetIndex}</strong> ({pkt.groupCount} groups ·{' '}
                    {(pkt.byteLength / 1024).toFixed(1)} KiB)
                    {pkt.errorMessage ? ` — ${pkt.errorMessage}` : ''}
                  </span>
                  <span
                    className={
                      pkt.status === 'completed'
                        ? 'tag tag-green'
                        : pkt.status === 'failed'
                          ? 'tag tag-amber'
                          : 'tag'
                    }
                  >
                    {pkt.status === 'completed'
                      ? 'Reviewed'
                      : pkt.status === 'failed'
                        ? 'Failed'
                        : pkt.status === 'running'
                          ? 'Running...'
                          : pkt.status === 'cancelled'
                            ? 'Cancelled'
                            : 'Pending'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {showPacketInspector && (
        <div
          data-testid="ai-review-packet-inspector"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: '0.85rem',
            padding: '0.85rem',
            backgroundColor: '#f1f5f9',
            borderRadius: '6px',
            border: '1px solid #cbd5e1',
          }}
        >
          <div>
            <div className="row-inline" style={{ justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
              <strong className="small">Outbound DiscoverAiReviewPacketV1 Preview:</strong>
              {packetPlan && packetPlan.packets.length > 1 && (
                <label className="small">
                  Packet:{' '}
                  <select
                    className="select"
                    data-testid="ai-review-packet-inspector-select"
                    value={safeInspectedIdx}
                    onChange={(e) => setInspectedPacketIdx(Number(e.target.value))}
                  >
                    {packetPlan.packets.map((pkt, idx) => (
                      <option key={pkt.packet.packetDigest} value={idx}>
                        Packet {pkt.packetIndex} of {packetPlan.packets.length} ({pkt.groupCount} groups)
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <textarea
              readOnly
              className="input mono"
              value={activePacket ? JSON.stringify(activePacket, null, 2) : ''}
              rows={7}
              style={{ width: '100%', marginTop: '0.35rem', fontSize: '0.75rem' }}
            />
          </div>
          <div>
            <strong className="small">
              Import Structured Response JSON (DiscoverAiReviewResponseV1):
            </strong>
            <textarea
              className="input mono"
              data-testid="ai-review-import-textarea"
              placeholder="Paste DiscoverAiReviewResponseV1 JSON from Gemini, ChatGPT, or Claude..."
              value={importJsonText}
              onChange={(e) => setImportJsonText(e.target.value)}
              rows={5}
              style={{ width: '100%', marginTop: '0.35rem', fontSize: '0.75rem' }}
            />
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="import-ai-review-response-btn"
              onClick={() => void handleImportResponseJson()}
              style={{ marginTop: '0.4rem' }}
            >
              Validate &amp; Ground Response JSON
            </button>
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          data-testid="ai-review-error-banner"
          className="banner banner-error"
        >
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div
          data-testid="ai-review-status-banner"
          className="banner banner-success"
        >
          {statusMessage}
        </div>
      )}

      {evaluatedReview && (
        <div className="stack-md">
          <div
            className="row-inline"
            style={{
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.5rem',
              padding: '0.75rem 0.9rem',
              backgroundColor: 'var(--d-primary-soft)',
              border: '1px solid #bfd6c8',
              borderRadius: '6px',
            }}
          >
            <div className="small">
              <strong>Selected for Approval:</strong> {selectedGroupKeys.size} candidate group
              recommendation(s)
              {selectedMissingIds.size > 0
                ? `, ${selectedMissingIds.size} grounded missing term(s)`
                : ''}
              {coverageSummary.isPartial && (
                <span className="tag tag-amber" style={{ marginLeft: '0.5rem' }}>
                  Partial coverage ({coverageSummary.reviewedCount}/
                  {coverageSummary.totalEligibleGroups} groups reviewed)
                </span>
              )}
            </div>
            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="ai-review-select-recommended-btn"
                onClick={handleSelectAllLowRisk}
              >
                Select recommended (
                {evaluatedReview.groundedGroups.filter((g) => g.defaultSelected).length})
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleDeselectAll}
              >
                Clear selection
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleApproveSelectedRecommendations('stage-cart')}
              >
                Stage Selected in Cart
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="ai-review-approve-selected-btn"
                onClick={() => void handleApproveSelectedRecommendations('propose-batches')}
              >
                Review &amp; Approve Selected ({selectedGroupKeys.size + selectedMissingIds.size})
              </button>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table
              data-testid="ai-review-recommendations-table"
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: '0.82rem',
                border: '1px solid var(--d-border)',
              }}
            >
              <thead>
                <tr style={{ backgroundColor: '#f1f5ef', textAlign: 'left' }}>
                  <th style={{ padding: '0.5rem 0.6rem' }}>Approve</th>
                  <th style={{ padding: '0.5rem 0.6rem' }}>Candidate Group</th>
                  <th style={{ padding: '0.5rem 0.6rem' }}>Recommended Action</th>
                  <th style={{ padding: '0.5rem 0.6rem' }}>Target / Role</th>
                  <th style={{ padding: '0.5rem 0.6rem' }}>Grounding &amp; Duplicate Check</th>
                </tr>
              </thead>
              <tbody>
                {evaluatedReview.groundedGroups.map((item: GroundedAiGroupRecommendation) => {
                  const groupKey = item.recommendation.groupKey;
                  const checked = selectedGroupKeys.has(groupKey);
                  const repOcc = item.group.occurrences[0];
                  return (
                    <tr
                      key={groupKey}
                      style={{
                        borderBottom: '1px solid var(--d-border)',
                        backgroundColor: checked ? '#edf5f0' : '#ffffff',
                      }}
                    >
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        <input
                          type="checkbox"
                          aria-label={`Select AI recommendation for ${item.group.displaySurface}`}
                          disabled={!item.isValid}
                          checked={checked}
                          onChange={() => toggleGroupSelection(groupKey)}
                        />
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-subtle"
                          onClick={() =>
                            repOcc && onSelectGroupAndOccurrence(item.group.key, repOcc.id)
                          }
                        >
                          {item.group.displaySurface}
                        </button>{' '}
                        <span className="muted small">(&times;{item.group.occurrenceCount})</span>
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        <span className="tag">{item.recommendation.recommendedAction}</span>
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        {item.recommendation.targetConceptId
                          ? `Link -> ${item.recommendation.targetConceptId.slice(0, 8)}`
                          : item.recommendation.suggestedRole || 'preferred'}
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        {item.hasConflictOrRisk && (
                          <span className="tag tag-amber" style={{ marginRight: '0.35rem' }}>
                            Needs review
                          </span>
                        )}
                        {item.validationNote}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {evaluatedReview.groundedMissingTerms.length > 0 && (
            <div className="stack-sm">
              <h4 style={{ margin: 0 }}>
                Source-Grounded Missing Term Proposals ({evaluatedReview.groundedMissingTerms.length})
              </h4>
              {evaluatedReview.groundedMissingTerms.map((m: GroundedAiMissingTermProposal) => {
                const checked = selectedMissingIds.has(m.proposal.proposalId);
                return (
                  <div
                    key={m.proposal.proposalId}
                    className="row-inline"
                    style={{
                      justifyContent: 'space-between',
                      padding: '0.45rem 0.65rem',
                      borderRadius: '4px',
                      border: '1px solid var(--d-border)',
                      backgroundColor: m.isSourceGrounded ? '#ffffff' : '#fef2f2',
                      fontSize: '0.8rem',
                    }}
                  >
                    <label className="row-inline" style={{ gap: '0.5rem' }}>
                      <input
                        type="checkbox"
                        disabled={!m.isSourceGrounded}
                        checked={checked}
                        onChange={() => toggleMissingSelection(m.proposal.proposalId)}
                      />
                      <strong>{m.proposal.surface}</strong>
                      <span className="muted">({m.validationNote})</span>
                    </label>
                    <span className="tag">
                      {m.isSourceGrounded ? 'Verified UTF-16 Span' : 'Unresolved (Blocked)'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
