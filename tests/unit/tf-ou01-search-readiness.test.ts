import {describe,expect,it} from 'vitest';
import {deriveTerminologySearchReadiness,type TerminologyReadinessEvidence,type TerminologyReadinessReason} from '@/features/global-search/terminology-search-readiness';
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
