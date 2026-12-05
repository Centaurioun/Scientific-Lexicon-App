import { readTxt, type ReadableTxtFile } from '@/features/extraction/read-text';
import { DEFAULT_PROCESSING_LIMITS } from '@/domain/processing-limits';
import { WRITING_QA_LIMITS, type QaDocumentFormat } from '@/domain/writing-qa';
import { SYNTHETIC_SINGLE_MARKDOWN_FIXTURE, SYNTHETIC_BILINGUAL_PAIR_FIXTURE } from '@/domain/synthetic-writing-qa-fixtures';

export type QaInputSide='single'|'source'|'target';
export function approvedQaExample(side:QaInputSide):{filename:string;format:QaDocumentFormat;text:string}{
  if(side==='single') return {filename:'termforge-example-manuscript.md',format:'markdown',text:SYNTHETIC_SINGLE_MARKDOWN_FIXTURE.text};
  return {filename:`termforge-example-${side}.txt`,format:'txt',text:SYNTHETIC_BILINGUAL_PAIR_FIXTURE.segments.map(seg=>side==='source'?seg.sourceText:seg.targetText).join('\n\n')};
}
/** This is admission of exact project-authored test content, NOT a detector for private or synthetic data.
 * No arbitrary user file intake is authorized while G4 is closed. Compare original decoded content,
 * never a normalized or truncated version; filename is not evidence of eligibility.
 */
export async function readQaTestDocument(file:ReadableTxtFile,side:QaInputSide,signal?:AbortSignal):Promise<{text:string;format:QaDocumentFormat}>{
  const example=approvedQaExample(side);
  const name=file.name??'';
  const format=/\.txt$/i.test(name)?'txt':/\.(md|markdown)$/i.test(name)?'markdown':null;
  if(!format||format!==example.format)throw new Error('Unsupported test document format.');
  if(signal?.aborted)throw new Error('Read cancelled.');
  const text=await readTxt(file,{...DEFAULT_PROCESSING_LIMITS,maxTxtInputBytes:WRITING_QA_LIMITS.maxInputUtf8Bytes,maxTextUtf16CodeUnits:WRITING_QA_LIMITS.maxInputUtf16Chars});
  if(signal?.aborted)throw new Error('Read cancelled.');
  if(text!==example.text)throw new Error('Only the exact approved project test example is admitted.');
  return {text,format};
}
export function createQaInputLease(){
  let current:AbortController|null=null;
  const invalidate=()=>{current?.abort();current=null;};
  return {begin:()=>{invalidate();current=new AbortController();return current;},invalidate,isCurrent:(candidate:AbortController)=>current===candidate&&!candidate.signal.aborted};
}
