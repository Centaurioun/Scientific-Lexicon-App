'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ALLOWED_PROVIDER_MODELS,
  type AiProvidersStatusResponse,
} from '@/application/ai-providers';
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
  extractBoundedPassageWindow,
  type StudioAiProviderId,
  type StudioContextualAdvisoryResponse,
} from '@/domain/writing-qa-advisory';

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
}: ContextualLlmAdvisoryPanelProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [provider, setProvider] = useState<StudioAiProviderId>('gemini');
  const [modelId, setModelId] = useState<string>('gemini-2.5-flash');
  const [userConsented, setUserConsented] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [response, setResponse] = useState<StudioContextualAdvisoryResponse | null>(null);
  const [statusData, setStatusData] = useState<AiProvidersStatusResponse | null>(null);
  const [statusChecked, setStatusChecked] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void (async () => {
      try {
        const res = await fetch('/api/ai-review/status');
        if (!res.ok) {
          if (active) setStatusChecked(true);
          return;
        }
        const data = (await res.json()) as AiProvidersStatusResponse;
        if (!active) return;
        setStatusData(data);
        setStatusChecked(true);
      } catch {
        if (!active) return;
        setStatusChecked(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [isOpen]);

  const boundedWindow = useMemo(
    () =>
      extractBoundedPassageWindow(
        sourcePassageFullText,
        selectedFinding?.sourceSpan ?? null,
        MAX_STUDIO_ADVISORY_PASSAGE_CHARS,
      ),
    [sourcePassageFullText, selectedFinding],
  );

  const boundedTargetText = useMemo(() => {
    if (mode !== 'bilingual-pair' || !targetPassageFullText) return undefined;
    const targetWin = extractBoundedPassageWindow(
      targetPassageFullText,
      selectedFinding?.targetSpan ?? null,
      MAX_STUDIO_ADVISORY_PASSAGE_CHARS,
    );
    return targetWin.passageText;
  }, [mode, targetPassageFullText, selectedFinding]);

  const scopedConcepts = useMemo(
    () => buildScopedConceptContexts(scopedGlossary, selectedFinding),
    [scopedGlossary, selectedFinding],
  );

  useEffect(() => {
    setResponse(null);
    setErrorMessage(null);
  }, [boundedWindow.passageText, boundedWindow.focusedSpan?.start, boundedWindow.focusedSpan?.end]);

  const selectedOption =
    STUDIO_PROVIDER_OPTIONS.find((p) => p.id === provider) ?? STUDIO_PROVIDER_OPTIONS[0];
  const providerStatus = statusData?.providers?.[provider];
  const providerReady = Boolean(providerStatus?.authorizedEndpointEnabled);

  const handleRequestAdvisory = async () => {
    if (!userConsented || busy || !boundedWindow.passageText.trim()) return;
    setBusy(true);
    setErrorMessage(null);
    setResponse(null);
    try {
      const res = await fetch('/api/writing-qa/advisory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userConsented: true,
          provider,
          modelId,
          mode,
          sourceLanguage,
          targetLanguage: mode === 'bilingual-pair' ? targetLanguage : undefined,
          declaredSection,
          passageText: boundedWindow.passageText,
          targetPassageText: boundedTargetText,
          focusedSpan: boundedWindow.focusedSpan,
          scopedConcepts,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        errorMessage?: string;
        advisory?: StudioContextualAdvisoryResponse;
      };
      if (!res.ok || !data.ok || !data.advisory) {
        throw new Error(
          data.errorMessage || `Contextual advisory request failed (HTTP ${res.status}).`,
        );
      }
      setResponse(data.advisory);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to complete contextual LLM advisory.',
      );
    } finally {
      setBusy(false);
    }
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
        <div className="row-inline">
          <span
            className={`tag ${providerReady ? 'tag-green' : 'tag-amber'}`}
            data-testid="studio-llm-prerequisite-badge"
          >
            {!statusChecked
              ? 'Opt-in external LLM (gated)'
              : providerReady
                ? `${selectedOption.label} ready`
                : 'External LLM prerequisites gated (local deterministic QA active)'}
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
          <p className="small muted" style={{ margin: 0 }}>
            Sends only the bounded passage window (&le;{' '}
            {MAX_STUDIO_ADVISORY_PASSAGE_CHARS.toLocaleString('en-US')} UTF-16 chars around the
            selected span) and up to {scopedConcepts.length} grounded Lexicon concept meaning(s) to
            your selected server-configured provider. <strong>Never</strong> auto-rewrites your
            manuscript or mutates your Lexicon.
          </p>

          {statusChecked && !providerReady && (
            <div
              className="banner banner-warning small"
              role="status"
              data-testid="studio-llm-gated-notice"
              style={{ marginBottom: 0 }}
            >
              <strong>External LLM prerequisites not enabled:</strong> Server route{' '}
              <code>/api/writing-qa/advisory</code> is fail-closed unless{' '}
              <code>TERMFORGE_EXTERNAL_AI_ENABLED=true</code>,{' '}
              <code>TERMFORGE_AI_ACCESS_TOKEN</code>, and the server API key for{' '}
              <strong>{selectedOption.label}</strong> are configured. Deterministic Academic Studio
              checks remain fully available offline.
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
                {STUDIO_PROVIDER_OPTIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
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
              <strong className="small">Bounded Outbound Context Preview</strong>
              <span className="mono small muted">
                {boundedWindow.passageText.length} / {MAX_STUDIO_ADVISORY_PASSAGE_CHARS} UTF-16 chars
                {boundedWindow.focusedSpan
                  ? ` · span [${boundedWindow.focusedSpan.start}, ${boundedWindow.focusedSpan.end}) "${boundedWindow.focusedSpan.surface}"`
                  : ' · passage-level'}
              </span>
            </div>
            <div className="mono small muted" style={{ whiteSpace: 'pre-wrap' }}>
              {boundedWindow.passageText || '(No passage text)'}
            </div>
            {scopedConcepts.length > 0 && (
              <div className="row-inline small" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                <span className="muted">Grounded Lexicon concepts:</span>
                {scopedConcepts.map((c) => (
                  <span key={c.conceptId} className="tag tag-indigo">
                    {c.preferredLabel} ({c.conceptId.slice(0, 8)}
                    {c.protectedByAssertion ? ' · PROTECTED' : ''})
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <label className="checkbox-row small">
              <input
                type="checkbox"
                data-testid="studio-llm-consent-checkbox"
                checked={userConsented}
                onChange={(e) => setUserConsented(e.target.checked)}
              />
              <span>
                I explicitly consent to send this synthetic bounded passage excerpt and scoped
                Lexicon terms to {selectedOption.label} for read-only advisory inspection.
              </span>
            </label>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="request-studio-llm-advisory-btn"
              disabled={!userConsented || busy || !boundedWindow.passageText.trim()}
              onClick={() => void handleRequestAdvisory()}
            >
              {busy ? 'Requesting contextual advisory…' : 'Request Contextual LLM Advisory'}
            </button>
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
