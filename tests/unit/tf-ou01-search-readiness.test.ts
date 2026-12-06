import {describe,expect,it} from 'vitest';
import {createTerminologyOptInIdentity,deriveTerminologySearchReadiness,type TerminologyReadinessEvidence,type TerminologyReadinessReason} from '@/features/global-search/terminology-search-readiness';
import {createLocalEmbeddingScopeKey,createLocalEmbeddingSpaceIdentity} from '@/domain/semantic-embeddings';
import {readinessMessage} from '@/features/global-search/terminology-search-copy';
const ready:TerminologyReadinessEvidence={
 installStatus:'files-installed',manifestAdmitted:true,installSource:'browser-cache',sourceGeneration:2,
 runtimeStatus:'ready',runtimeBackend:'webgpu',loadedSource:'browser-cache',loadedSourceGeneration:2,
 libraryStatus:'ready',generation:'synthetic-generation',revision:1,indexStatus:'ready',reconciled:true,
 indexGeneration:'synthetic-generation',indexRevision:1,eligible:2,countedIndexed:2,validIndexed:2,scopeCompatible:true,staleRecords:0
};
const cases:readonly [Partial<TerminologyReadinessEvidence>,TerminologyReadinessReason][]=[
 [{installStatus:'not-installed'},'install-required'],[{manifestAdmitted:false},'install-unverified'],
 [{installStatus:'checking'},'install-checking'],[{runtimeStatus:'unloaded'},'load-required'],
 [{runtimeStatus:'loading'},'runtime-loading'],[{runtimeStatus:'error'},'runtime-error'],
 [{loadedSourceGeneration:1},'runtime-stale'],[{runtimeBackend:'none'},'runtime-stale'],
 [{libraryStatus:'unavailable'},'library-unavailable'],[{indexStatus:null},'index-unavailable'],
 [{reconciled:false},'inventory-unknown'],[{indexStatus:'building'},'index-busy'],
 [{indexStatus:'error'},'index-error'],[{indexStatus:'cancelled'},'index-cancelled'],
 [{indexRevision:0},'index-stale'],[{indexGeneration:'previous-generation'},'index-stale'],
 [{eligible:0,countedIndexed:0,validIndexed:0},'empty'],
 [{countedIndexed:0,validIndexed:0},'index-required'],
 [{scopeCompatible:false},'index-incompatible'],[{staleRecords:1},'index-stale'],
 [{countedIndexed:1,validIndexed:0},'index-stale'],
 [{indexStatus:'partial',countedIndexed:1,validIndexed:1},'partial'],[{},'ready']
];
describe('B06 shared readiness presentation',()=>{
 for(const [patch,reason] of cases)it(reason+' '+JSON.stringify(patch),()=>{
  const actual=deriveTerminologySearchReadiness({...ready,...patch});
  expect(actual.reason).toBe(reason);expect(actual.available).toBe(reason==='ready'||reason==='partial');
  expect(readinessMessage('en',reason).trim()).not.toBe('');expect(readinessMessage('tr',reason).trim()).not.toBe('');
 });
 it('never treats unknown inventory as zero or installed-but-unloaded as requiring installation',()=>{
  const unknown=deriveTerminologySearchReadiness({...ready,reconciled:false,eligible:null,countedIndexed:null,validIndexed:0});
  expect(unknown.eligible).toBeNull();expect(unknown.indexed).toBeNull();
  const unloaded=deriveTerminologySearchReadiness({...ready,runtimeStatus:'unloaded'});
  expect(readinessMessage('en',unloaded.reason)).toContain('model is installed');
  expect(readinessMessage('en',unloaded.reason)).not.toContain('Install the local model');
 });
});

describe('Verified Lexicon session opt-in identity', () => {
  const scope = createLocalEmbeddingScopeKey({ space: createLocalEmbeddingSpaceIdentity({ backend: 'webgpu' }), taskProfile: 'retrieval-document' });
  const concept = { recordKey: 'concept-a', contentDigest: 'a'.repeat(64) };
  const expression = { recordKey: 'expression-a', contentDigest: 'b'.repeat(64) };
  const members = [concept, expression];
  const partial: TerminologyReadinessEvidence = { ...ready, indexStatus: 'partial', countedIndexed: 1, validIndexed: 1 };
  it('is stable across enumeration order but changes after a valid member is removed', () => {
    const full = createTerminologyOptInIdentity(ready, scope, members);
    expect(full).not.toBeNull();
    expect(createTerminologyOptInIdentity(ready, scope, [expression, concept])).toBe(full);
    const reduced = createTerminologyOptInIdentity(partial, scope, [expression]);
    expect(reduced).not.toBeNull();
    expect(reduced).not.toBe(full);
  });
  it('changes on same-count membership replacement or content digest change', () => {
    const before = createTerminologyOptInIdentity(ready, scope, members);
    expect(createTerminologyOptInIdentity(ready, scope, [concept, { ...expression, recordKey: 'expression-b' }])).not.toBe(before);
    expect(createTerminologyOptInIdentity(ready, scope, [concept, { ...expression, contentDigest: 'c'.repeat(64) }])).not.toBe(before);
  });
  it('binds canonical generation, revision and runtime source without requiring a fresh query', () => {
    const before = createTerminologyOptInIdentity(ready, scope, members);
    expect(createTerminologyOptInIdentity({ ...ready, generation: 'another-generation', indexGeneration: 'another-generation' }, scope, members)).not.toBe(before);
    expect(createTerminologyOptInIdentity({ ...ready, revision: 2, indexRevision: 2 }, scope, members)).not.toBe(before);
    expect(createTerminologyOptInIdentity({ ...ready, sourceGeneration: 3, loadedSourceGeneration: 3 }, scope, members)).not.toBe(before);
  });
  it('fails closed for missing scope, inconsistent membership, duplicates and unavailable evidence', () => {
    expect(createTerminologyOptInIdentity(ready, null, members)).toBeNull();
    expect(createTerminologyOptInIdentity(ready, scope, [concept])).toBeNull();
    expect(createTerminologyOptInIdentity(ready, scope, [concept, concept])).toBeNull();
    expect(createTerminologyOptInIdentity({ ...ready, indexStatus: 'reconciling' }, scope, members)).toBeNull();
    expect(createTerminologyOptInIdentity({ ...ready, staleRecords: 1 }, scope, members)).toBeNull();
  });
});
