'use client';

import { useContext, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import i18n from '@baithak/config/i18n';
import { AccountButton, SignedIn } from './Session';
import AnimatedPortrait from './AnimatedPortrait';
import { homeCopy } from './landing-copy.mjs';

const pictures = {
  plan: { src: '/home/floor-plan.webp', width: 1200, height: 504 },
  guest: { src: '/home/guest.webp', width: 780, height: 1560 },
  day: { src: '/home/event-day.webp', width: 1000, height: 340 },
};

// Plays the feature film while it is on screen, unless the visitor asked for less motion.
function HallVideo({ label, sound }) {
  const video = useRef(null);
  const [muted, setMuted] = useState(true);
  useEffect(() => {
    const el = video.current;
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
    const watch = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) el.play().catch(() => {});
      else el.pause();
    }, { threshold: 0.4 });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  function toggleSound() {
    const el = video.current;
    el.muted = !el.muted;
    setMuted(el.muted);
    if (!el.muted) el.play().catch(() => {});
  }
  return <div className="home-video-frame" data-zoom>
    <video ref={video} className="home-video" src="/home/baithak-film.mp4" poster="/home/baithak-film.webp"
      width="1280" height="720" muted loop playsInline controls preload="none" aria-label={label} />
    <button type="button" className="home-sound" onClick={toggleSound}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path d="M4 9h4l5-4v14l-5-4H4z"/>{muted ? <path d="m17 9 5 6m0-6-5 6"/> : <path d="M17 8.5a5 5 0 0 1 0 7M19.5 6a8.5 8.5 0 0 1 0 12"/>}
      </svg>
      {muted ? sound[0] : sound[1]}
    </button>
  </div>;
}

// Questions open and close by sliding, not jumping.
function Questions({ items }) {
  const [open, setOpen] = useState(() => new Set());
  const flip = i => setOpen(old => { const next = new Set(old); next.has(i) ? next.delete(i) : next.add(i); return next; });
  return <div className="home-questions">
    {items.map(([question, answer], i) => <div key={question} className="home-question" data-open={open.has(i)} data-reveal style={{ '--i': i }}>
      <h3>
        <button type="button" id={'faq-q' + i} aria-expanded={open.has(i)} aria-controls={'faq-a' + i} onClick={() => flip(i)}>
          <span>{question}</span><span className="home-question-icon" aria-hidden="true" />
        </button>
      </h3>
      <div className="home-answer" id={'faq-a' + i} role="region" aria-labelledby={'faq-q' + i}>
        <div><p>{answer}</p></div>
      </div>
    </div>)}
  </div>;
}

// Scroll effects: sections rise into view, the opening picture drifts back, the film grows to full size.
function useScrollEffects() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    const update = () => {
      frame = 0;
      const h = innerHeight;
      setScrolled(scrollY > h * .8);
      if (still) return;
      root.style.setProperty('--hero', Math.min(1, scrollY / h).toFixed(3));
      for (const el of document.querySelectorAll('[data-zoom],[data-drift]')) {
        const r = el.getBoundingClientRect();
        if (r.bottom < -h || r.top > h * 2) continue;
        const p = 'zoom' in el.dataset ? (h - r.top) / (h * .75) : (h - r.top) / (h + r.height);
        el.style.setProperty('--p', Math.max(0, Math.min(1, p)).toFixed(3));
      }
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll);
    let watch;
    if (!still && 'IntersectionObserver' in window) {
      root.classList.add('home-motion');
      watch = new IntersectionObserver(entries => entries.forEach(e => {
        if (e.isIntersecting) { e.target.classList.add('is-in'); watch.unobserve(e.target); }
      }), { rootMargin: '0px 0px -12% 0px' });
      document.querySelectorAll('[data-reveal]').forEach(el => watch.observe(el));
    }
    return () => {
      removeEventListener('scroll', onScroll); removeEventListener('resize', onScroll);
      cancelAnimationFrame(frame); watch?.disconnect(); root.classList.remove('home-motion');
    };
  }, []);
  return scrolled;
}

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
  const { words, lang } = homeCopy(locale);
  const dir = language.direction || 'ltr';
  function changeLanguage(event) {
    const value = event.target.value;
    setLocale(value);
    try { localStorage.setItem('baithak-language', value); } catch { /* Session only. */ }
  }
  const [hall, ...rows] = words.features;
  const scrolled = useScrollEffects();

  return <main lang={locale}>
    <div className="home-bar" data-show={scrolled} aria-hidden={!scrolled} inert={!scrolled ? true : undefined}>
      <a href="#top" className="home-bar-mark" lang="hi">बैठक</a>
      <Link className="home-bar-action" href="/plan" lang={locale} dir={dir}>{language.action}</Link>
    </div>
    <section className="mandap" id="top">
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
      <Link className="enter-plan" href="/plan" dir={dir}>
        {language.action}
        <svg viewBox="0 0 26 16" width="24" height="16" aria-hidden="true"><path d="M1 8h23m-7-7 7 7-7 7"/></svg>
      </Link>
      <a className="scroll-hint" href="#how" lang={lang} aria-label={words.more}>
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="m5 9 7 7 7-7"/></svg>
      </a>
    </section>

    <div className="home" lang={lang} dir={lang === 'en' ? 'ltr' : dir}>
      <section className="home-intro" id="how" aria-labelledby="intro-title">
        <div className="home-wrap">
          <h2 id="intro-title" data-reveal>{words.introTitle}</h2>
          <p className="home-lead" data-reveal style={{ '--i': 1 }}>{words.introText}</p>
          <h3 className="sr-only">{words.stepsTitle}</h3>
          <ol className="home-steps">
            {words.steps.map(([title, text], i) => <li key={title} data-reveal style={{ '--i': i }}>
              <span className="home-step-number" aria-hidden="true">{i + 1}</span>
              <h4>{title}</h4>
              <p>{text}</p>
            </li>)}
          </ol>
        </div>
      </section>

      <section className="home-hall" aria-labelledby="hall-title">
        <div className="home-wrap">
          <div className="home-hall-text" data-reveal>
            <h2 id="hall-title">{hall.title}</h2>
            <p>{hall.text}</p>
          </div>
          <HallVideo label={words.videoLabel} sound={words.sound} />
        </div>
      </section>

      <div className="home-features">
        <div className="home-wrap">
          {rows.map(item => <article key={item.id} className={'home-feature home-feature-' + item.id}>
            <div className="home-feature-text" data-reveal>
              <h2>{item.title}</h2>
              <p>{item.text}</p>
            </div>
            <figure className="home-shot" data-reveal data-drift style={{ '--i': 1 }}>
              <img {...pictures[item.id]} alt={item.alt} loading="lazy" decoding="async" />
            </figure>
          </article>)}
        </div>
      </div>

      <section className="home-indian" aria-labelledby="indian-title">
        <div className="home-wrap">
          <h2 id="indian-title" data-reveal>{words.indianTitle}</h2>
          <dl className="home-facts">
            {words.indian.map(([term, text], i) => <div key={term} data-reveal style={{ '--i': i % 3 }}><dt>{term}</dt><dd>{text}</dd></div>)}
          </dl>
        </div>
      </section>

      <section className="home-privacy" aria-labelledby="privacy-title">
        <div className="home-wrap">
          <svg data-reveal className="home-lock" viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">
            <rect x="9" y="21" width="30" height="21" rx="4"/><path d="M15 21v-6a9 9 0 0 1 18 0v6M24 29v5"/>
          </svg>
          <h2 id="privacy-title" data-reveal>{words.privacyTitle}</h2>
          <p data-reveal style={{ '--i': 1 }}>{words.privacyText}</p>
        </div>
      </section>

      <section className="home-faq" aria-labelledby="faq-title">
        <div className="home-wrap">
          <h2 id="faq-title" data-reveal>{words.faqTitle}</h2>
          <Questions items={words.faq} />
        </div>
      </section>

      <section className="home-end" aria-labelledby="end-title">
        <div className="home-wrap">
          <h2 id="end-title" data-reveal>{words.endTitle}</h2>
          <p data-reveal style={{ '--i': 1 }}>{words.endText}</p>
          <div className="home-actions" data-reveal style={{ '--i': 2 }}>
            <Link className="home-primary" href="/plan" lang={locale} dir={dir}>
              {language.action}
              <svg viewBox="0 0 26 16" width="24" height="16" aria-hidden="true"><path d="M1 8h23m-7-7 7 7-7 7"/></svg>
            </Link>
            <Link className="home-secondary" href="/plan?practice=1">{words.practice}</Link>
          </div>
        </div>
      </section>

      <footer className="home-footer">
        <div className="home-wrap">
          <p className="home-mark"><span lang="hi">बैठक</span> Baithak</p>
          <p>{words.footerNote}</p>
          <nav aria-label="Baithak">
            <Link href="/plan">{words.footerPlan}</Link>
            <Link href="/plan?practice=1">{words.practice}</Link>
            <Link href="/staff">{words.footerStaff}</Link>
            <a href="#top">{words.top}</a>
          </nav>
        </div>
      </footer>
    </div>
  </main>;
}
