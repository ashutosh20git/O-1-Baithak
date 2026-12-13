'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { collectSpeech, joinSpeech } from './speech.mjs';

const DRAFT_KEY = 'baithak-requirements-draft-v1';
const API_URL = process.env.NEXT_PUBLIC_INGESTION_URL || 'http://localhost:4000/api/documents';
const voiceLanguages = [
  ['en-IN', 'English (India)'], ['hi-IN', 'Hindi'], ['bn-IN', 'Bengali'],
  ['gu-IN', 'Gujarati'], ['kn-IN', 'Kannada'], ['ml-IN', 'Malayalam'],
  ['mr-IN', 'Marathi'], ['pa-IN', 'Punjabi'], ['ta-IN', 'Tamil'], ['te-IN', 'Telugu'], ['ur-IN', 'Urdu']
];

export default function RequirementsFlow() {
  const [file, setFile] = useState(null);
  const [document, setDocument] = useState(null);
  const [requirements, setRequirements] = useState('');
  const [voiceLanguage, setVoiceLanguage] = useState('en-IN');
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [voiceMessage, setVoiceMessage] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [savedMessage, setSavedMessage] = useState('');
  const [restored, setRestored] = useState(false);
  const recognitionRef = useRef(null);
  const finalIndexes = useRef(new Set());
  const liveRef = useRef(true);

  useEffect(() => {
    liveRef.current = true;
    setVoiceSupported(Boolean(window.SpeechRecognition || window.webkitSpeechRecognition));
    try {
      const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      if (draft && typeof draft.requirements === 'string') setRequirements(draft.requirements);
      if (draft?.document && typeof draft.document.key === 'string' && typeof draft.document.fileName === 'string') setDocument(draft.document);
      if (draft?.voiceLanguage && voiceLanguages.some(([code]) => code === draft.voiceLanguage)) setVoiceLanguage(draft.voiceLanguage);
    } catch { /* An unreadable draft does not prevent a new one. */ }
    setRestored(true);
    return () => {
      liveRef.current = false;
      const recognition = recognitionRef.current;
      if (recognition) {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.abort();
      }
      recognitionRef.current = null;
    };
  }, []);

  function saveDraft(nextDocument = document, nextRequirements = requirements) {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ document: nextDocument, requirements: nextRequirements, voiceLanguage }));
      return true;
    } catch { return false; }
  }

  function saveDocumentReference(nextDocument) {
    try {
      const previous = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ document: nextDocument, requirements: typeof previous?.requirements === 'string' ? previous.requirements : '', voiceLanguage }));
      return true;
    } catch { return false; }
  }

  async function uploadDocument(event) {
    event.preventDefault();
    if (!file || uploading) return;
    setUploadError(''); setUploading(true);
    try {
      const form = new FormData(); form.append('file', file);
      const response = await fetch(API_URL, { method: 'POST', body: form });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'The document could not be uploaded. Please try again.');
      if (typeof result.key !== 'string' || typeof result.fileName !== 'string') throw new Error('The upload response was incomplete.');
      const uploaded = { key: result.key, fileName: result.fileName, sizeBytes: result.sizeBytes };
      setDocument(uploaded); setFile(null);
      setSavedMessage(saveDocumentReference(uploaded) ? 'Document reference saved in this browser.' : 'Document uploaded, but this browser could not save the draft.');
    } catch (error) {
      setUploadError(error instanceof TypeError ? 'Cannot reach the upload API. Check that it is running and try again.' : error.message);
    } finally { setUploading(false); }
  }

  function startVoice() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition || recognitionRef.current) return;
    setVoiceMessage(''); setInterim(''); finalIndexes.current = new Set();
    const recognition = new Recognition();
    recognition.lang = voiceLanguage;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = event => {
      const { final, interim: temporary } = collectSpeech(event.results, event.resultIndex, finalIndexes.current);
      if (final) { setRequirements(previous => joinSpeech(previous, final)); setSavedMessage(''); }
      setInterim(temporary);
    };
    recognition.onerror = event => {
      if (!liveRef.current || event.error === 'aborted') return;
      const messages = {
        'not-allowed': 'Microphone access was denied. Allow it in your browser settings or type your needs.',
        'service-not-allowed': 'Your browser does not allow its speech service. You can type your needs instead.',
        'audio-capture': 'No microphone was found. Check your device or type your needs.',
        'network': 'Speech recognition needs a network connection in this browser. Try again or type your needs.',
        'no-speech': 'No speech was detected. Try again or type your needs.',
        'language-not-supported': 'This speech language is not supported by your browser. Choose another language or type your needs.'
      };
      setVoiceMessage(messages[event.error] || 'Speech recognition stopped. Try again or type your needs.');
    };
    recognition.onend = () => {
      recognitionRef.current = null;
      if (liveRef.current) { setListening(false); setInterim(''); }
    };
    recognitionRef.current = recognition;
    try { recognition.start(); setListening(true); }
    catch { recognitionRef.current = null; setListening(false); setVoiceMessage('Could not start the microphone. Try again or type your needs.'); }
  }

  function stopVoice() { recognitionRef.current?.stop(); }
  function saveRequirements() {
    if (!requirements.trim()) { setSavedMessage('Add your seating needs before saving.'); return; }
    setSavedMessage(saveDraft() ? 'Saved in this browser. You can return to edit it later.' : 'Could not save in this browser. Copy your text before leaving.');
  }

  return <main className="requirements-page">
    <header className="requirements-header"><Link href="/" className="requirements-brand"><span aria-hidden="true">✳</span><span>बैठक<small>BAITHAK</small></span></Link><Link className="requirements-home" href="/">← Back to home</Link></header>
    <div className="requirements-shell">
      <div className="requirements-intro"><div className="eyebrow"><span className="eyebrow-line"/> GUESTS &amp; SEATING</div><h1>Let’s make room<br/>for everyone.</h1><p>First, share your guest list. Then tell us what matters for your seating plan.</p><p><Link href="/planner" className="requirements-home">Enter guests manually or try the 400-guest plan ↗</Link></p></div>
      <div className="requirements-steps" aria-label="Planning steps"><div className="requirements-step active"><span>01</span> Guest list</div><div className={`requirements-step ${document ? 'active' : ''}`}><span>02</span> Your seating needs</div></div>
      <section className="requirements-card" aria-labelledby="upload-heading"><div className="card-heading"><div><span className="card-kicker">STEP 01</span><h2 id="upload-heading">Share your guest list</h2><p>Upload a PDF, Word, Excel, CSV, TSV, JSON or text document, up to 4 MiB.</p></div><span className="card-icon" aria-hidden="true">▤</span></div>
        {document && <div className="upload-success"><span aria-hidden="true">✓</span><div><strong>{document.fileName}</strong><small>Uploaded to storage. Review extracted guests in the planner.</small></div></div>}
        <form onSubmit={uploadDocument} className="upload-form"><label className="file-picker"><span>{file ? file.name : document ? 'Choose a different file' : 'Choose a document'}</span><span aria-hidden="true">↗</span><input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.xlsm,.csv,.tsv,.json,.txt" onChange={e => { setFile(e.target.files?.[0] || null); setUploadError(''); }}/></label><button className="flow-button" type="submit" disabled={!file || uploading}>{uploading ? 'Uploading…' : document ? 'Upload new file' : 'Upload guest list'}</button></form>
        {uploadError && <p className="flow-error" role="alert">{uploadError}</p>}
      </section>
      <section className={`requirements-card ${!document ? 'card-locked' : ''}`} aria-labelledby="needs-heading"><div className="card-heading"><div><span className="card-kicker">STEP 02</span><h2 id="needs-heading">Tell us what matters</h2><p>Type or speak in your own words. You can edit the transcript before saving.</p></div><span className="card-icon" aria-hidden="true">✧</span></div>
        {!document && <p className="locked-note">Upload a guest list to continue.</p>}
        <fieldset disabled={!document} className="needs-fields"><label htmlFor="needs" className="field-label">Your seating needs</label><textarea id="needs" value={requirements} readOnly={listening} onChange={e => { setRequirements(e.target.value); setSavedMessage(''); }} rows="7" placeholder="For example: Seat grandparents away from the draught, leave wheelchair spaces, and keep the two uncles at separate tables."/><div className="field-hint">{listening ? 'Stop listening to edit the text.' : 'Names and preferences stay as written until you review them.'}</div>
          <div className="voice-panel"><div className="voice-copy"><strong>Prefer to speak?</strong><span>Choose a language and allow microphone access. Your browser may send audio to its speech provider for recognition.</span></div><div className="voice-controls"><label className="speech-language"><span>Speech language</span><select value={voiceLanguage} disabled={listening} onChange={e => { setVoiceLanguage(e.target.value); setSavedMessage(''); }}>{voiceLanguages.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>{!listening ? <button type="button" className="voice-button" onClick={startVoice} disabled={!voiceSupported || !restored}><span aria-hidden="true">◉</span> Start speaking</button> : <button type="button" className="voice-button recording" onClick={stopVoice}><span className="record-dot"/> Stop listening</button>}</div><p className="voice-status" aria-live="polite">{!restored ? 'Checking voice availability…' : !voiceSupported ? 'Voice recognition is unavailable in this browser. You can still type.' : listening ? interim ? `Listening: ${interim}` : 'Listening… speak naturally.' : voiceMessage || 'Voice language availability depends on your browser.'}</p></div>
          <div className="flow-actions"><p>Your text is saved only in this browser when you choose Save.</p><button type="button" className="flow-button" disabled={listening} onClick={saveRequirements}>Save requirements <span aria-hidden="true">↗</span></button></div><p className="save-status" role="status">{savedMessage}</p>{document && <Link href="/planner" className="flow-button planner-continue">Continue to seating planner ↗</Link>}
        </fieldset>
      </section>
      <p className="requirements-footer">✳ &nbsp; Every detail helps make everyone feel at home.</p>
    </div>
  </main>;
}
