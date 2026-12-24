'use client';
import { useEffect,useState } from 'react';
import {normalizeUiLocale,UI_LOCALE_STORAGE_KEY,translate,type UiLocale} from '@/features/ui-locale/locale-catalog';
interface ErrorBoundaryProps {error:Error & {digest?:string};reset:()=>void;}
export default function AppErrorBoundary({reset}:ErrorBoundaryProps){
  // The boundary may render outside the locale provider. Read only the allowlisted UI preference.
  const [locale,setLocale]=useState<UiLocale>('en');
  useEffect(()=>{try{setLocale(normalizeUiLocale(window.localStorage.getItem(UI_LOCALE_STORAGE_KEY)));}catch{}},[]);
  useEffect(()=>{
    document.documentElement.lang=locale;
    document.title=`${translate(locale,'error.title')} — TermForge`;
  },[locale]);
  return <main className="shell" role="alert"><section className="setup-card">
    <p className="status-label">{translate(locale,'error.label')}</p>
    <h1>{translate(locale,'error.title')}</h1>
    <p>{translate(locale,'error.body')}</p>
    <button type="button" className="btn btn-primary" onClick={reset}>{translate(locale,'error.retry')}</button>
  </section></main>;
}
