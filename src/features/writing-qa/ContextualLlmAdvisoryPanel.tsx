'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ALLOWED_PROVIDER_MODELS } from '@/application/ai-providers';
import { AiConnectionSettingsPanel } from '@/components/AiConnectionSettingsPanel';
import { useAiSession } from '@/features/ai-session/AiSessionProvider';
import {
  buildCallerAuthHeaders,
  describeProviderConnectionBadge,
} from '@/features/ai-session/ai-session-store';
import type {
  QaFinding,
  QaGlossaryEntry,
  QaLanguage,
  QaMode,
  QaSectionScope,
} from '@/domain/writing-qa';
import {
  MAX_STUDIO_ADVISORY_PASSAGE_CHARS,
  buildScopedConceptContexts,
  computeStudioAdvisoryPayloadDigest,
  extractBoundedPassageWindow,
  type StudioAdvisoryCanonicalPayload,
  type StudioAiProviderId,
  type StudioContextualAdvisoryResponse,
} from '@/domain/writing-qa-advisory';
import {
  StudioAdvisoryExecutionController,
  type StudioAdvisoryLiveIdentity,
} from './studio-advisory-controller';

interface StudioProviderCatalogOption {
  readonly id: StudioAiProviderId;
  readonly label: string;
  readonly defaultModel: string;
  readonly models: readonly string[];
}

const STUDIO_PROVIDER_OPTIONS: readonly StudioProviderCatalogOption[] = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    defaultModel: ALLOWED_PROVIDER_MODELS.gemini[0] ?? 'gemini-2.5-flash',
    models: ALLOWED_PROVIDER_MODELS.gemini,
  },
  {
    id: 'chatgpt-siwc',
    label: 'OpenAI ChatGPT (Responses API)',
    defaultModel: ALLOWED_PROVIDER_MODELS['chatgpt-siwc'][0] ?? 'gpt-4o-mini',
    models: ALLOWED_PROVIDER_MODELS['chatgpt-siwc'],
  },
  {
    id: 'claude',
    label: 'Anthropic Claude',
    defaultModel: ALLOWED_PROVIDER_MODELS.claude[0] ?? 'claude-3-5-sonnet-latest',
    models: ALLOWED_PROVIDER_MODELS.claude,
  },
];

export interface ContextualLlmAdvisoryPanelProps {
  readonly mode: QaMode;
  readonly sourceLanguage: QaLanguage;
  readonly targetLanguage: QaLanguage;
  readonly declaredSection: QaSectionScope;
  readonly sourcePassageFullText: string;
  readonly targetPassageFullText?: string;
  readonly selectedFinding: QaFinding | null;
  readonly scopedGlossary: readonly QaGlossaryEntry[];
  readonly runDigest?: string | null;
  readonly libraryGeneration?: string | null;
  readonly libraryRevision?: number | null;
  readonly usingSyntheticDemoSnapshot?: boolean;
  readonly policyIdentity?: string | null;
  readonly documentEpoch?: number;
  readonly segmentId?: string | null;
}

export function ContextualLlmAdvisoryPanel({
  mode,
  sourceLanguage,
  targetLanguage,
  declaredSection,
  sourcePassageFullText,
  targetPassageFullText,
  selectedFinding,
  scopedGlossary,
  runDigest = null,
  libraryGeneration = null,
  libraryRevision = null,
  usingSyntheticDemoSnapshot = false,
  policyIdentity = null,
  documentEpoch = 0,
  segmentId = null,
}: ContextualLlmAdvisoryPanelProps) {
  const {
    callerAccessToken,
    chatgptOauthToken,
    sessionEpoch,
    providerStatus,
    statusChecked,
    refreshProviderStatus,
    markProviderSuccess,
  } = useAiSession();

  const [isOpen, setIsOpen] = useState(false);
  const [showConnectionSettings, setShowConnectionSettings] = useState(false);
  const [provider, setProvider] = useState<StudioAiProviderId>('gemini');
  const [modelId, setModelId] = useState<string>('gemini-2.5-flash');
  const [consentedContextKey, setConsentedContextKey] = useState<string | null>(null);
  const [payloadDigest, setPayloadDigest] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [omissionNotice, setOmissionNotice] = useState<string | null>(null);
  const [response, setResponse] = useState<StudioContextualAdvisoryResponse | null>(null);

  const controllerRef = useRef<StudioAdvisoryExecutionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new StudioAdvisoryExecutionController();
  }

  useEffect(() => {
    const controller = controllerRef.current;
    return () => {
      controller?.dispose();
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      void refreshProviderStatus();
    } else {
      controllerRef.current?.invalidateAndAbort();
      setBusy(false);
      setConsentedContextKey(null);
    }
  }, [isOpen, refreshProviderStatus]);

  const boundedWindow = useMemo(
    () =>
      extractBoundedPassageWindow(
        sourcePassageFullText,
        selectedFinding?.sourceSpan ?? null,
        MAX_STUDIO_ADVISORY_PASSAGE_CHARS,
      ),
    [sourcePassageFullText, selectedFinding],
  );

  const boundedTargetWindow = useMemo(() => {
    if (mode !== 'bilingual-pair' || !targetPassageFullText) return null;
    return extractBoundedPassageWindow(
      targetPassageFullText,
      selectedFinding?.targetSpan ?? null,
      MAX_STUDIO_ADVISORY_PASSAGE_CHARS,
    );
  }, [mode, targetPassageFullText, selectedFinding]);

  const scopedConcepts = useMemo(
    () => buildScopedConceptContexts(scopedGlossary, selectedFinding),
    [scopedGlossary, selectedFinding],
  );

  const canonicalPayload = useMemo<StudioAdvisoryCanonicalPayload | null>(() => {
    if (!boundedWindow.passageText.trim()) return null;
    if (mode === 'bilingual-pair' && !boundedTargetWindow?.passageText.trim()) {
      return null;
    }
    return {
      provider,
      modelId,
      mode,
      sourceLanguage,
      ...(mode === 'bilingual-pair' ? { targetLanguage } : {}),
      declaredSection,
      passageText: boundedWindow.passageText,
      ...(mode === 'bilingual-pair' && boundedTargetWindow?.passageText
        ? { targetPassageText: boundedTargetWindow.passageText }
        : {}),
      focusedSpan: boundedWindow.focusedSpan,
      scopedConcepts,
    };
  }, [
    provider,
    modelId,
    mode,
    sourceLanguage,
    targetLanguage,
    declaredSection,
    boundedWindow,
    boundedTargetWindow,
    scopedConcepts,
  ]);

  useEffect(() => {
    let active = true;
    if (!canonicalPayload) {
      setPayloadDigest(null);
      return () => {
        active = false;
      };
    }
    setPayloadDigest(null);
    void computeStudioAdvisoryPayloadDigest(canonicalPayload)
      .then((computed) => {
        if (active) setPayloadDigest(computed);
      })
      .catch(() => {
        if (active) setPayloadDigest(null);
      });
    return () => {
      active = false;
    };
  }, [canonicalPayload]);

  const activeContextKey = useMemo(() => {
    const targetSpanKey = boundedTargetWindow?.focusedSpan
      ? `${boundedTargetWindow.focusedSpan.start}:${boundedTargetWindow.focusedSpan.end}`
      : 'none';
    return [
      payloadDigest ?? 'pending',
      runDigest ?? '',
      libraryGeneration ?? '',
      libraryRevision ?? '',
      usingSyntheticDemoSnapshot ? 'demo' : 'canonical',
      policyIdentity ?? '',
      String(documentEpoch),
      segmentId ?? '',
      selectedFinding?.key ?? '',
      targetSpanKey,
      provider,
      modelId,
      String(sessionEpoch),
    ].join('|');
  }, [
    payloadDigest,
    runDigest,
    libraryGeneration,
    libraryRevision,
    usingSyntheticDemoSnapshot,
    policyIdentity,
    documentEpoch,
    segmentId,
    selectedFinding?.key,
    boundedTargetWindow?.focusedSpan,
    provider,
    modelId,
    sessionEpoch,
  ]);

  const liveIdentityRef = useRef<StudioAdvisoryLiveIdentity | null>(null);
  liveIdentityRef.current = payloadDigest
    ? {
        contextKey: activeContextKey,
        payloadDigest,
        provider,
        modelId,
        sessionEpoch,
        runDigest,
        libraryGeneration,
        libraryRevision,
        policyIdentity,
        documentEpoch,
        segmentId,
        findingKey: selectedFinding?.key ?? null,
      }
    : null;

  useEffect(() => {
    controllerRef.current?.invalidateAndAbort();
    setBusy(false);
    setResponse(null);
    setErrorMessage(null);
    setOmissionNotice(null);
    setConsentedContextKey(null);
  }, [activeContextKey]);

  const userConsented = Boolean(payloadDigest && consentedContextKey === activeContextKey);

  const selectedOption =
    STUDIO_PROVIDER_OPTIONS.find((p) => p.id === provider) ?? STUDIO_PROVIDER_OPTIONS[0];
  const providerMeta = providerStatus?.providers?.[provider];
  const badge = describeProviderConnectionBadge({
    meta: providerMeta,
    callerAccessToken,
    chatgptOauthToken,
  });

  const openAiMissingCredential =
    provider === 'chatgpt-siwc' &&
    Boolean(providerMeta) &&
    !providerMeta?.hasServerCredential &&
    !(providerMeta?.siwcClientConfigured && chatgptOauthToken.trim().length > 0);

  const hasCallerToken = callerAccessToken.trim().length > 0;
  const canSend =
    Boolean(canonicalPayload) &&
    Boolean(payloadDigest) &&
    userConsented &&
    hasCallerToken &&
    !openAiMissingCredential &&
    !busy;

  const handleRequestAdvisory = async () => {
    if (!canonicalPayload || !payloadDigest || !liveIdentityRef.current || busy) return;
    setErrorMessage(null);
    setOmissionNotice(null);
    setResponse(null);

    const controller = controllerRef.current;
    if (!controller) return;

    const outcome = await controller.execute({
      payload: canonicalPayload,
      payloadDigest,
      expectedIdentity: liveIdentityRef.current,
      getLiveIdentity: () => liveIdentityRef.current,
      userConsented,
      authHeaders: buildCallerAuthHeaders(callerAccessToken),
      oauthAccessToken:
        provider === 'chatgpt-siwc' ? chatgptOauthToken.trim() || undefined : undefined,
      onStart: () => {
        setBusy(true);
      },
      onSuccess: (res) => {
        setResponse(res.advisory);
        if (res.rejectedItemCount > 0) {
          setOmissionNotice(
            `${res.rejectedItemCount} ungrounded advisory item(s) were filtered fail-closed.`,
          );
        }
        markProviderSuccess(provider);
      },
      onError: ({ message }) => {
        setErrorMessage(message);
      },
    });

    setBusy(false);
    if (outcome.status === 'cancelled') {
      setErrorMessage(outcome.errorMessage ?? 'Contextual advisory request cancelled.');
    }
  };

  const handleCancelAdvisory = () => {
    controllerRef.current?.invalidateAndAbort();
    setBusy(false);
    setErrorMessage('Contextual advisory request cancelled by user.');
  };

  return (
    <div
      className="panel stack-sm"
      style={{ background: 'var(--d-surface-subtle, #f8fafc)' }}
      data-testid="studio-contextual-llm-advisory-panel"
    >
      <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div>
          <span className="status-label">
            OPTIONAL CONTEXTUAL LLM ADVISORY (F08 · BOUNDED EXCERPT)
          </span>
          <h3 style={{ margin: '0.15rem 0 0' }}>
            Passage &amp; Lexicon-Grounded Contextual Advisory
          </h3>
        </div>
        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
          <span className={badge.toneClass} data-testid="studio-llm-prerequisite-badge">
            {!statusChecked ? 'Opt-in external LLM (checking status)' : badge.label}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="toggle-studio-llm-advisory-btn"
            onClick={() => setIsOpen((prev) => !prev)}
          >
            {isOpen ? 'Hide contextual LLM advisory' : 'Open contextual LLM advisory'}
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="stack-sm" data-testid="studio-llm-advisory-drawer">
          <div
            className="row-inline"
            style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
          >
            <p className="small muted" style={{ margin: 0, flex: '1 1 320px' }}>
              Sends only the bounded passage window (&le;{' '}
              {MAX_STUDIO_ADVISORY_PASSAGE_CHARS.toLocaleString('en-US')} UTF-16 chars around the
              selected span) and up to {scopedConcepts.length} grounded Lexicon concept meaning(s)
              to your selected server-configured provider. <strong>Never</strong> auto-rewrites your
              manuscript or mutates your Lexicon.
            </p>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="studio-manage-ai-connections-btn"
              onClick={() => setShowConnectionSettings((v) => !v)}
            >
              {showConnectionSettings ? 'Hide AI connections' : 'Manage AI connections'}
            </button>
          </div>

          {showConnectionSettings && <AiConnectionSettingsPanel compact />}

          {statusChecked && (!badge.readyForDirectInvocation || openAiMissingCredential) && (
            <div
              className="banner banner-warning small"
              role="status"
              data-testid="studio-llm-gated-notice"
              style={{ marginBottom: 0 }}
            >
              <strong>External LLM execution gated:</strong>{' '}
              {!hasCallerToken
                ? 'Session caller access token is required (enter it under "Manage AI connections"). Consent alone never authorizes outbound requests.'
                : openAiMissingCredential
                  ? providerMeta?.siwcClientConfigured
                    ? 'OPENAI_SIWC_CLIENT_ID alone is not an API key or bearer credential. Provide a session OpenAI OAuth access token under "Manage AI connections", configure server OPENAI_API_KEY, or use Discover Manual Packet Exchange.'
                    : 'OpenAI credential prerequisite is missing (requires server OPENAI_API_KEY or SIWC OAuth registration + session OAuth token).'
                  : providerMeta?.setupRequirementNote ??
                    'Server prerequisites for this provider are not currently open.'}{' '}
              Deterministic Academic Studio QA remains fully available offline.
            </div>
          )}

          <div className="form-grid">
            <div className="field">
              <label htmlFor="studio-advisory-provider">AI Provider</label>
              <select
                id="studio-advisory-provider"
                className="select"
                data-testid="studio-advisory-provider-select"
                value={provider}
                onChange={(e) => {
                  const next = e.target.value as StudioAiProviderId;
                  setProvider(next);
                  const found = STUDIO_PROVIDER_OPTIONS.find((opt) => opt.id === next);
                  if (found) setModelId(found.defaultModel);
                }}
              >
                {STUDIO_PROVIDER_OPTIONS.map((p) => {
                  const meta = providerStatus?.providers?.[p.id];
                  const suffix =
                    !statusChecked || !meta
                      ? ''
                      : p.id === 'chatgpt-siwc' &&
                          meta.siwcClientConfigured &&
                          !meta.hasServerCredential
                        ? ' (OAuth client only · session token needed)'
                        : meta.configured
                          ? meta.lastSuccessfulRequestIso
                            ? ' (Reachable)'
                            : ' (Configured · unverified)'
                          : ' (Credential missing)';
                  return (
                    <option key={p.id} value={p.id}>
                      {p.label}
                      {suffix}
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="field">
              <label htmlFor="studio-advisory-model">Model</label>
              <select
                id="studio-advisory-model"
                className="select"
                data-testid="studio-advisory-model-select"
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
              >
                {selectedOption.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="concept-card stack-xs" data-testid="studio-llm-payload-preview">
            <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <strong className="small">Exact Bounded Outbound Payload Preview</strong>
              <span className="mono small muted">
                {provider} · {modelId} · {mode} · {sourceLanguage}
                {mode === 'bilingual-pair' ? ` -> ${targetLanguage}` : ''} · section:{' '}
                {declaredSection}
              </span>
            </div>

            <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <span className="small muted">Source passage window</span>
              <span className="mono small muted">
                {boundedWindow.passageText.length} / {MAX_STUDIO_ADVISORY_PASSAGE_CHARS} UTF-16 chars
                {boundedWindow.focusedSpan
                  ? ` · span [${boundedWindow.focusedSpan.start}, ${boundedWindow.focusedSpan.end}) "${boundedWindow.focusedSpan.surface}"`
                  : ' · passage-level'}
              </span>
            </div>
            <div className="mono small muted" style={{ whiteSpace: 'pre-wrap' }}>
              {boundedWindow.passageText || '(No source passage text)'}
            </div>

            {mode === 'bilingual-pair' && (
              <>
                <div
                  className="row-inline"
                  style={{ justifyContent: 'space-between', flexWrap: 'wrap', marginTop: '0.25rem' }}
                >
                  <span className="small muted">Target passage window ({targetLanguage})</span>
                  <span className="mono small muted">
                    {boundedTargetWindow?.passageText.length ?? 0} /{' '}
                    {MAX_STUDIO_ADVISORY_PASSAGE_CHARS} UTF-16 chars
                    {boundedTargetWindow?.focusedSpan
                      ? ` · target span [${boundedTargetWindow.focusedSpan.start}, ${boundedTargetWindow.focusedSpan.end}) "${boundedTargetWindow.focusedSpan.surface}"`
                      : ''}
                  </span>
                </div>
                <div className="mono small muted" style={{ whiteSpace: 'pre-wrap' }}>
                  {boundedTargetWindow?.passageText || '(No target passage text)'}
                </div>
              </>
            )}

            {scopedConcepts.length > 0 && (
              <div className="stack-xs">
                <span className="small muted">
                  Scoped Lexicon concepts ({scopedConcepts.length}):
                </span>
                <div className="row-inline small" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                  {scopedConcepts.map((c) => (
                    <span key={c.conceptId} className="tag tag-indigo">
                      {c.preferredLabel} [{c.expressions.join(', ')}] ({c.conceptId.slice(0, 8)}
                      {c.protectedByAssertion ? ' · PROTECTED' : ''})
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="mono small muted" data-testid="studio-llm-payload-digest">
              Payload SHA-256 digest: {payloadDigest ? payloadDigest : 'computing…'}
            </div>
          </div>

          <div
            className="row-inline"
            style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
          >
            <label className="checkbox-row small" style={{ flex: '1 1 320px' }}>
              <input
                type="checkbox"
                data-testid="studio-llm-consent-checkbox"
                checked={userConsented}
                disabled={!payloadDigest || busy}
                onChange={(e) =>
                  setConsentedContextKey(e.target.checked ? activeContextKey : null)
                }
              />
              <span>
                I explicitly consent to send this exact bounded excerpt preview (digest{' '}
                <code className="mono">{payloadDigest ? payloadDigest.slice(0, 12) : '…'}</code>) and
                scoped Lexicon terms to {selectedOption.label} for read-only advisory inspection.
              </span>
            </label>
            <div className="row-inline" style={{ gap: '0.45rem' }}>
              {busy && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="cancel-studio-llm-advisory-btn"
                  onClick={handleCancelAdvisory}
                >
                  Cancel request
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="request-studio-llm-advisory-btn"
                disabled={!canSend}
                onClick={() => void handleRequestAdvisory()}
              >
                {busy ? 'Requesting contextual advisory…' : 'Request Contextual LLM Advisory'}
              </button>
            </div>
          </div>

          {errorMessage && (
            <div
              className="banner banner-error small"
              role="alert"
              data-testid="studio-llm-error-banner"
              style={{ marginBottom: 0 }}
            >
              <strong>Contextual advisory notice:</strong> {errorMessage}
            </div>
          )}

          {omissionNotice && (
            <div
              className="banner banner-warning small"
              role="status"
              data-testid="studio-llm-omission-banner"
              style={{ marginBottom: 0 }}
            >
              <strong>Grounding filter applied:</strong> {omissionNotice}
            </div>
          )}

          {response && (
            <div className="stack-xs" data-testid="studio-llm-advisory-results">
              <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                <strong className="small">
                  Grounded Advisory Notes ({response.items.length}) · {response.modelId}
                </strong>
                <span className="tag tag-amber">Read-only · Auto-rewrite forbidden</span>
              </div>
              {response.items.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>
                  No grounded advisory items returned for this passage span.
                </p>
              ) : (
                response.items.map((item) => (
                  <div key={item.advisoryId} className="concept-card stack-xs">
                    <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                      <div className="row-inline">
                        <span className="tag tag-indigo">{item.status}</span>
                        <strong className="mono small">{item.focusSurface}</strong>
                        {item.groundedConceptId && (
                          <span className="tag tag-mono">
                            concept {item.groundedConceptId.slice(0, 8)}
                          </span>
                        )}
                      </div>
                      {item.optionalSuggestedPhrasing ? (
                        <span className="tag tag-accent">
                          Advisory phrasing: {item.optionalSuggestedPhrasing}
                        </span>
                      ) : (
                        <span className="small muted">No replacement phrasing</span>
                      )}
                    </div>
                    <p className="small" style={{ margin: 0 }}>
                      {item.explanation}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
