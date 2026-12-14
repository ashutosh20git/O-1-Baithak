'use client';

import { apiFetch, drafts } from "./Session";
import Link from 'next/link';
import { useEffect, useState } from 'react';
import VoiceInput, { voiceLanguages } from './VoiceInput';
import { joinSpeech } from './speech.mjs';

const DRAFT_KEY = 'baithak-requirements-draft-v1';
const API_URL = process.env.NEXT_PUBLIC_INGESTION_URL || 'http://localhost:4000/api/documents';
export default function RequirementsFlow() {
  const [file, setFile] = useState(null);
  const [document, setDocument] = useState(null);
  const [requirements, setRequirements] = useState('');
  const [voiceLanguage, setVoiceLanguage] = useState('en-IN');
  const [listening, setListening] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [savedMessage, setSavedMessage] = useState('');
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    try {
      const draft = JSON.parse(drafts.getItem(DRAFT_KEY) || 'null');
      if (draft && typeof draft.requirements === 'string') setRequirements(draft.requirements);
      if (draft?.document && typeof draft.document.key === 'string' && typeof draft.document.fileName === 'string') setDocument(draft.document);
      if (draft?.voiceLanguage && voiceLanguages.some(([code]) => code === draft.voiceLanguage)) setVoiceLanguage(draft.voiceLanguage);
    } catch { /* An unreadable draft does not prevent a new one. */ }
    setRestored(true);
  }, []);

  function saveDraft(nextDocument = document, nextRequirements = requirements) {
    try {
      drafts.setItem(DRAFT_KEY, JSON.stringify({ document: nextDocument, requirements: nextRequirements, voiceLanguage }));
      return true;
    } catch { return false; }
  }

  function saveDocumentReference(nextDocument) {
    try {
      const previous = JSON.parse(drafts.getItem(DRAFT_KEY) || 'null');
      drafts.setItem(DRAFT_KEY, JSON.stringify({ document: nextDocument, requirements: typeof previous?.requirements === 'string' ? previous.requirements : '', voiceLanguage }));
      return true;
    } catch { return false; }
  }

  async function uploadDocument(event) {
    event.preventDefault();
    if (!file || uploading) return;
    setUploadError(''); setUploading(true);
    try {
      const form = new FormData(); form.append('file', file);
      const response = await apiFetch(API_URL, { method: 'POST', body: form });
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

  function saveRequirements() {
    if (!requirements.trim()) { setSavedMessage('Add your seating needs before saving.'); return; }
    setSavedMessage(saveDraft() ? 'Draft updated. Check the save status before leaving.' : 'Could not save in this browser. Copy your text before leaving.');
  }

  return <main className="requirements-page">
    <header className="requirements-header"><Link href="/" className="requirements-brand"><span aria-hidden="true">✳</span><span>बैठक<small>BAITHAK</small></span></Link><Link className="requirements-home" href="/">← Back to home</Link></header>
    <div className="requirements-shell">
      <div className="requirements-intro"><div className="eyebrow"><span className="eyebrow-line"/> GUESTS &amp; SEATING</div><h1>Let’s make room<br/>for everyone.</h1><p>Share your guest list or start with seating instructions.</p><p><Link href="/planner" className="requirements-home">Enter guests manually or try the 400-guest plan ↗</Link></p></div>
      <div className="requirements-steps" aria-label="Planning steps"><div className="requirements-step active"><span>01</span> Guest list</div><div className={`requirements-step ${document ? 'active' : ''}`}><span>02</span> Your seating needs</div></div>
      <section className="requirements-card" aria-labelledby="upload-heading"><div className="card-heading"><div><span className="card-kicker">STEP 01</span><h2 id="upload-heading">Share your guest list</h2><p>Upload a PDF, Word, Excel, CSV, TSV, JSON or text document, up to 4 MiB.</p></div><span className="card-icon" aria-hidden="true">▤</span></div>
        {document && <div className="upload-success"><span aria-hidden="true">✓</span><div><strong>{document.fileName}</strong><small>Uploaded to storage. Review extracted guests in the planner.</small></div></div>}
        <form onSubmit={uploadDocument} className="upload-form"><label className="file-picker"><span>{file ? file.name : document ? 'Choose a different file' : 'Choose a document'}</span><span aria-hidden="true">↗</span><input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.xlsm,.csv,.tsv,.json,.txt" onChange={e => { setFile(e.target.files?.[0] || null); setUploadError(''); }}/></label><button className="flow-button" type="submit" disabled={!file || uploading}>{uploading ? 'Uploading…' : document ? 'Upload new file' : 'Upload guest list'}</button></form>
        {uploadError && <p className="flow-error" role="alert">{uploadError}</p>}
      </section>
      <section className="requirements-card" aria-labelledby="needs-heading"><div className="card-heading"><div><span className="card-kicker">STEP 02</span><h2 id="needs-heading">Tell us what matters</h2><p>Type or speak in your own words. You can edit the transcript before saving.</p></div><span className="card-icon" aria-hidden="true">✧</span></div>
        {!document && <p className="locked-note">You can dictate now and add guests later.</p>}
        <fieldset disabled={!restored} className="needs-fields"><label htmlFor="needs" className="field-label">Your seating needs</label><textarea id="needs" value={requirements} readOnly={listening} onChange={e => { setRequirements(e.target.value); setSavedMessage(''); }} rows="7" placeholder="For example: Seat grandparents away from the draught, leave wheelchair spaces, and keep the two uncles at separate tables."/><div className="field-hint">{listening ? 'Stop listening to edit the text.' : 'Names and preferences stay as written until you review them.'}</div>
          <VoiceInput language={voiceLanguage} onLanguage={value => { setVoiceLanguage(value); setSavedMessage(''); }}
            onBusy={setListening} onText={text => { setRequirements(previous => joinSpeech(previous, text)); setSavedMessage(''); }} />
          <div className="flow-actions"><p>Choose Save to keep your requirements.</p><button type="button" className="flow-button" disabled={listening} onClick={saveRequirements}>Save requirements <span aria-hidden="true">↗</span></button></div><p className="save-status" role="status">{savedMessage}</p>{!listening && (document || requirements.trim()) && <Link href="/planner" onClick={event => { if (!saveDraft()) event.preventDefault(); }} className="flow-button planner-continue">Continue to seating planner ↗</Link>}
        </fieldset>
      </section>
      <p className="requirements-footer">✳ &nbsp; Every detail helps make everyone feel at home.</p>
    </div>
  </main>;
}
