import {describe,expect,it} from 'vitest';
import {deriveTerminologySearchReadiness, type TerminologyReadinessEvidence} from '@/features/global-search/terminology-search-readiness';

const ready: TerminologyReadinessEvidence = {
  installStatus:'files-installed', manifestAdmitted:true, installSource:'browser-cache', sourceGeneration:3,
  runtimeStatus:'ready', runtimeBackend:'wasm', loadedSource:'browser-cache', loadedSourceGeneration:3,
  libraryStatus:'ready', generation:'g1', revision:4,
  indexStatus:'ready', reconciled:true, indexGeneration:'g1', indexRevision:4,
  eligible:4, countedIndexed:4, validIndexed:4, scopeCompatible:true, staleRecords:0,
};
describe('Lexicon-specific semantic readiness',()=>{
  it('requires verified model, current runtime, fresh inventory, compatible scope and real valid records',()=>{
    expect(deriveTerminologySearchReadiness(ready)).toMatchObject({available:true,reason:'ready',eligible:4,indexed:4});
    const cases: [Partial<TerminologyReadinessEvidence>,string][] = [
      [{installStatus:'not-installed'},'install-required'],
      [{installStatus:'checking'},'install-checking'],
      [{manifestAdmitted:false},'install-unverified'],
      [{runtimeStatus:'unloaded'},'load-required'],
      [{runtimeStatus:'loading'},'runtime-loading'],
      [{runtimeStatus:'error'},'runtime-error'],
      [{loadedSourceGeneration:2},'runtime-stale'],
      [{runtimeBackend:'none'},'runtime-stale'],
      [{libraryStatus:'loading'},'inventory-unknown'],
      [{libraryStatus:'unavailable'},'library-unavailable'],
      [{indexStatus:'reconciling'},'index-busy'],
      [{indexStatus:'error'},'index-error'],
      [{indexStatus:'cancelled'},'index-cancelled'],
      [{reconciled:false},'inventory-unknown'],
      [{indexGeneration:'old'},'index-stale'],
      [{indexRevision:3},'index-stale'],
      [{eligible:0,countedIndexed:0,validIndexed:0,scopeCompatible:false},'empty'],
      [{countedIndexed:0,validIndexed:0,scopeCompatible:false},'index-required'],
      [{scopeCompatible:false},'index-incompatible'],
      [{countedIndexed:4,validIndexed:0},'index-stale'],
      [{staleRecords:1},'index-stale'],
    ];
    for(const [patch,reason] of cases) expect(deriveTerminologySearchReadiness({...ready,...patch}),JSON.stringify(patch)).toMatchObject({available:false,reason});
  });
  it('permits a verified partial subset, not aggregate or mismatched coverage',()=>{
    expect(deriveTerminologySearchReadiness({...ready,countedIndexed:2,validIndexed:2})).toMatchObject({available:true,reason:'partial',eligible:4,indexed:2});
    expect(deriveTerminologySearchReadiness({...ready,countedIndexed:2,validIndexed:1})).toMatchObject({available:false,reason:'index-stale'});
  });
});
