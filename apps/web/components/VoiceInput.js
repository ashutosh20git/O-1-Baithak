'use client';

import { useEffect, useRef, useState } from 'react';
import { browserDictation, localAvailability } from './speech.mjs';

export const voiceLanguages = [
  ['en-IN', 'English (India)'], ['hi-IN', 'Hindi'], ['bn-IN', 'Bengali'],
  ['gu-IN', 'Gujarati'], ['kn-IN', 'Kannada'], ['ml-IN', 'Malayalam'],
  ['mr-IN', 'Marathi'], ['pa-IN', 'Punjabi'], ['ta-IN', 'Tamil'], ['te-IN', 'Telugu'],
  ['ur-IN', 'Urdu'], ['en-US', 'English (US)']
];

function Waveform() {
  const canvas = useRef(null);
  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) return;
    let context;
    try { context = new AudioContext(); } catch { return; }
    const ctx = canvas.current.getContext('2d');
    const bars = new Float32Array(48);
    let stream, frame, closed = false, last = 0;
    const release = input => input?.getTracks().forEach(track => track.stop());
    navigator.mediaDevices.getUserMedia({ audio: true }).then(input => {
      if (closed) return release(input);
      stream = input;
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(input).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      function draw(now) {
        frame = requestAnimationFrame(draw);
        if (now - last < 45) return;
        last = now;
        analyser.getFloatTimeDomainData(samples);
        let power = 0;
        for (const sample of samples) power += sample * sample;
        bars.copyWithin(0, 1);
        bars[bars.length - 1] = Math.min(1, 6 * Math.sqrt(power / samples.length));
        ctx.clearRect(0, 0, 288, 64);
        ctx.fillStyle = '#8c2637';
        bars.forEach((level, i) => {
          const height = 4 + level * 60;
          ctx.fillRect(i * 6, 32 - height / 2, 4, height);
        });
      }
      draw(0);
    }).catch(() => release(stream));
    return () => {
      closed = true;
      cancelAnimationFrame(frame);
      release(stream);
      context.close();
    };
  }, []);
  return <canvas ref={canvas} width="288" height="64" aria-hidden="true" />;
}

export default function VoiceInput({ language, onLanguage, onText, onBusy, disabled }) {
  const [pack, setPack] = useState('checking');
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState('');
  const current = useRef(null);
  useEffect(() => {
    let live = true;
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    setMessage('');
    setPack(Recognition ? 'checking' : 'unsupported');
    if (Recognition) localAvailability(Recognition, language).then(value => { if (live) setPack(value); });
    return () => { live = false; current.current?.abort(); current.current = null; };
  }, [language]);

  function start() {
    if (current.current) return;
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    setListening(true); onBusy?.(true);
    setMessage('Waiting for microphone access…');
    let ended = false;
    function done(text) {
      ended = true;
      current.current = null;
      setListening(false); onBusy?.(false);
      setMessage(text);
    }
    try {
      const session = browserDictation(Recognition, language, onText, setMessage, done, pack === 'available');
      if (!ended) current.current = session;
    } catch { done('Could not start dictation. Check microphone permission and try again.'); }
  }

  const label = listening ? 'Stop dictation' : 'Start dictation';
  return <div className="voice-inline">
    {listening ? <Waveform /> :
      <select aria-label="Speech language" value={language} disabled={disabled} onChange={e => onLanguage(e.target.value)}>
        {voiceLanguages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>}
    <button type="button" className="round-control mic" title={label} aria-label={label}
      disabled={disabled || ['checking','unsupported'].includes(pack)}
      onClick={listening ? () => current.current?.stop() : start}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{listening
        ? <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>
        : <><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/></>}</svg>
    </button>
    <small className="voice-note" role="status">{message || (pack === 'unsupported'
      ? 'Speech recognition unavailable. Type or try Chrome.'
      : pack === 'available' ? 'Speech stays on this device.' : 'Your browser may send audio to its speech service.')}</small>
  </div>;
}
