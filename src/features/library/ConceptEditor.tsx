'use client';

import { FormField } from '@/components/FormField';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentScientificWorkflowError } from '@/features/ui-locale/scientific-workflow-copy';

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
  const {locale,t}=useUiLocale();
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
  const [textFieldError, setTextFieldError] = useState<string | null>(null);
  const [homonymReasonError, setHomonymReasonError] = useState<string | null>(null);
  const [labelsJsonError, setLabelsJsonError] = useState<string | null>(null);
  const [definitionsJsonError, setDefinitionsJsonError] = useState<string | null>(null);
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
  const homonymReasonInputRef = useRef<HTMLInputElement | null>(null);
  const labelsTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const definitionsTextareaRef = useRef<HTMLTextAreaElement | null>(null);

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
        <p className="status-label">{t('editor.panel')}</p>
        <h2 id="editor-idle-heading">{t('editor.idle')}</h2>
        <p className="muted small">
          {t('editor.idleBody')}
        </p>
        <hr className="divider" />
        <div className="stack-sm small muted">
          <div>{t('editor.partial')}</div>
          <div>{t('editor.homonym')}</div>
          <div>{t('editor.unicode')}</div>
          <div>{t('editor.explicit')}</div>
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
      setLabelsJsonError(null);
      setDefinitionsJsonError(null);

      let parsedLabels: ConceptLabel[] | undefined;
      let parsedDefinitions: ConceptDefinition[] | undefined;

      if (isConcept) {
        try {
          const parsed = JSON.parse(labelsJson) as unknown;
          if (!Array.isArray(parsed)) {
            throw new Error('Labels must be a valid JSON array.');
          }
          parsedLabels = parsed as ConceptLabel[];
        } catch (error) {
          const msg = error instanceof Error ? error.message : 'Invalid metadata. Check JSON fields.';
          setLabelsJsonError(msg);
          setLocalError(msg);
          onValidationError(msg);
          labelsTextareaRef.current?.focus();
          return;
        }

        try {
          const parsed = JSON.parse(definitionsJson) as unknown;
          if (!Array.isArray(parsed)) {
            throw new Error('Definitions must be a valid JSON array.');
          }
          parsedDefinitions = parsed as ConceptDefinition[];
        } catch (error) {
          const msg = error instanceof Error ? error.message : 'Invalid metadata. Check JSON fields.';
          setDefinitionsJsonError(msg);
          setLocalError(msg);
          onValidationError(msg);
          definitionsTextareaRef.current?.focus();
          return;
        }
      }

      try {
        const op = isConcept
          ? {
              kind: 'updateConceptMetadata' as const,
              opId: crypto.randomUUID(),
              conceptId: mode.concept.id,
              expectedRevision: mode.concept.revision,
              labels: parsedLabels!,
              subjectFields: subjectFields.split('\n').map((v) => v.trim()).filter(Boolean),
              definitions: parsedDefinitions!,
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
        <p className="status-label">{t('closure.editor.metadata')}</p>
        <h2 id="metadata-editor-heading">{isConcept ? t('editor.editConcept')+' '+mode.concept.id.slice(0,8) : t('editor.editLexical')+' “'+mode.expression.text+'”'}</h2>
        {localError && <div className="banner banner-warning" role="alert">{presentScientificWorkflowError(locale,localError)}</div>}
        <form className="stack-md" onSubmit={(event) => void submitMetadata(event)}>
          {isConcept ? (
            <>
              <FormField
                label={t('editor.labels')}
                error={labelsJsonError ? presentScientificWorkflowError(locale, labelsJsonError) : undefined}
              >
                {(controlProps) => (
                  <textarea
                    {...controlProps}
                    ref={labelsTextareaRef}
                    className="input"
                    rows={5}
                    value={labelsJson}
                    onChange={(e) => {
                      setLabelsJson(e.target.value);
                      if (labelsJsonError) setLabelsJsonError(null);
                    }}
                    disabled={disabled}
                  />
                )}
              </FormField>
              <FormField
                label={t('editor.definitions')}
                error={definitionsJsonError ? presentScientificWorkflowError(locale, definitionsJsonError) : undefined}
              >
                {(controlProps) => (
                  <textarea
                    {...controlProps}
                    ref={definitionsTextareaRef}
                    className="input"
                    rows={7}
                    value={definitionsJson}
                    onChange={(e) => {
                      setDefinitionsJson(e.target.value);
                      if (definitionsJsonError) setDefinitionsJsonError(null);
                    }}
                    disabled={disabled}
                  />
                )}
              </FormField>
              <label>{t('editor.fields')}<textarea className="input" rows={3} value={subjectFields} onChange={(e) => setSubjectFields(e.target.value)} disabled={disabled} /></label>
              <label>{t('editor.profiles')}<textarea className="input" rows={2} value={domainProfileIds} onChange={(e) => setDomainProfileIds(e.target.value)} disabled={disabled} /></label>
              <label>{t('editor.notes')}<textarea className="input" rows={4} value={conceptNotes} onChange={(e) => setConceptNotes(e.target.value)} disabled={disabled} /></label>
            </>
          ) : (
            <>
              <label>{t('editor.lexicalClass')}<select className="select" value={lexicalClass} onChange={(e) => setLexicalClass(e.target.value as LexicalMetadata['classKind'])} disabled={disabled}>{['unknown','tr-plain-noun','tr-possessive-3sg-compound','tr-softening-stem','tr-nonsoftening-loan','en-regular-noun','en-invariable','scientific-symbol'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
              <label>{t('editor.alternates')}<textarea className="input" rows={3} value={alternateForms} onChange={(e) => setAlternateForms(e.target.value)} disabled={disabled} /></label>
              <label>{t('editor.blocked')}<textarea className="input" rows={3} value={blockedForms} onChange={(e) => setBlockedForms(e.target.value)} disabled={disabled} /></label>
              <label>{t('editor.reviewNote')}<textarea className="input" rows={3} value={lexicalNote} onChange={(e) => setLexicalNote(e.target.value)} disabled={disabled} /></label>
              <p className="muted small">{t('closure.editor.classification')}</p>
            </>
          )}
          <div className="form-actions"><button type="submit" className="btn btn-primary" disabled={disabled}>{t('editor.preview')}</button><button type="button" className="btn" onClick={onCancel} disabled={disabled}>{t('editor.close')}</button></div>
        </form>
      </section>
    );
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    setTextFieldError(null);
    setHomonymReasonError(null);

    if (text.trim().length === 0) {
      const msg = 'Expression text cannot be empty or whitespace-only.';
      setLocalError(msg);
      setTextFieldError(msg);
      onValidationError(msg);
      textInputRef.current?.focus();
      return;
    }

    const now = new Date().toISOString();
    const langUse = parseLanguageOption(language);

    if (duplicatePreflight?.status === 'same-concept-exact-duplicate') {
      const msg = duplicatePreflight.message;
      setLocalError(msg);
      setTextFieldError(msg);
      onValidationError(msg);
      textInputRef.current?.focus();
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
            setHomonymReasonError(msg);
            onValidationError(msg);
            homonymReasonInputRef.current?.focus();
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
      setTextFieldError(msg);
      onValidationError(msg);
      textInputRef.current?.focus();
    }
  };

  const title =
    mode.kind === 'create-concept'
      ? t('editor.createTitle')
      : mode.kind === 'add-expression'
        ? t('editor.addTitle')+' '+mode.concept.id.slice(0,8)
        : t('lexicon.editExpression')+' “'+mode.expression.text+'”';

  const textLabel =
    mode.kind === 'create-concept' ? t('editor.initialText') : t('editor.expressionText');
  const langLabel =
    mode.kind === 'create-concept' ? t('editor.language') : t('editor.expressionLanguage');
  const roleLabel =
    mode.kind === 'create-concept' ? t('editor.role') : t('editor.expressionRole');

  return (
    <section className="panel sticky-panel" aria-labelledby="editor-form-heading">
      <p className="status-label">
        {mode.kind === 'create-concept'
          ? t('editor.new')
          : mode.kind === 'add-expression'
            ? t('editor.add')
            : t('editor.edit')}
      </p>
      <h2 id="editor-form-heading">{title}</h2>

      {isProtected && (
        <div className="banner banner-warning">
          <strong>{t('editor.protected')}</strong> {t('editor.text')} (
          <span className="mono">{mode.expression.text}</span>) {t('editor.andLanguage')} (
          <span className="mono">{formatLanguageUse(mode.expression.language)}</span>) — {t('editor.protectedBody')}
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
            <strong>{t('editor.preflight')}:</strong>{' '}
            {locale === 'en' ? duplicatePreflight.message : t(`preflight.${duplicatePreflight.status}`)}
            {locale === 'tr' && <details><summary>{t('shell.details')}</summary><p>{duplicatePreflight.message}</p></details>}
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
                        {t('closure.editor.link').replace('{id}', () => String(mc.conceptId.slice(0, 8)))}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {mode.kind === 'create-concept' && duplicatePreflight.canOverrideAsHomonym && (
            <FormField
              id="editor-homonym-override-reason"
              label={t('editor.homonymReason')}
              error={
                homonymReasonError
                  ? presentScientificWorkflowError(locale, homonymReasonError)
                  : undefined
              }
            >
              {(controlProps) => (
                <input
                  {...controlProps}
                  ref={homonymReasonInputRef}
                  type="text"
                  className="input"
                  data-testid="editor-homonym-override-input"
                  value={homonymOverrideReason}
                  onChange={(e) => {
                    setHomonymOverrideReason(e.target.value);
                    if (homonymReasonError) setHomonymReasonError(null);
                  }}
                  placeholder={t('closure.editor.homonym')}
                  disabled={disabled}
                />
              )}
            </FormField>
          )}
        </div>
      )}

      {localError && (
        <div className="banner banner-error" role="alert">
          {presentScientificWorkflowError(locale,localError)}
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="stack-md">
        <FormField
          id="editor-text-input"
          label={textLabel}
          error={textFieldError ? presentScientificWorkflowError(locale, textFieldError) : undefined}
        >
          {(controlProps) => (
            <input
              {...controlProps}
              ref={textInputRef}
              type="text"
              className="input"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                if (textFieldError) setTextFieldError(null);
                if (homonymReasonError) setHomonymReasonError(null);
              }}
              disabled={disabled}
              placeholder={t('closure.editor.example')}
              autoComplete="off"
            />
          )}
        </FormField>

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
              <option value="en">{t('editor.lang.en')}</option>
              <option value="en-US">{t('editor.lang.en-US')}</option>
              <option value="en-GB">{t('editor.lang.en-GB')}</option>
              <option value="tr">{t('editor.lang.tr')}</option>
              <option value="shared">{t('editor.lang.shared')}</option>
              <option value="undetermined">{t('editor.lang.undetermined')}</option>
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
                  {t(`termRole.${item}`)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="muted small" style={{ margin: 0 }}>
          {t('editor.roleNotice')}
        </p>

        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={disabled}>
            {t('editor.preview')}
          </button>
          <button type="button" className="btn" onClick={onCancel} disabled={disabled}>
            {t('editor.close')}
          </button>
        </div>
      </form>
    </section>
  );
}

