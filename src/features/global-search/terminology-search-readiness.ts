import { buildRetrievalCandidatesFromLibrarySnapshot, type ScopedSemanticEmbeddingIndex } from '@/application/hybrid-retrieval';
import { areEmbeddingSpacesCompatible, createLocalEmbeddingSpaceIdentity, formatEmbeddingScopeKey, LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION, type EmbeddingIndexScopeKey } from '@/domain/semantic-embeddings';
import type { LibrarySnapshot } from '@/domain/schema';
import type { LocalModelInstallState, LocalModelRuntimeState, LocalModelInstallStatus, LocalModelRuntimeStatus, LocalModelInstallSourceKind, LocalInferenceBackend } from '@/features/local-model/local-model-types';
import type { SemanticIndexState, SemanticIndexStatus } from '@/features/semantic-index/semantic-index-types';

export type TerminologyReadinessReason = 'install-required'|'install-checking'|'install-unverified'|
  'load-required'|'runtime-loading'|'runtime-error'|'runtime-stale'|'library-unavailable'|
  'inventory-unknown'|'index-unavailable'|'index-busy'|'index-error'|'index-cancelled'|
  'index-stale'|'empty'|'index-required'|'index-incompatible'|'partial'|'ready';

export interface TerminologyReadinessEvidence {
  readonly installStatus: LocalModelInstallStatus;
  readonly manifestAdmitted: boolean;
  readonly installSource: LocalModelInstallSourceKind;
  readonly sourceGeneration: number;
  readonly runtimeStatus: LocalModelRuntimeStatus;
  readonly runtimeBackend: LocalInferenceBackend;
  readonly loadedSource: LocalModelInstallSourceKind;
  readonly loadedSourceGeneration: number|null;
  readonly libraryStatus: 'loading'|'unavailable'|'ready';
  readonly generation: string|null;
  readonly revision: number|null;
  readonly indexStatus: SemanticIndexStatus|null;
  readonly reconciled: boolean;
  readonly indexGeneration: string|null;
  readonly indexRevision: number|null;
  readonly eligible: number|null;
  readonly countedIndexed: number|null;
  readonly validIndexed: number;
  readonly scopeCompatible: boolean;
  readonly staleRecords: number;
}

export interface TerminologySearchReadiness {
  readonly available: boolean;
  readonly reason: TerminologyReadinessReason;
  readonly eligible: number|null;
  readonly indexed: number|null;
  readonly nextAction: 'local-model-settings'|'semantic-index'|null;
}

/** Does not infer readiness from aggregate counters or merely the existence of a scope. */
export function deriveTerminologySearchReadiness(e: TerminologyReadinessEvidence): TerminologySearchReadiness {
  const fresh = e.libraryStatus==='ready' && e.reconciled && e.generation!==null && e.revision!==null &&
    e.generation===e.indexGeneration && e.revision===e.indexRevision;
  const known = fresh && e.eligible!==null && e.countedIndexed!==null &&
    e.indexStatus!==null && !['checking','reconciling','building','error','cancelled'].includes(e.indexStatus);
  const verifiedCounts = known && Number.isSafeInteger(e.eligible) && Number.isSafeInteger(e.countedIndexed) &&
    Number.isSafeInteger(e.validIndexed) && e.countedIndexed===e.validIndexed && e.staleRecords===0 &&
    e.validIndexed>=0 && e.validIndexed<=e.eligible!;
  const make = (reason:TerminologyReadinessReason,nextAction:TerminologySearchReadiness['nextAction']=null):TerminologySearchReadiness => ({
    available:reason==='ready'||reason==='partial',reason,eligible:known?e.eligible:null,
    indexed:verifiedCounts?e.validIndexed:null,nextAction,
  });
  if (!e.manifestAdmitted) return make('install-unverified','local-model-settings');
  if (['checking','downloading','validating'].includes(e.installStatus)) return make('install-checking');
  if (e.installStatus==='not-installed') return make('install-required','local-model-settings');
  if (e.installStatus!=='files-installed'||e.installSource==='none') return make('install-unverified','local-model-settings');
  if (e.runtimeStatus==='loading'||e.runtimeStatus==='validating') return make('runtime-loading');
  if (e.runtimeStatus==='error'||e.runtimeStatus==='cancelled') return make('runtime-error','local-model-settings');
  if (e.runtimeStatus!=='ready') return make('load-required','local-model-settings');
  if (e.runtimeBackend==='none'||e.loadedSourceGeneration!==e.sourceGeneration||e.loadedSource!==e.installSource) return make('runtime-stale','local-model-settings');
  if (e.libraryStatus==='unavailable') return make('library-unavailable');
  if (e.indexStatus===null) return make('index-unavailable');
  if (e.indexStatus==='error') return make('index-error','semantic-index');
  if (e.indexStatus==='cancelled') return make('index-cancelled','semantic-index');
  if (['checking','reconciling','building'].includes(e.indexStatus)) return make('index-busy');
  if (e.libraryStatus==='loading'||!e.reconciled||e.eligible===null||e.countedIndexed===null) return make('inventory-unknown','semantic-index');
  if (!fresh) return make('index-stale','semantic-index');
  if (![e.eligible,e.countedIndexed,e.validIndexed].every(n=>Number.isSafeInteger(n)&&n>=0)||e.staleRecords>0||e.validIndexed>e.eligible||e.countedIndexed>e.eligible) return make('index-stale','semantic-index');
  if (e.eligible===0&&e.countedIndexed===0&&e.validIndexed===0) return make('empty');
  if (e.countedIndexed===0&&e.validIndexed===0) return make('index-required','semantic-index');
  if (!e.scopeCompatible) return make('index-incompatible','semantic-index');
  if (!verifiedCounts||e.validIndexed===0) return make('index-stale','semantic-index');
  return make(e.validIndexed===e.eligible?'ready':'partial');
}

/**
 * Session consent is scoped to the verified Lexicon subset and its canonical/runtime
 * identity. A quick reconciliation may remove a corrupt vector without React ever
 * rendering an intermediate unavailable state. Binding only to the model scope
 * would silently carry the old opt-in across that change.
 *
 * RAM-only identity; never stored, logged, or transmitted. Order-independent and
 * collision-free for these JSON tuples. Phrasebank/Discover/STS are excluded.
 */
export function createTerminologyOptInIdentity(
  evidence: TerminologyReadinessEvidence,
  scope: EmbeddingIndexScopeKey|null,
  members: readonly {readonly recordKey:string; readonly contentDigest:string}[],
): string|null {
  if (!scope || !deriveTerminologySearchReadiness(evidence).available ||
      members.length!==evidence.validIndexed ||
      new Set(members.map(member=>member.recordKey)).size!==members.length) return null;
  const identities=members.map(member=>JSON.stringify([member.recordKey,member.contentDigest])).sort();
  return JSON.stringify([formatEmbeddingScopeKey(scope),evidence.sourceGeneration,
    evidence.generation,evidence.revision,identities]);
}

/** Coordinator reconciles content digests and rebinds library revision. Independently
 * verify membership, scope, serialization and freshness of actual in-memory Lexicon records.
 * Reusable documents may originate in an older file source generation when their space
 * and canonical content are identical; only the current runtime/query must match source.
 */
export function collectTerminologyReadinessEvidence(params:{
  readonly install:Pick<LocalModelInstallState,'status'|'manifestAdmitted'|'installSourceKind'|'sourceGeneration'>;
  readonly runtime:Pick<LocalModelRuntimeState,'status'|'backend'|'loadedSourceKind'|'loadedSourceGeneration'>;
  readonly snapshot:LibrarySnapshot|null;
  readonly libraryLoading:boolean;
  readonly libraryError:string|null;
  readonly indexState:Pick<SemanticIndexState,'status'|'activeSpace'|'activeDocumentScope'|'lastReconciledIso'|'lastLibraryGeneration'|'lastLibraryRevision'|'collections'>|null;
  readonly index:ScopedSemanticEmbeddingIndex|null;
}):{evidence:TerminologyReadinessEvidence;scope:EmbeddingIndexScopeKey|null;optInIdentity:string|null} {
  const {install,runtime,snapshot,indexState:s,index}=params;
  const libraryStatus=params.libraryLoading?'loading':params.libraryError||!snapshot?'unavailable':'ready';
  const scope=s?.activeDocumentScope??null;
  const expectedSpace=runtime.backend==='none'?null:createLocalEmbeddingSpaceIdentity({backend:runtime.backend});
  const scopeCompatible=Boolean(scope && expectedSpace && s?.activeSpace && scope.taskProfile==='retrieval-document' &&
    scope.taskType==='RETRIEVAL_DOCUMENT' && areEmbeddingSpacesCompatible(scope.space,expectedSpace) &&
    areEmbeddingSpacesCompatible(scope.space,s.activeSpace));
  const known=Boolean(s?.lastReconciledIso && s.lastLibraryGeneration!==null && s.lastLibraryRevision!==null);
  const eligible=known&&s?s.collections.lexiconConcepts.eligible+s.collections.lexiconExpressions.eligible:null;
  const countedIndexed=known&&s?s.collections.lexiconConcepts.indexed+s.collections.lexiconExpressions.indexed:null;
  let validIndexed=0,staleRecords=0;
  const members: {recordKey:string;contentDigest:string}[]=[];
  // Membership and counts must agree even when the model is not loaded or no scope exists.
  const keys = snapshot&&known ? new Set([
    ...buildRetrievalCandidatesFromLibrarySnapshot(snapshot,{mode:'concept'}),
    ...buildRetrievalCandidatesFromLibrarySnapshot(snapshot,{mode:'expression'}),
  ].map(c=>c.recordKey)) : null;
  if(keys && eligible!==keys.size) staleRecords++;
  if(snapshot&&scope&&index&&scopeCompatible&&known&&keys){
    let concepts=0,expressions=0;
    for(const rec of index.getRecordsByScope(scope)){
      if(rec.kind!=='lexicon-concept'&&rec.kind!=='lexicon-expression') continue;
      if(!keys.has(rec.recordKey)||rec.freshness.libraryGeneration!==snapshot.libraryGeneration||
        rec.freshness.libraryRevision!==snapshot.libraryRevision||
        rec.inputSerializationVersion!==LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION){
        staleRecords++;continue;
      }
      validIndexed++;
      members.push({recordKey:rec.recordKey,contentDigest:rec.contentDigest});
      if(rec.kind==='lexicon-concept') concepts++; else expressions++;
    }
    if(s&&(concepts!==s.collections.lexiconConcepts.indexed||expressions!==s.collections.lexiconExpressions.indexed)) staleRecords++;
  }
  const evidence:TerminologyReadinessEvidence={
    installStatus:install.status,manifestAdmitted:install.manifestAdmitted,installSource:install.installSourceKind,sourceGeneration:install.sourceGeneration,
    runtimeStatus:runtime.status,runtimeBackend:runtime.backend,loadedSource:runtime.loadedSourceKind,loadedSourceGeneration:runtime.loadedSourceGeneration,
    libraryStatus,generation:snapshot?.libraryGeneration??null,revision:snapshot?.libraryRevision??null,
    indexStatus:s?.status??null,reconciled:known,indexGeneration:s?.lastLibraryGeneration??null,indexRevision:s?.lastLibraryRevision??null,
    eligible,countedIndexed,validIndexed,scopeCompatible,staleRecords,
  };
  const verifiedScope=scopeCompatible?scope:null;
  return {scope:verifiedScope,evidence,optInIdentity:createTerminologyOptInIdentity(evidence,verifiedScope,members)};
}
