import type { LibrarySnapshot } from '@/domain/schema';

export const B2_03_METADATA_OVERLAY = Object.freeze({
  version: 'b2-03-block01-compound-overlay-v1',
  assignments: Object.freeze([
    { expressionId: 'dev-e-sitokin-tr', classKind: 'tr-possessive-3sg-compound' },
    { expressionId: 'dev-e-bagisiklik-tr', classKind: 'tr-possessive-3sg-compound' },
    { expressionId: 'eval-e-mine-tr', classKind: 'tr-possessive-3sg-compound' },
    { expressionId: 'eval-e-ilik-tr', classKind: 'tr-possessive-3sg-compound' },
    { expressionId: 'eval-e-akis-tr', classKind: 'tr-possessive-3sg-compound' },
    { expressionId: 'eval-e-kultur-tr', classKind: 'tr-possessive-3sg-compound' },
  ]),
});

export function applyB2_03MetadataOverlay(snapshot: LibrarySnapshot): LibrarySnapshot {
  const assignments = new Map(B2_03_METADATA_OVERLAY.assignments.map((item) => [item.expressionId, item.classKind]));
  return {
    ...snapshot,
    expressions: snapshot.expressions.map((expression) => {
      const classKind = assignments.get(expression.id);
      return classKind
        ? {
            ...expression,
            lexicalMetadata: {
              ...expression.lexicalMetadata,
              classKind: classKind as typeof expression.lexicalMetadata.classKind,
              policyRevision: expression.lexicalMetadata.policyRevision + 1,
            },
          }
        : expression;
    }),
  };
}
