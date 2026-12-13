'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import i18n from '@baithak/config/i18n';
import FireScene from './FireScene';
import AnimatedPortrait from './AnimatedPortrait';

function Flower({ className = '' }) {
  return <svg className={className} viewBox="0 0 80 80" fill="none" aria-hidden="true"><circle cx="40" cy="40" r="6" fill="currentColor"/><g stroke="currentColor" strokeWidth="1.3"><ellipse cx="40" cy="19" rx="6" ry="15"/><ellipse cx="40" cy="61" rx="6" ry="15"/><ellipse cx="19" cy="40" rx="15" ry="6"/><ellipse cx="61" cy="40" rx="15" ry="6"/><ellipse cx="25" cy="25" rx="6" ry="14" transform="rotate(-45 25 25)"/><ellipse cx="55" cy="55" rx="6" ry="14" transform="rotate(-45 55 55)"/><ellipse cx="55" cy="25" rx="6" ry="14" transform="rotate(45 55 25)"/><ellipse cx="25" cy="55" rx="6" ry="14" transform="rotate(45 25 55)"/></g></svg>;
}

function Chandelier() {
  return <svg className="chandelier" viewBox="0 0 160 205" fill="none" aria-hidden="true"><g stroke="#D5AE70" strokeWidth="1.25"><path d="M80 0v26M76 9h8M72 19h16M80 26c-9 16-29 19-34 38-4 16 12 31 34 31s38-15 34-31c-5-19-25-22-34-38Z"/><path d="M46 64h68M50 75h60M56 84h48M80 28v66M61 42c7 14 7 37 0 47M99 42c-7 14-7 37 0 47M42 65c-19 21-30 4-33-11M118 65c19 21 30 4 33-11M9 54c0 12 20 20 35 20M151 54c0 12-20 20-35 20"/><path d="M60 94v18m20-17v30m20-31v18M60 112l-3 6 3 6 3-6-3-6ZM80 125l-4 7 4 8 4-8-4-7ZM100 112l-3 6 3 6 3-6-3-6Z"/><circle cx="80" cy="58" r="8" fill="#A25A3F"/><circle cx="80" cy="58" r="3" fill="#E8C794"/></g></svg>;
}

export default function Landing() {
  const [locale, setLocale] = useState(i18n.defaultLocale);
  const artRef = useRef(null);
  useEffect(() => {
    try {
      const saved = localStorage.getItem('baithak-language');
      if (i18n.languages.some(item => item.code === saved)) setLocale(saved);
    } catch { /* The selector still works when storage is unavailable. */ }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const art = artRef.current;
    const move = event => {
      const x = event.clientX / window.innerWidth * 2 - 1;
      const y = event.clientY / window.innerHeight * 2 - 1;
      art?.style.setProperty('--pointer-x', x.toFixed(3));
      art?.style.setProperty('--pointer-y', y.toFixed(3));
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => window.removeEventListener('pointermove', move);
  }, []);
  function changeLocale(value) {
    setLocale(value);
    try { localStorage.setItem('baithak-language', value); } catch { /* Optional preference. */ }
  }
  const language = i18n.languages.find(item => item.code === locale) || i18n.languages.find(item => item.code === i18n.defaultLocale);
  const t = locale === 'hi' ? i18n.hindiCopy : i18n.englishCopy;
  useEffect(() => { document.documentElement.lang = locale === 'hi' ? 'hi' : 'en'; }, [locale]);
  return <main>
    <header className="header">
      <a className="logo" href="#top" aria-label={t.homeLabel}><Flower className="logo-flower"/><span>बैठक<small>BAITHAK</small></span></a>
      <nav className="nav" aria-label={t.navigationLabel}><a href="#how">{t.navHow}</a><a href="#story">{t.navStory}</a></nav>
      <div className="header-actions"><Link href="/plan" className="header-link">{t.navAction} <span>↗</span></Link><label className="language"><span aria-hidden="true">◎</span><span className="sr-only">{t.languageLabel}</span><select value={locale} onChange={e => changeLocale(e.target.value)} aria-label={t.languageLabel}>{i18n.languages.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}</select><span aria-hidden="true" className="chevron">⌄</span></label></div>
    </header>

    <section className="hero" id="top">
      <div className="hero-inner">
        <div className="hero-copy"><div className="eyebrow"><span className="eyebrow-line"/>{t.eyebrow}</div><h1 lang={locale} dir={language.direction || 'ltr'}>{language.heading}</h1><p className="intro">{t.intro}</p><p className="hero-description">{t.heroDescription}</p><div className="hero-actions"><Link href="/plan" className="button button-primary" lang={locale} dir={language.direction || 'ltr'}>{language.action}<span aria-hidden="true">↗</span></Link><a className="button-text" href="#how">{t.secondary}<span aria-hidden="true">↓</span></a></div>{locale !== 'hi' && locale !== 'en' && <p className="translation-note" lang="en">{t.fallbackNotice}</p>}<div className="hero-signature"><Flower className="signature-flower"/><div><strong>{t.signature}</strong><span>MADE FOR YOUR FOREVER MOMENTS</span></div></div></div>
        <div className="hero-art-wrap" ref={artRef}><div className="art-backdrop"/><div className="hanging-decor"><Chandelier/></div><div className="art-sparkle sparkle-one">✳</div><div className="art-sparkle sparkle-two">✧</div><div className="art-frame"><div className="portrait"><img src="/wedding-portrait.webp" alt={t.imageAlt} fetchPriority="high"/><AnimatedPortrait/><div className="fire-light"/><FireScene/><div className="portrait-shade"/></div></div><div className="art-note"><span className="art-note-icon">✳</span><div><small>{t.imageLabel}</small><strong>{t.artCaption}</strong></div></div><span className="art-side-label">A SEAT FOR EVERY STORY &nbsp; ✳ &nbsp; EST. WITH LOVE</span></div>
      </div>
      <div className="hero-bottom"><span>01 / 03</span><span className="hero-bottom-center">{t.ribbon}</span><a href="#how" aria-label={t.secondary}>SCROLL TO EXPLORE <span>↓</span></a></div>
    </section>

    <section className="how section" id="how"><div className="section-heading"><div><div className="eyebrow"><span className="eyebrow-line"/>{t.sectionEyebrow}</div><h2>{t.sectionTitle}</h2></div><p>{t.sectionDescription}</p></div><div className="feature-grid"><article><span className="feature-number">01 <i>✳</i></span><h3>{t.featureOneTitle}</h3><p>{t.featureOneText}</p></article><article><span className="feature-number">02 <i>☼</i></span><h3>{t.featureTwoTitle}</h3><p>{t.featureTwoText}</p></article><article><span className="feature-number">03 <i>♡</i></span><h3>{t.featureThreeTitle}</h3><p>{t.featureThreeText}</p></article></div></section>
    <section className="story section" id="story"><Flower className="story-flower"/><div className="eyebrow light">{t.storyEyebrow}</div><h2>{t.storyTitle}</h2><p>{t.storyText}</p><a href="#top" className="story-link">बैठक <span>↑</span></a></section>
    <footer><a className="footer-logo" href="#top">बैठक <small>BAITHAK</small></a><p>{t.footerNote}</p><span>{t.footerCopyright}</span></footer>
  </main>;
}
