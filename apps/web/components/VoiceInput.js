'use client';

import { useEffect, useRef, useState } from 'react';
import { browserDictation, localAvailability } from './speech.mjs';

export const voiceLanguages = [
  ['en-IN', 'English (India)'], ['hi-IN', 'Hindi'], ['bn-IN', 'Bengali'],
  ['gu-IN', 'Gujarati'], ['kn-IN', 'Kannada'], ['ml-IN', 'Malayalam'],
  ['mr-IN', 'Marathi'], ['pa-IN', 'Punjabi'], ['ta-IN', 'Tamil'], ['te-IN', 'Telugu'],
  ['ur-IN', 'Urdu'], ['en-US', 'English (US)']
];

export default function VoiceInput({ language, onLanguage, onText, onBusy }) {
  const [supported, setSupported] = useState(null);
  const [pack, setPack] = useState('checking');
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState('');
  const current = useRef(null);
  const local = pack === 'available';
  useEffect(() => {
    let live = true;
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    setSupported(Boolean(Recognition));
    setMessage('');
    setPack('checking');
    localAvailability(Recognition, language).then(value => { if (live) setPack(value); });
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
      const session = browserDictation(Recognition, language, onText, setMessage, done, local);
      if (!ended) current.current = session;
    } catch { done('Could not start dictation. Check microphone permission and try again.'); }
  }

  return <div className="voice-panel">
    <div className="voice-copy"><strong>Dictate instructions</strong>
      <span>{local ? 'Speech is recognized on this device.' : 'Your browser may send audio to its speech service.'}</span>
    </div>
    <div className="voice-controls">
      <label className="speech-language">Speech language
        <select value={language} disabled={listening} onChange={e => onLanguage(e.target.value)}>
          {voiceLanguages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
      </label>
      {supported && !listening && <button type="button" className="voice-button" disabled={pack === 'checking'} onClick={start}>Start speaking</button>}
      {listening && <button type="button" className="voice-button recording" onClick={() => current.current?.stop()}><span className="record-dot"/>Stop listening</button>}
    </div>
    <p className="voice-status" role="status">{message || (supported === null ? 'Checking browser speech…' :
      !supported ? 'This browser does not support speech recognition. Try Chrome or keyboard dictation.' :
      'Select Start speaking and allow microphone access.')}</p>
  </div>;
}
