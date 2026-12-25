'use client';

import { DataTable, DataTableHeaderCell } from '@/components/DataTable';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

import React from 'react';
import {
  MAX_CURATION_CART_OPS,
  type CurationCartItemPatch,
  type CurationCartState,
} from '@/application/curation-cart';
import type { ExtractionRun } from '@/domain/extraction';
import {
  formatLanguageUse,
  type ExpressionRole,
  type LanguageUse,
} from '@/domain/schema';
import type { RetainedRunMeta } from './concurrency-controller';

export interface StagedCurationCartPanelProps {
  curationCart: CurationCartState | null;
  run: ExtractionRun;
  retainedRunLink: RetainedRunMeta | null;
  includeRetainInCart: boolean;
  retentionConsent: boolean;
  retentionTitle: string;
  runIsStale: boolean;
  applying: boolean;
  onUpdateCartItem: (itemId: string, patch: CurationCartItemPatch) => void;
  onRemoveCartItem: (itemId: string) => void;
  onIncludeRetainInCartChange: (include: boolean) => void;
  onProposeStagedCart: () => void;
  onClearCurationCart: () => void;
}

export function StagedCurationCartPanel({
  curationCart,
  run,
  retainedRunLink,
  includeRetainInCart,
  retentionConsent,
  retentionTitle,
  runIsStale,
  applying,
  onUpdateCartItem,
  onRemoveCartItem,
  onIncludeRetainInCartChange,
  onProposeStagedCart,
  onClearCurationCart,
}: StagedCurationCartPanelProps) {
  const {t}=useUiLocale();
  return (
    <section
      className="panel stack-md"
      aria-labelledby="staged-curation-cart-heading"
      data-testid="staged-curation-cart-panel"
    >
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div>
          <p className="status-label">{t('cart.label')}</p>
          <h2 id="staged-curation-cart-heading">
            {t('cart.title')} ({curationCart?.items.length ?? 0} / {MAX_CURATION_CART_OPS} {t('cart.ops')})
          </h2>
          <p className="muted small">
            {t('cart.body')}
          </p>
        </div>
        <div className="row-inline">
          <span className="tag tag-mono" data-testid="cart-rev-badge">
            Base Rev {curationCart?.baseLibraryRevision ?? run.libraryRevision}
          </span>
          {retainedRunLink && retainedRunLink.forRunId === run.id && (
            <span className="tag tag-indigo" data-testid="active-retained-link-badge">
              {t('closure.cart.retained')} {retainedRunLink.documentId.slice(0, 8)}
            </span>
          )}
        </div>
      </div>

      {!curationCart || curationCart.items.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          {t('cart.empty')}
        </p>
      ) : (
        <>
          <DataTable
            wrapped
            caption={t('tableCaption.extractionCurationCart')}
            data-testid="curation-cart-table"
          >
            <thead>
              <tr>
                <DataTableHeaderCell>{t('cart.action')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('cart.surface')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('cart.language')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('cart.role')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('cart.target')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('cart.remove')}</DataTableHeaderCell>
              </tr>
            </thead>
              <tbody>
                {curationCart.items.map((item) => (
                  <tr key={item.itemId} data-testid="curation-cart-row">
                    <td>
                      <span
                        className={
                          item.kind === 'createConcept' ? 'tag tag-accent' : 'tag tag-indigo'
                        }
                      >
                        {item.kind === 'createConcept' ? t('cart.create') : t('cart.add')}
                      </span>
                    </td>
                    <td>
                      <strong>{item.surface}</strong>
                      <div className="mono muted small">
                        [{item.start}, {item.end})
                      </div>
                    </td>
                    <td>
                      <select
                        aria-label={`Language for staged ${item.surface}`}
                        className="select"
                        style={{ width: 'auto', padding: '0.25rem 0.45rem', fontSize: '0.78rem' }}
                        value={formatLanguageUse(item.language)}
                        onChange={(e) => {
                          const val = e.target.value;
                          const nextLang: LanguageUse =
                            val === 'shared'
                              ? { kind: 'shared' }
                              : val === 'tr'
                                ? { kind: 'language', tag: 'tr' }
                                : { kind: 'language', tag: 'en' };
                          onUpdateCartItem(item.itemId, { language: nextLang });
                        }}
                      >
                        <option value="en">en</option>
                        <option value="tr">tr</option>
                        <option value="shared">shared</option>
                      </select>
                    </td>
                    <td>
                      <select
                        aria-label={`Role for staged ${item.surface}`}
                        className="select"
                        style={{ width: 'auto', padding: '0.25rem 0.45rem', fontSize: '0.78rem' }}
                        value={item.role}
                        onChange={(e) =>
                          onUpdateCartItem(item.itemId, {
                            role: e.target.value as ExpressionRole,
                          })
                        }
                      >
                        <option value="preferred">preferred</option>
                        <option value="alternative">alternative</option>
                        <option value="abbreviation">abbreviation</option>
                        <option value="acronym">acronym</option>
                        <option value="hidden-search-equivalent">
                          hidden-search-equivalent
                        </option>
                      </select>
                    </td>
                    <td className="mono small">
                      {item.kind === 'createConcept'
                        ? 'New concept'
                        : item.targetConceptId.slice(0, 8)}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        data-testid="remove-cart-item-btn"
                        onClick={() => onRemoveCartItem(item.itemId)}
                      >
                        {t('cart.remove')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
          </DataTable>

          {(!retainedRunLink || retainedRunLink.forRunId !== run.id) && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                data-testid="cart-include-retain-checkbox"
                checked={includeRetainInCart}
                onChange={(e) => onIncludeRetainInCartChange(e.target.checked)}
                disabled={runIsStale}
              />
              <span>
                {t('cart.retain')}
              </span>
            </label>
          )}

          <div className="row-inline">
            <button
              type="button"
              className="btn btn-primary"
              data-testid="propose-staged-cart-btn"
              disabled={
                runIsStale ||
                applying ||
                curationCart.items.length === 0 ||
                (includeRetainInCart &&
                  (!retentionConsent || retentionTitle.trim().length === 0))
              }
              onClick={onProposeStagedCart}
            >
              {t('cart.propose')} ({curationCart.items.length + (includeRetainInCart ? 1 : 0)} {t('cart.ops')})
            </button>
            <button
              type="button"
              className="btn"
              data-testid="clear-staged-cart-btn"
              disabled={applying}
              onClick={onClearCurationCart}
            >
              {t('cart.clear')}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
