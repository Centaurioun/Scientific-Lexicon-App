import type { FormEvent } from 'react';
import type { PhraseSearchEntry } from '@/application/phrasebank-discovery';
import type { VariantRole } from '@/domain/phrasebank';
import { formatLanguageUse } from '@/domain/schema';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface PhrasebankRegisterViewProps {
  readonly t: (key: UiMessageKey) => string;
  readonly hasAnyPhrases: boolean;
  readonly pageItems: readonly PhraseSearchEntry[];
  readonly inspectedPhraseId: string | null;
  readonly addVariantTargetId: string | null;
  readonly extraVariantText: string;
  readonly extraVariantLang: string;
  readonly extraVariantRole: VariantRole;
  readonly safePageIndex: number;
  readonly totalPages: number;
  readonly totalMatchedItems: number;
  readonly pageSize: number;
  readonly onInspectPhrase: (phraseId: string) => void;
  readonly onToggleAddVariantTarget: (phraseId: string) => void;
  readonly onProposeArchivePhrase: (phraseId: string, archive: boolean) => void;
  readonly onExtraVariantTextChange: (text: string) => void;
  readonly onExtraVariantLangChange: (lang: string) => void;
  readonly onExtraVariantRoleChange: (role: VariantRole) => void;
  readonly onAddVariantSubmit: (event: FormEvent, phraseId: string) => void;
  readonly onCloseAddVariant: () => void;
  readonly onPrevPage: () => void;
  readonly onNextPage: () => void;
}

export function PhrasebankRegisterView({
  t,
  hasAnyPhrases,
  pageItems,
  inspectedPhraseId,
  addVariantTargetId,
  extraVariantText,
  extraVariantLang,
  extraVariantRole,
  safePageIndex,
  totalPages,
  totalMatchedItems,
  pageSize,
  onInspectPhrase,
  onToggleAddVariantTarget,
  onProposeArchivePhrase,
  onExtraVariantTextChange,
  onExtraVariantLangChange,
  onExtraVariantRoleChange,
  onAddVariantSubmit,
  onCloseAddVariant,
  onPrevPage,
  onNextPage,
}: PhrasebankRegisterViewProps) {
  return (
    <>
      {pageItems.length === 0 ? (
        <div className="empty-state" data-testid="phrasebank-empty-state">
          <h3>
            {!hasAnyPhrases
              ? t('pb.audit.empty')
              : t('pb.audit.noMatches')}
          </h3>
          <p>
            {!hasAnyPhrases
              ? t('pb.audit.emptyBody')
              : t('pb.audit.filterBody')}
          </p>
        </div>
      ) : (
        <div className="concept-list phrasebank-register" data-testid="phrase-list">
          {pageItems.map((entry) => (
            <article
              key={entry.phrase.id}
              className="concept-card stack-sm phrasebank-register-row"
              data-selected={inspectedPhraseId === entry.phrase.id}
              data-testid={`phrase-card-${entry.phrase.id}`}
            >
              <div className="concept-card-header" style={{ marginBottom: 0 }}>
                <div className="row-inline">
                  <span className="tag tag-accent">{entry.phrase.kind === 'phrase' ? t('pb.phrase') : t('pb.collocation')}</span>
                  <span className="tag tag-indigo">
                    {t(`pb.section.${entry.phrase.section}`)}
                  </span>
                  <span className="tag">
                    {t(`studio.rhetorical.${entry.phrase.rhetoricalFunction}`)}
                  </span>
                  <span className="tag">{t(`pb.equivalenceLabel.${entry.phrase.equivalenceKind}`)}</span>
                  {entry.phrase.sourceMarker === 'synthetic-sample' && (
                    <span className="tag tag-amber">{t('pb.audit.sample')}</span>
                  )}
                  {entry.phrase.archived && (
                    <span className="tag tag-danger">{t('pb.audit.archived')}</span>
                  )}
                </div>
                <div className="actions-nowrap">
                  <button
                    type="button"
                    className="btn btn-sm btn-subtle"
                    aria-pressed={inspectedPhraseId === entry.phrase.id}
                    aria-label={t('pb.audit.inspectAria').replace('{surface}', () => entry.primaryText)}
                    onClick={() => onInspectPhrase(entry.phrase.id)}
                  >
                    {t('pb.audit.inspect')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-expanded={addVariantTargetId === entry.phrase.id}
                    aria-controls={
                      addVariantTargetId === entry.phrase.id
                        ? `phrase-add-variant-form-${entry.phrase.id}`
                        : undefined
                    }
                    onClick={() => onToggleAddVariantTarget(entry.phrase.id)}
                  >
                    + Variant
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      onProposeArchivePhrase(
                        entry.phrase.id,
                        !entry.phrase.archived,
                      )
                    }
                  >
                    {entry.phrase.archived ? 'Restore' : 'Archive'}
                  </button>
                </div>
              </div>

              {entry.phrase.relatedCanonicalConceptIds.length > 0 && (
                <p className="muted small" data-testid={`unresolved-canonical-refs-${entry.phrase.id}`}>
                  {t('pb.audit.unresolvedRefs')}{' '}
                  <span className="mono">{entry.phrase.relatedCanonicalConceptIds.join(', ')}</span>
                </p>
              )}

              <div className="stack-sm">
                {entry.variants.map((variant) => (
                  <div
                    key={variant.id}
                    className="row-inline"
                    style={{ justifyContent: 'space-between' }}
                  >
                    <div>
                      <span className="tag tag-mono">
                        {formatLanguageUse(variant.language)}
                      </span>{' '}
                      <span className="tag">{t(`termRole.${variant.role}`)}</span>{' '}
                      <strong>{variant.text}</strong>
                    </div>
                  </div>
                ))}
              </div>

              {(entry.phrase.grammaticalPattern ||
                entry.phrase.usageRestrictions ||
                entry.phrase.equivalenceNote) && (
                <div className="small muted">
                  {entry.phrase.grammaticalPattern && (
                    <div>
                      <strong>{t('pb.audit.pattern')}</strong> {entry.phrase.grammaticalPattern}
                    </div>
                  )}
                  {entry.phrase.usageRestrictions && (
                    <div>
                      <strong>{t('pb.audit.usage')}</strong> {entry.phrase.usageRestrictions}
                    </div>
                  )}
                  {entry.phrase.equivalenceNote && (
                    <div>
                      <strong>{t('pb.audit.equivalence')}</strong> {entry.phrase.equivalenceNote}
                    </div>
                  )}
                </div>
              )}

              {addVariantTargetId === entry.phrase.id && (
                <form
                  id={`phrase-add-variant-form-${entry.phrase.id}`}
                  className="panel stack-sm"
                  style={{ background: 'var(--surface-subtle)', padding: '0.75rem' }}
                  onSubmit={(event) => onAddVariantSubmit(event, entry.phrase.id)}
                >
                  <div className="form-grid">
                    <div className="field" style={{ gridColumn: '1 / -1' }}>
                      <label htmlFor={`extra-var-text-${entry.phrase.id}`}>
                        {t('pb.audit.newVariant')}
                      </label>
                      <input
                        id={`extra-var-text-${entry.phrase.id}`}
                        className="input"
                        required
                        value={extraVariantText}
                        onChange={(event) => onExtraVariantTextChange(event.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor={`extra-var-lang-${entry.phrase.id}`}>{t('pb.language')}</label>
                      <select
                        id={`extra-var-lang-${entry.phrase.id}`}
                        className="select"
                        value={extraVariantLang}
                        onChange={(event) => onExtraVariantLangChange(event.target.value)}
                      >
                        <option value="en">en</option>
                        <option value="tr">tr</option>
                        <option value="en-US">en-US</option>
                        <option value="en-GB">en-GB</option>
                        <option value="shared">shared</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor={`extra-var-role-${entry.phrase.id}`}>{t('pb.role')}</label>
                      <select
                        id={`extra-var-role-${entry.phrase.id}`}
                        className="select"
                        value={extraVariantRole}
                        onChange={(event) =>
                          onExtraVariantRoleChange(event.target.value as VariantRole)
                        }
                      >
                        <option value="preferred">preferred</option>
                        <option value="alternative">alternative</option>
                        <option value="unspecified">unspecified</option>
                      </select>
                    </div>
                  </div>
                  <div className="row-inline">
                    <button type="submit" className="btn btn-primary btn-sm">
                      {t('pb.audit.previewVariant')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={onCloseAddVariant}
                    >
                      Close
                    </button>
                  </div>
                </form>
              )}
            </article>
          ))}
        </div>
      )}

      {totalMatchedItems > pageSize && (
        <div className="row-inline" style={{ justifyContent: 'space-between' }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={safePageIndex === 0}
            onClick={onPrevPage}
          >
            {t('review.previousPage')}
          </button>
          <span className="small muted">
            {t('audit28.pb.page').replace('{page}', String(safePageIndex + 1)).replace('{total}', String(totalPages)).replace('{count}', String(totalMatchedItems))}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={safePageIndex >= totalPages - 1}
            onClick={onNextPage}
          >
            {t('review.nextPage')}
          </button>
        </div>
      )}
    </>
  );
}
