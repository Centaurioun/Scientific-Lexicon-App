'use client';

import { useMemo, useRef, useState } from 'react';
import {
  EXPRESSION_ROLES,
  formatLanguageUse,
  isExpressionProtected,
  type Concept,
  type ConceptDefinition,
  type ConceptLabel,
  type Expression,
  type ExpressionRole,
  type LanguageUse,
  type LibrarySnapshot,
  type LexicalMetadata,
  createConceptRecord,
  createExpressionRecord,
  createProvenanceRecord,
} from '@/domain/schema';
import type { ChangeOp, ChangePayload } from '@/domain/changes';
import {
  createHomonymOverrideDecisionOp,
  evaluateCandidateDuplicatePreflight,
} from '@/application/library';

export type LanguageOptionValue = 'en' | 'en-US' | 'en-GB' | 'tr' | 'shared' | 'undetermined';

export function parseLanguageOption(value: LanguageOptionValue): LanguageUse {
  if (value === 'shared') return { kind: 'shared' };
  if (value === 'undetermined') return { kind: 'undetermined' };
  return { kind: 'language', tag: value };
}

export function toLanguageOption(language: LanguageUse): LanguageOptionValue {
  if (language.kind === 'language') return language.tag;
  return language.kind;
}

export type EditorMode =
  | { kind: 'idle' }
  | { kind: 'create-concept' }
  | { kind: 'add-expression'; concept: Concept }
  | { kind: 'edit-expression'; expression: Expression }
  | { kind: 'edit-concept-metadata'; concept: Concept }
  | { kind: 'edit-expression-lexical-metadata'; expression: Expression };

interface ConceptEditorProps {
  mode: EditorMode;
  snapshot: LibrarySnapshot;
  disabled: boolean;
  onCancel: () => void;
  onPropose: (payload: ChangePayload) => Promise<void>;
  onValidationError: (message: string) => void;
  onSwitchToAddExpression?: (concept: Concept) => void;
}

export function ConceptEditor({
  mode,
  snapshot,
  disabled,
  onCancel,
  onPropose,
  onValidationError,
  onSwitchToAddExpression,
}: ConceptEditorProps) {
  const initialText = mode.kind === 'edit-expression' ? mode.expression.text : '';
  const initialLang: LanguageOptionValue =
    mode.kind === 'edit-expression' ? toLanguageOption(mode.expression.language) : 'en';
  const initialRole: ExpressionRole =
    mode.kind === 'edit-expression' ? mode.expression.role : 'preferred';

  const [text, setText] = useState(initialText);
  const [language, setLanguage] = useState<LanguageOptionValue>(initialLang);
  const [role, setRole] = useState<ExpressionRole>(initialRole);
  const [homonymOverrideReason, setHomonymOverrideReason] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const conceptForMetadata = mode.kind === 'edit-concept-metadata' ? mode.concept : null;
  const expressionForMetadata = mode.kind === 'edit-expression-lexical-metadata' ? mode.expression : null;
  const [labelsJson, setLabelsJson] = useState(() => JSON.stringify(conceptForMetadata?.labels ?? [], null, 2));
  const [definitionsJson, setDefinitionsJson] = useState(() => JSON.stringify(conceptForMetadata?.definitions ?? [], null, 2));
  const [subjectFields, setSubjectFields] = useState(() => (conceptForMetadata?.subjectFields ?? []).join('\n'));
  const [domainProfileIds, setDomainProfileIds] = useState(() => (conceptForMetadata?.domainProfileIds ?? []).join('\n'));
  const [conceptNotes, setConceptNotes] = useState(() => conceptForMetadata?.notes ?? '');
  const [lexicalClass, setLexicalClass] = useState<LexicalMetadata['classKind']>(expressionForMetadata?.lexicalMetadata.classKind ?? 'unknown');
  const [alternateForms, setAlternateForms] = useState(() => (expressionForMetadata?.lexicalMetadata.allowlistedAlternates ?? []).join('\n'));
  const [blockedForms, setBlockedForms] = useState(() => (expressionForMetadata?.lexicalMetadata.blockedForms ?? []).join('\n'));
  const [lexicalNote, setLexicalNote] = useState(() => expressionForMetadata?.lexicalMetadata.note ?? '');
  const textInputRef = useRef<HTMLInputElement | null>(null);

  const duplicatePreflight = useMemo(() => {
    if (
      mode.kind !== 'create-concept' &&
      mode.kind !== 'add-expression' &&
      mode.kind !== 'edit-expression'
    ) {
      return null;
    }
    if (text.trim().length === 0) return null;
    const langUse = parseLanguageOption(language);
    const trimmedReason = homonymOverrideReason.trim();
    return evaluateCandidateDuplicatePreflight({
      snapshot,
      mode:
        mode.kind === 'create-concept'
          ? { kind: 'create-concept' }
          : mode.kind === 'add-expression'
            ? { kind: 'add-expression', targetConceptId: mode.concept.id }
            : {
                kind: 'edit-expression',
                expressionId: mode.expression.id,
                targetConceptId: mode.expression.conceptId,
              },
      text,
      language: langUse,
      homonymOverride:
        trimmedReason.length >= 3
          ? {
              confirmed: true,
              reason: trimmedReason,
              libraryGeneration: snapshot.libraryGeneration,
              baseLibraryRevision: snapshot.libraryRevision,
              observedSurface: text.trim(),
              language: langUse,
            }
          : null,
    });
  }, [mode, snapshot, text, language, homonymOverrideReason]);

  if (mode.kind === 'idle') {
    return (
      <section className="panel sticky-panel" aria-labelledby="editor-idle-heading">
        <p className="status-label">EDITOR PANEL</p>
        <h2 id="editor-idle-heading">Terminology actions</h2>
        <p className="muted small">
          Select <strong>New concept</strong> to create a concept and its initial expression
          atomically, or select an existing concept or expression to add bilingual forms, edit
          permitted fields, or record a user-confirmed assertion.
        </p>
        <hr className="divider" />
        <div className="stack-sm small muted">
          <div>• Partial bilingual concepts (EN-only, TR-only, shared) are valid.</div>
          <div>• Identical surface forms (e.g., PD) may belong to separate concepts via explicit homonym override.</div>
          <div>• Original scientific Unicode, spelling, punctuation, and case are preserved.</div>
          <div>• Every canonical change requires immutable preview and explicit approval.</div>
        </div>
      </section>
    );
  }

  const isProtected =
    mode.kind === 'edit-expression' &&
    isExpressionProtected(mode.expression, snapshot.assertions);

  if (mode.kind === 'edit-concept-metadata' || mode.kind === 'edit-expression-lexical-metadata') {
    const isConcept = mode.kind === 'edit-concept-metadata';
    const submitMetadata = async (event: React.FormEvent) => {
      event.preventDefault();
      setLocalError(null);
      try {
        const op = isConcept
          ? {
              kind: 'updateConceptMetadata' as const,
              opId: crypto.randomUUID(),
              conceptId: mode.concept.id,
              expectedRevision: mode.concept.revision,
              labels: JSON.parse(labelsJson) as ConceptLabel[],
              subjectFields: subjectFields.split('\n').map((v) => v.trim()).filter(Boolean),
              definitions: JSON.parse(definitionsJson) as ConceptDefinition[],
              notes: conceptNotes,
              domainProfileIds: domainProfileIds.split('\n').map((v) => v.trim()).filter(Boolean),
            }
          : {
              kind: 'updateExpressionLexicalMetadata' as const,
              opId: crypto.randomUUID(),
              id: mode.expression.id,
              expectedRevision: mode.expression.revision,
              lexicalMetadata: {
                classKind: lexicalClass,
                allowlistedAlternates: alternateForms.split('\n').map((v) => v.trim()).filter(Boolean),
                blockedForms: blockedForms.split('\n').map((v) => v.trim()).filter(Boolean),
                note: lexicalNote,
                policyRevision: mode.expression.lexicalMetadata.policyRevision,
              },
            };
        await onPropose({
          schemaVersion: 2,
          libraryGeneration: snapshot.libraryGeneration,
          batchId: crypto.randomUUID(),
          baseLibraryRevision: snapshot.libraryRevision,
          ops: [op],
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Invalid metadata. Check JSON fields.';
        setLocalError(msg);
        onValidationError(msg);
      }
    };
    return (
      <section className="panel sticky-panel" aria-labelledby="metadata-editor-heading">
        <p className="status-label">REVIEWED METADATA</p>
        <h2 id="metadata-editor-heading">{isConcept ? `Edit concept ${mode.concept.id.slice(0, 8)}` : `Edit lexical policy for “${mode.expression.text}”`}</h2>
        {localError && <div className="banner banner-warning" role="alert">{localError}</div>}
        <form className="stack-md" onSubmit={(event) => void submitMetadata(event)}>
          {isConcept ? (
            <>
              <label>Labels (JSON array of language/text records)<textarea className="input" rows={5} value={labelsJson} onChange={(e) => setLabelsJson(e.target.value)} disabled={disabled} /></label>
              <label>Definitions (JSON array of id/language/text/evidenceIds records)<textarea className="input" rows={7} value={definitionsJson} onChange={(e) => setDefinitionsJson(e.target.value)} disabled={disabled} /></label>
              <label>Subject fields (one per line)<textarea className="input" rows={3} value={subjectFields} onChange={(e) => setSubjectFields(e.target.value)} disabled={disabled} /></label>
              <label>Domain profile IDs (one per line)<textarea className="input" rows={2} value={domainProfileIds} onChange={(e) => setDomainProfileIds(e.target.value)} disabled={disabled} /></label>
              <label>Notes<textarea className="input" rows={4} value={conceptNotes} onChange={(e) => setConceptNotes(e.target.value)} disabled={disabled} /></label>
            </>
          ) : (
            <>
              <label>Lexical class<select className="select" value={lexicalClass} onChange={(e) => setLexicalClass(e.target.value as LexicalMetadata['classKind'])} disabled={disabled}>{['unknown','tr-plain-noun','tr-possessive-3sg-compound','tr-softening-stem','tr-nonsoftening-loan','en-regular-noun','en-invariable','scientific-symbol'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
              <label>Allowlisted alternate forms (one per line)<textarea className="input" rows={3} value={alternateForms} onChange={(e) => setAlternateForms(e.target.value)} disabled={disabled} /></label>
              <label>Blocked forms (one per line)<textarea className="input" rows={3} value={blockedForms} onChange={(e) => setBlockedForms(e.target.value)} disabled={disabled} /></label>
              <label>Review note<textarea className="input" rows={3} value={lexicalNote} onChange={(e) => setLexicalNote(e.target.value)} disabled={disabled} /></label>
              <p className="muted small">Classifications guide bounded advisory recognition only; they do not validate scientific meaning.</p>
            </>
          )}
          <div className="form-actions"><button type="submit" className="btn btn-primary" disabled={disabled}>Preview change</button><button type="button" className="btn" onClick={onCancel} disabled={disabled}>Close editor</button></div>
        </form>
      </section>
    );
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLocalError(null);

    if (text.trim().length === 0) {
      const msg = 'Expression text cannot be empty or whitespace-only.';
      setLocalError(msg);
      onValidationError(msg);
      textInputRef.current?.focus();
      return;
    }

    const now = new Date().toISOString();
    const langUse = parseLanguageOption(language);

    if (duplicatePreflight?.status === 'same-concept-exact-duplicate') {
      const msg = duplicatePreflight.message;
      setLocalError(msg);
      onValidationError(msg);
      return;
    }

    try {
      if (mode.kind === 'create-concept') {
        const hasDuplicateCollision =
          duplicatePreflight &&
          (duplicatePreflight.status === 'existing-active-collision' ||
            duplicatePreflight.status === 'homonym-override-ready' ||
            duplicatePreflight.status === 'existing-inactive-collision');

        let effectiveReason = homonymOverrideReason.trim();
        if (
          duplicatePreflight?.status === 'existing-active-collision' &&
          effectiveReason.length < 3
        ) {
          if (role === 'abbreviation' || role === 'acronym') {
            effectiveReason = `Distinct scientific abbreviation/acronym homonym (${text.trim()})`;
          } else {
            const msg = `${duplicatePreflight.message} Link to the existing concept instead, or enter a distinct homonym override reason below.`;
            setLocalError(msg);
            onValidationError(msg);
            return;
          }
        }

        const conceptId = crypto.randomUUID();
        const expressionId = crypto.randomUUID();
        const provenanceId = crypto.randomUUID();
        const ops: ChangeOp[] = [
          {
            kind: 'createConcept',
            opId: crypto.randomUUID(),
            concept: createConceptRecord({
              id: conceptId,
              createdAt: now,
              updatedAt: now,
            }),
            firstExpression: createExpressionRecord({
              id: expressionId,
              conceptId,
              text,
              language: langUse,
              role,
              createdAt: now,
              updatedAt: now,
            }),
            provenance: createProvenanceRecord({
              id: provenanceId,
              expressionId,
              kind: 'manual',
              createdAt: now,
              source: null,
            }),
          },
        ];

        if (hasDuplicateCollision && effectiveReason.length >= 3) {
          ops.push(
            createHomonymOverrideDecisionOp({
              opId: crypto.randomUUID(),
              decisionId: crypto.randomUUID(),
              conceptId,
              observedSurface: text.trim(),
              language: langUse,
              reason: effectiveReason,
              nowIso: now,
            }),
          );
        }

        await onPropose({
          schemaVersion: 2,
          libraryGeneration: snapshot.libraryGeneration,
          batchId: crypto.randomUUID(),
          baseLibraryRevision: snapshot.libraryRevision,
          ops,
        });
      } else if (mode.kind === 'add-expression') {
        const expressionId = crypto.randomUUID();
        const provenanceId = crypto.randomUUID();
        await onPropose({
          schemaVersion: 2,
          libraryGeneration: snapshot.libraryGeneration,
          batchId: crypto.randomUUID(),
          baseLibraryRevision: snapshot.libraryRevision,
          ops: [
            {
              kind: 'addExpression',
              opId: crypto.randomUUID(),
              expectedConceptRevision: mode.concept.revision,
              expression: createExpressionRecord({
                id: expressionId,
                conceptId: mode.concept.id,
                text,
                language: langUse,
                role,
                createdAt: now,
                updatedAt: now,
              }),
              provenance: createProvenanceRecord({
                id: provenanceId,
                expressionId,
                kind: 'manual',
                createdAt: now,
                source: null,
              }),
            },
          ],
        });
      } else {
        await onPropose({
          schemaVersion: 2,
          libraryGeneration: snapshot.libraryGeneration,
          batchId: crypto.randomUUID(),
          baseLibraryRevision: snapshot.libraryRevision,
          ops: [
            {
              kind: 'editExpression',
              opId: crypto.randomUUID(),
              id: mode.expression.id,
              expectedRevision: mode.expression.revision,
              text,
              language: langUse,
              role,
            },
          ],
        });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to construct change proposal.';
      setLocalError(msg);
      onValidationError(msg);
      textInputRef.current?.focus();
    }
  };

  const title =
    mode.kind === 'create-concept'
      ? 'Create concept with initial expression'
      : mode.kind === 'add-expression'
        ? `Add expression to concept ${mode.concept.id.slice(0, 8)}`
        : `Edit expression "${mode.expression.text}"`;

  const textLabel =
    mode.kind === 'create-concept' ? 'Initial expression text' : 'Expression text';
  const langLabel =
    mode.kind === 'create-concept' ? 'Language' : 'Expression language';
  const roleLabel =
    mode.kind === 'create-concept' ? 'Role' : 'Expression role';

  return (
    <section className="panel sticky-panel" aria-labelledby="editor-form-heading">
      <p className="status-label">
        {mode.kind === 'create-concept'
          ? 'NEW CONCEPT'
          : mode.kind === 'add-expression'
            ? 'ADD EXPRESSION'
            : 'EDIT EXPRESSION'}
      </p>
      <h2 id="editor-form-heading">{title}</h2>

      {isProtected && (
        <div className="banner banner-warning">
          <strong>User-confirmed protection active:</strong> Text (
          <span className="mono">{mode.expression.text}</span>) and language (
          <span className="mono">{formatLanguageUse(mode.expression.language)}</span>) are bound by
          an explicit user-confirmed assertion. Changing text or language will be rejected by the
          write gateway; role metadata remains editable.
        </div>
      )}

      {duplicatePreflight && duplicatePreflight.status !== 'clear' && (
        <div
          className={`banner ${
            duplicatePreflight.status === 'same-concept-exact-duplicate'
              ? 'banner-error'
              : 'banner-warning'
          } stack-sm`}
          data-testid="editor-duplicate-preflight-panel"
        >
          <div>
            <strong>Duplicate / Homonym Preflight ({duplicatePreflight.status}):</strong>{' '}
            {duplicatePreflight.message}
          </div>
          {duplicatePreflight.matchingConcepts.length > 0 && (
            <div className="row-inline small" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
              {duplicatePreflight.matchingConcepts.map((mc) => {
                const targetConcept = snapshot.concepts.find((c) => c.id === mc.conceptId);
                return (
                  <div key={mc.conceptId} className="row-inline" style={{ gap: '0.3rem' }}>
                    <span className="tag tag-mono">
                      {mc.preferredLabel} (concept {mc.conceptId.slice(0, 8)} ·{' '}
                      {mc.conceptLifecycleStatus})
                    </span>
                    {mode.kind === 'create-concept' && targetConcept && onSwitchToAddExpression && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        data-testid={`switch-to-link-concept-${mc.conceptId.slice(0, 8)}`}
                        onClick={() => onSwitchToAddExpression(targetConcept)}
                      >
                        Link to existing concept {mc.conceptId.slice(0, 8)} instead
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {mode.kind === 'create-concept' && duplicatePreflight.canOverrideAsHomonym && (
            <div className="field">
              <label htmlFor="editor-homonym-override-reason">
                Distinct homonym override reason (required to create a separate concept with the same surface)
              </label>
              <input
                id="editor-homonym-override-reason"
                type="text"
                className="input"
                data-testid="editor-homonym-override-input"
                value={homonymOverrideReason}
                onChange={(e) => setHomonymOverrideReason(e.target.value)}
                placeholder="e.g., Distinct scientific meaning (Probing Depth vs Parkinson Disease)"
                disabled={disabled}
              />
            </div>
          )}
        </div>
      )}

      {localError && (
        <div className="banner banner-error" role="alert">
          {localError}
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="stack-md">
        <div className="field">
          <label htmlFor="editor-text-input">{textLabel}</label>
          <input
            ref={textInputRef}
            id="editor-text-input"
            type="text"
            className="input"
            value={text}
            onChange={(event) => setText(event.target.value)}
            disabled={disabled}
            placeholder="e.g., TNF-α, tümör nekroz faktörü alfa, CD4+, PD"
            autoComplete="off"
          />
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="editor-language-select">{langLabel}</label>
            <select
              id="editor-language-select"
              className="select"
              value={language}
              onChange={(event) => setLanguage(event.target.value as LanguageOptionValue)}
              disabled={disabled}
            >
              <option value="en">English (en)</option>
              <option value="en-US">English US (en-US)</option>
              <option value="en-GB">English UK (en-GB)</option>
              <option value="tr">Turkish (tr)</option>
              <option value="shared">Shared (notation/symbol)</option>
              <option value="undetermined">Undetermined</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="editor-role-select">{roleLabel}</label>
            <select
              id="editor-role-select"
              className="select"
              value={role}
              onChange={(event) => setRole(event.target.value as ExpressionRole)}
              disabled={disabled}
            >
              {EXPRESSION_ROLES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="muted small" style={{ margin: 0 }}>
          Role &ldquo;preferred&rdquo; is a local editorial designation, not independent scientific
          verification.
        </p>

        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={disabled}>
            Preview change
          </button>
          <button type="button" className="btn" onClick={onCancel} disabled={disabled}>
            Close editor
          </button>
        </div>
      </form>
    </section>
  );
}

