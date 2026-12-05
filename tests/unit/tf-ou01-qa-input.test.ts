import { describe,expect,it } from 'vitest';
import { approvedQaExample,readQaTestDocument,createQaInputLease } from '@/features/writing-qa/read-qa-document';
import { WRITING_QA_LIMITS } from '@/domain/writing-qa';

const file=(name:string,bytes:Uint8Array,size=bytes.length)=>({name,size,arrayBuffer:async()=>Uint8Array.from(bytes).buffer});
const encode=(text:string)=>new TextEncoder().encode(text);
describe('B04 local test document boundary',()=>{
  it('admits only exact project fixture for the selected side and format',async()=>{
    for(const side of ['single','source','target'] as const){
      const example=approvedQaExample(side);
      const result=await readQaTestDocument(file(example.filename,encode(example.text)),side);
      expect(result.text).toBe(example.text); expect(result.format).toBe(example.format);
      await expect(readQaTestDocument(file(example.filename,encode(example.text+'\nnot admitted')),side)).rejects.toThrow();
    }
    const source=approvedQaExample('source');
    await expect(readQaTestDocument(file(source.filename,encode(source.text)),'target')).rejects.toThrow();
  });
  it('rejects unsupported, malformed, empty and oversized inputs before replacing a draft',async()=>{
    for(const name of ['example.pdf','example.docx','example.csv','example.exe','example']) await expect(readQaTestDocument(file(name,encode('test')),'single')).rejects.toThrow();
    await expect(readQaTestDocument(file('test.txt',new Uint8Array([0xff])),'source')).rejects.toThrow();
    await expect(readQaTestDocument(file('test.txt',new Uint8Array()),'source')).rejects.toThrow();
    await expect(readQaTestDocument(file('test.txt',encode('test'),WRITING_QA_LIMITS.maxInputUtf8Bytes+1),'source')).rejects.toThrow();
    await expect(readQaTestDocument(file('test.txt',new Uint8Array(WRITING_QA_LIMITS.maxInputUtf8Bytes+1),1),'source')).rejects.toThrow();
    await expect(readQaTestDocument(file('test.txt',encode('x'.repeat(WRITING_QA_LIMITS.maxInputUtf16Chars+1))),'source')).rejects.toThrow();
  });
  it('rejects a late decoded file after cancellation without returning its text',async()=>{
    const example=approvedQaExample('single'); const bytes=encode(example.text);const lease=createQaInputLease();const token=lease.begin();
    let finish!:(buffer:ArrayBuffer)=>void;const pending=new Promise<ArrayBuffer>(resolve=>{finish=resolve;});
    const result=readQaTestDocument({name:example.filename,size:bytes.length,arrayBuffer:()=>pending},'single',token.signal);
    lease.invalidate();finish(Uint8Array.from(bytes).buffer);
    await expect(result).rejects.toThrow();expect(lease.isCurrent(token)).toBe(false);
  });
  it('invalidates earlier leases immediately on replacement, cancellation or mode change',()=>{
    const lease=createQaInputLease();const first=lease.begin();const second=lease.begin();
    expect(lease.isCurrent(first)).toBe(false);expect(first.signal.aborted).toBe(true);
    expect(lease.isCurrent(second)).toBe(true);lease.invalidate();
    expect(second.signal.aborted).toBe(true);expect(lease.isCurrent(second)).toBe(false);
  });
});
