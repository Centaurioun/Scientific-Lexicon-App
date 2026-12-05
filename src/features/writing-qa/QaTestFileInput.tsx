'use client';
import {useEffect,useRef,useState} from 'react';
import {useUiLocale} from '@/features/ui-locale/UiLocaleProvider';
import {approvedQaExample,createQaInputLease,readQaTestDocument,type QaInputSide} from './read-qa-document';
import type {QaDocumentFormat} from '@/domain/writing-qa';

export function QaTestFileInput({side,active=true,captureGuard,onAccept}:{side:QaInputSide;active?:boolean;captureGuard:()=>()=>boolean;onAccept:(text:string,format:QaDocumentFormat)=>void}){
  const {t}=useUiLocale();
  const lease=useRef<ReturnType<typeof createQaInputLease>|null>(null);
  if(!lease.current)lease.current=createQaInputLease();
  const [notice,setNotice]=useState<'rejected'|'loaded'|null>(null);
  const [reading,setReading]=useState(false);
  useEffect(()=>()=>lease.current?.invalidate(),[]);
  useEffect(()=>{if(!active){lease.current?.invalidate();setReading(false);setNotice(null);}},[active]);
  const example=approvedQaExample(side);
  const read=async(file:File)=>{
    const owner=lease.current!;
    const token=owner.begin();
    const current=captureGuard();
    setReading(true);setNotice(null);
    try{
      const result=await readQaTestDocument(file,side,token.signal);
      if(!owner.isCurrent(token)||!current())return;
      onAccept(result.text,result.format);
      setNotice('loaded');
    }catch{
      if(owner.isCurrent(token)&&current())setNotice('rejected');
    }finally{if(owner.isCurrent(token))setReading(false);}
  };
  const download=()=>{
    const url=URL.createObjectURL(new Blob([example.text],{type:'text/plain;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download=example.filename;document.body.appendChild(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return <div className="stack-xs">
    <div className="row-inline">
      <label className="field"><span>{t('qa.fileSelect')}</span><input type="file" className="input" data-testid={`qa-file-${side}`} accept={side==='single'?'.md,.markdown':'.txt'} disabled={!active} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void read(file);}}/></label>
      <button type="button" className="btn btn-sm" onClick={download} disabled={!active}>{t('qa.downloadExample')}</button>
      {reading&&<button type="button" className="btn btn-sm" onClick={()=>{lease.current?.invalidate();setReading(false);setNotice(null);}}>{t('qa.cancelRead')}</button>}
    </div>
    <p className="small muted">{t('qa.fileBoundary')}</p>
    {notice&&<p className={notice==='rejected'?'banner banner-warning small':'small muted'} role="status" data-testid={`qa-file-${side}-notice`}>{t(notice==='rejected'?'qa.fileRejected':'qa.fileLoaded')}</p>}
  </div>;
}
