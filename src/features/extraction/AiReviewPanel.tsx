'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AiProvidersStatusResponse,
  ProviderReviewInvokeResponse,
} from '@/application/ai-providers';
import type { ScientificCandidateAssessment } from '@/application/candidate-quality';
import type { CurationCartItemDraft } from '@/application/curation-cart';
import {
  buildDiscoverAiReviewPacket,
  buildLocalHeuristicAiReviewResponse,
  buildProviderReviewPrompt,
  validateAndGroundDiscoverAiReviewResponse,
  type EvaluatedDiscoverAiReview,
  type GroundedAiGroupRecommendation,
  type GroundedAiMissingTermProposal,
  type GroundedAiRelationProposal,
} from '@/application/discover-ai-review';
import type { ReviewGroup } from '@/application/review-groups';
import type {
  DiscoverAiProviderId,
  DiscoverAiReviewPacketV1,
} from '@/domain/discover-ai-review';
import type { ExtractionRun } from '@/domain/extraction';
import type { LanguageUse, LibrarySnapshot } from '@/domain/schema';

export interface AiReviewPanelProps {
  run: ExtractionRun;
  groups: readonly ReviewGroup[];
  qualityByGroupKey: ReadonlyMap<string, ScientificCandidateAssessment>;
  snapshot: LibrarySnapshot;
  onSelectGroupAndOccurrence: (groupKey: string, occurrenceId: string) => void;
  onStageOrProposeDrafts: (
    drafts: CurationCartItemDraft[],
    mode: 'stage-cart' | 'propose-batches',
  ) => Promise<void>;
  onRouteToPhrasebank: (surfaces: Array<{ surface: string; rationale: string }>) => Promise<void>;
  onProposedRelationsChange?: (relations: readonly GroundedAiRelationProposal[]) => void;
}

function toLanguageUse(tag: 'en' | 'en-US' | 'en-GB' | 'tr'): LanguageUse {
  return { kind: 'language', tag };
}

export function AiReviewPanel({
  run,
  groups,
  qualityByGroupKey,
  snapshot,
  onSelectGroupAndOccurrence,
  onStageOrProposeDrafts,
  onRouteToPhrasebank,
  onProposedRelationsChange,
}: AiReviewPanelProps) {
  const [providerStatus, setProviderStatus] = useState<AiProvidersStatusResponse | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<DiscoverAiProviderId>('manual-packet');
  const [refinementInstruction, setRefinementInstruction] = useState('');
  const [userConsented, setUserConsented] = useState(false);
  const [chatgptOauthToken, setChatgptOauthToken] = useState('');

  const [activePacket, setActivePacket] = useState<DiscoverAiReviewPacketV1 | null>(null);
  const [packetByteLength, setPacketByteLength] = useState<number>(0);
  const [evaluatedReview, setEvaluatedReview] = useState<EvaluatedDiscoverAiReview | null>(null);

  const [selectedGroupKeys, setSelectedGroupKeys] = useState<Set<string>>(new Set());
  const [selectedMissingIds, setSelectedMissingIds] = useState<Set<string>>(new Set());
  const [selectedRelationIds, setSelectedRelationIds] = useState<Set<string>>(new Set());

  const [importJsonText, setImportJsonText] = useState('');
  const [showPacketInspector, setShowPacketInspector] = useState(false);
  const [isRunningProvider, setIsRunningProvider] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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

  const refreshPacket = useCallback(async () => {
    try {
      const { packet, byteLength } = await buildDiscoverAiReviewPacket({
        run,
        groups,
        qualityByGroupKey,
        snapshot,
        refinementInstruction,
      });
      setActivePacket(packet);
      setPacketByteLength(byteLength);
      return packet;
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to build AI review packet.');
      return null;
    }
  }, [run, groups, qualityByGroupKey, snapshot, refinementInstruction]);

  useEffect(() => {
    void refreshPacket();
  }, [refreshPacket]);

  const applyEvaluatedReview = useCallback(
    (evaluated: EvaluatedDiscoverAiReview) => {
      setEvaluatedReview(evaluated);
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
      if (onProposedRelationsChange) {
        onProposedRelationsChange(evaluated.groundedRelations.filter((r) => r.isValid));
      }
    },
    [onProposedRelationsChange],
  );

  const handleRunLocalPrioritizer = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    const packet = await refreshPacket();
    if (!packet) return;

    const localResponse = buildLocalHeuristicAiReviewResponse(packet, snapshot);
    const grounded = validateAndGroundDiscoverAiReviewResponse({
      rawJsonText: JSON.stringify(localResponse),
      expectedPacket: packet,
      run,
      groups,
      snapshot,
    });

    if (!grounded.ok) {
      setErrorMessage(grounded.error);
      return;
    }

    applyEvaluatedReview(grounded.evaluated);
    setStatusMessage(
      `Generated ${grounded.evaluated.groundedGroups.length} group recommendations locally using scientific quality & duplicate policy.`,
    );
  };

  const handleInvokeExternalProvider = async () => {
    setErrorMessage(null);
    setStatusMessage(null);

    if (!userConsented) {
      setErrorMessage(
        'Please check the per-run consent box acknowledging the exact candidate groups and context snippets that will be sent to the selected provider.',
      );
      return;
    }

    const packet = await refreshPacket();
    if (!packet) return;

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

    setIsRunningProvider(true);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packet,
          userConsented: true,
          ...(selectedProvider === 'chatgpt-siwc' && chatgptOauthToken.trim()
            ? { oauthAccessToken: chatgptOauthToken.trim() }
            : {}),
        }),
      });

      const data = (await res.json()) as ProviderReviewInvokeResponse;
      if (!res.ok || !data.ok || !data.rawResponseJson) {
        setErrorMessage(
          `${data.errorMessage || 'Provider request failed.'}${
            data.setupInstructions ? ` (${data.setupInstructions})` : ''
          }`,
        );
        return;
      }

      const grounded = validateAndGroundDiscoverAiReviewResponse({
        rawJsonText: data.rawResponseJson,
        expectedPacket: packet,
        run,
        groups,
        snapshot,
      });

      if (!grounded.ok) {
        setErrorMessage(grounded.error);
        return;
      }

      applyEvaluatedReview(grounded.evaluated);
      setStatusMessage(
        `Validated and grounded response from ${data.providerId} (${data.modelId}).`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'External provider request failed.',
      );
    } finally {
      setIsRunningProvider(false);
    }
  };

  const handleDownloadPacketJson = async () => {
    const packet = activePacket ?? (await refreshPacket());
    if (!packet) return;
    const blob = new Blob([JSON.stringify(packet, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `termforge-ai-review-packet-${packet.packetDigest.slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage('Exported DiscoverAiReviewPacketV1 JSON file.');
  };

  const handleCopyProviderPrompt = async () => {
    const packet = activePacket ?? (await refreshPacket());
    if (!packet) return;
    const promptText = buildProviderReviewPrompt(packet);
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(promptText);
      setStatusMessage(
        'Copied provider prompt + bounded packet JSON to clipboard. Paste into Gemini, ChatGPT, or Claude and import the JSON response below.',
      );
    }
  };

  const handleImportResponseJson = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    const packet = activePacket ?? (await refreshPacket());
    if (!packet) return;

    if (!importJsonText.trim()) {
      setErrorMessage('Paste a DiscoverAiReviewResponseV1 JSON payload to import.');
      return;
    }

    const grounded = validateAndGroundDiscoverAiReviewResponse({
      rawJsonText: importJsonText.trim(),
      expectedPacket: packet,
      run,
      groups,
      snapshot,
    });

    if (!grounded.ok) {
      setErrorMessage(grounded.error);
      return;
    }

    applyEvaluatedReview(grounded.evaluated);
    setStatusMessage(
      `Imported and grounded ${grounded.evaluated.groundedGroups.length} group recommendations and ${grounded.evaluated.groundedMissingTerms.length} missing-term proposals.`,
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
      const lang: LanguageUse = /[ğüşıöçĞÜŞİÖÇ]/.test(item.group.displaySurface)
        ? { kind: 'language', tag: 'tr' }
        : { kind: 'language', tag: 'en' };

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
      await onRouteToPhrasebank(phrasebankProposals);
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

    await onStageOrProposeDrafts(drafts, commitMode);
  };

  const activeProviderMeta = useMemo(() => {
    return providerStatus?.providers[selectedProvider];
  }, [providerStatus, selectedProvider]);

  return (
    <div
      data-testid="discover-ai-review-panel"
      className="stack-md"
      style={{
        padding: '1rem',
        backgroundColor: '#ffffff',
        border: '1px solid #cbd5e1',
        borderRadius: '8px',
      }}
    >
      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '0.75rem',
          borderBottom: '1px solid #e2e8f0',
          paddingBottom: '0.75rem',
        }}
      >
        <div>
          <p className="status-label">PR06–PR09 · AI TERMINOLOGY REVIEW WORKSPACE</p>
          <h3 style={{ margin: '0.15rem 0' }}>
            AI Terminology Review &amp; Bulk Recommendation Workspace
          </h3>
          <p className="muted small" style={{ margin: 0 }}>
            Analyzes unique candidate review groups and existing Lexicon concepts to recommend
            scientific terminology, flag duplicates/homonyms, route academic phrasing, and verify
            source-grounded missing terms.
          </p>
        </div>

        {activePacket && (
          <div
            data-testid="ai-review-packet-summary"
            className="row-inline"
            style={{ flexWrap: 'wrap', gap: '0.45rem' }}
          >
            <span className="tag">
              Groups: <strong>{activePacket.candidateGroups.length}</strong>
            </span>
            <span className="tag">
              Lexicon Context: <strong>{activePacket.lexiconConcepts.length}</strong>
            </span>
            <span className="tag">
              Packet: <strong>{(packetByteLength / 1024).toFixed(1)} KiB / 256 KiB</strong>
            </span>
            <span className="tag tag-mono">
              Digest: {activePacket.packetDigest.slice(0, 12)}
            </span>
          </div>
        )}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
          gap: '0.85rem',
          padding: '0.85rem',
          backgroundColor: '#f8fafc',
          borderRadius: '6px',
          border: '1px solid #e2e8f0',
        }}
      >
        <div className="stack-sm">
          <label className="small">
            <strong>Review Engine / Provider Adapter:</strong>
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
                Google Gemini ({providerStatus?.providers.gemini.configured ? 'Configured' : 'Requires GEMINI_API_KEY'})
              </option>
              <option value="chatgpt-siwc">
                OpenAI ChatGPT — Sign in with ChatGPT ({providerStatus?.providers['chatgpt-siwc'].configured ? 'OAuth Client Ready' : 'Manual Packet / Setup Needed'})
              </option>
              <option value="claude">
                Anthropic Claude API ({providerStatus?.providers.claude.configured ? 'Configured' : 'Requires ANTHROPIC_API_KEY'})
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
                backgroundColor: activeProviderMeta.configured ? '#ecfdf5' : '#fffbeb',
                border: `1px solid ${activeProviderMeta.configured ? '#a7f3d0' : '#fde68a'}`,
                color: activeProviderMeta.configured ? '#065f46' : '#92400e',
              }}
            >
              <div>
                <strong>{activeProviderMeta.displayName}</strong> &middot;{' '}
                {activeProviderMeta.configured ? 'Ready' : 'External Prerequisite Pending'}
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
        </div>

        <div className="stack-sm">
          <label className="small">
            <strong>Natural-Language Refinement Instruction (Optional):</strong>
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

          {selectedProvider !== 'manual-packet' && (
            <label
              className="small"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.45rem',
                padding: '0.45rem',
                backgroundColor: '#ffffff',
                border: '1px solid #cbd5e1',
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
                {activePacket?.candidateGroups.length ?? 0} candidate groups (with bounded context
                snippets) and {activePacket?.lexiconConcepts.length ?? 0} Lexicon concept summaries
                ({(packetByteLength / 1024).toFixed(1)} KiB) to the selected provider. Full
                manuscripts are never transmitted automatically.
              </span>
            </label>
          )}

          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="run-local-ai-review-btn"
              onClick={() => void handleRunLocalPrioritizer()}
            >
              Generate Recommendations Locally
            </button>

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
                  : `Run ${activeProviderMeta?.displayName.split(' ')[1] ?? 'Provider'} Review`}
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
              {showPacketInspector ? 'Hide Packet / Import JSON' : 'Inspect Packet / Import Response JSON'}
            </button>
          </div>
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
            <strong className="small">Outbound DiscoverAiReviewPacketV1 Preview:</strong>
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
              padding: '0.65rem 0.85rem',
              backgroundColor: '#eff6ff',
              border: '1px solid #bfdbfe',
              borderRadius: '6px',
            }}
          >
            <div className="small">
              <strong>Selected for Approval:</strong> {selectedGroupKeys.size} candidate group
              recommendation(s)
              {selectedMissingIds.size > 0
                ? `, ${selectedMissingIds.size} grounded missing term(s)`
                : ''}
            </div>
            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleSelectAllLowRisk}
              >
                Select Valid Low-Risk Items
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleDeselectAll}
              >
                Deselect All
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
                border: '1px solid #e2e8f0',
              }}
            >
              <thead>
                <tr style={{ backgroundColor: '#f1f5f9', textAlign: 'left' }}>
                  <th style={{ padding: '0.45rem 0.6rem' }}>Approve</th>
                  <th style={{ padding: '0.45rem 0.6rem' }}>Candidate Group</th>
                  <th style={{ padding: '0.45rem 0.6rem' }}>Recommended Action</th>
                  <th style={{ padding: '0.45rem 0.6rem' }}>Target / Role</th>
                  <th style={{ padding: '0.45rem 0.6rem' }}>Grounding &amp; Duplicate Check</th>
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
                        borderBottom: '1px solid #e2e8f0',
                        backgroundColor: checked ? '#f0fdf4' : '#ffffff',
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
                            Review Required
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
                      border: '1px solid #cbd5e1',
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
