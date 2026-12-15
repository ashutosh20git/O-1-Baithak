'use client';

import { useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import i18n from '@baithak/config/i18n';
import { AccountButton, SignedIn } from './Session';
import AnimatedPortrait from './AnimatedPortrait';

export default function Landing() {
  const signedIn = useContext(SignedIn);
  const [locale, setLocale] = useState(i18n.defaultLocale);
  useEffect(() => {
    try {
      const saved = localStorage.getItem('baithak-language');
      if (i18n.languages.some(item => item.code === saved)) setLocale(saved);
    } catch { /* Storage is optional. */ }
  }, []);

  const language = i18n.languages.find(item => item.code === locale);
  const copy = locale === 'hi' ? i18n.hindiCopy : i18n.englishCopy;
  function changeLanguage(event) {
    const value = event.target.value;
    setLocale(value);
    try { localStorage.setItem('baithak-language', value); } catch { /* Session only. */ }
  }

  return <main className="mandap" lang={locale}>
    <AnimatedPortrait alt={copy.imageAlt}/>
    {process.env.NEXT_PUBLIC_COGNITO_ISSUER && (signedIn ? <div className="locale-picker login-link"><AccountButton /></div> : <Link className="locale-picker login-link" href="/plan">
      {locale === 'hi' ? 'साइन इन' : 'Sign in'}
    </Link>)}
    <label className="locale-picker">
      <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M3 12h18"/>
      </svg>
      <span dir="auto">{language.name}</span>
      <svg viewBox="0 0 14 8" width="10" height="8" aria-hidden="true"><path d="m1 1 6 6 6-6"/></svg>
      <select aria-label={copy.languageLabel} value={locale} onChange={changeLanguage}>
        {i18n.languages.map(item => <option key={item.code} value={item.code} lang={item.code}>{item.name}</option>)}
      </select>
    </label>
    <h1 className="monogram" lang="hi">बैठक<span lang="en">BAITHAK</span></h1>
    <Link className="enter-plan" href="/plan" dir={language.direction || 'ltr'}>
      {language.action}
      <svg viewBox="0 0 26 16" width="24" height="16" aria-hidden="true"><path d="M1 8h23m-7-7 7 7-7 7"/></svg>
    </Link>
  </main>;
}
