'use client';

import { createContext, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { CognitoAuth, sessionStorageAdapter } from 'amazon-cognito-identity-js';
import AnimatedPortrait from './AnimatedPortrait';

export const SignedIn = createContext(false);
const issuer = process.env.NEXT_PUBLIC_COGNITO_ISSUER;
const clientId = process.env.NEXT_PUBLIC_COGNITO_CLIENT;
let auth;
function client() {
  return auth ??= new CognitoAuth({
    userPoolId: new URL(issuer).pathname.slice(1), clientId,
    tokenStorage: sessionStorageAdapter
  });
}

export const drafts = {
  getItem: key => sessionStorage.getItem(key),
  setItem: (key, value) => sessionStorage.setItem(key, value)
};
export async function workspaceOwner() {
  if (!issuer) return 'local';
  const {tokens} = await client().fetchAuthSession();
  if (!tokens) return 'local';
  const id = tokens.accessToken.payload.sub;
  if (!id) throw new Error('Cannot identify this workspace.');
  return issuer + '/' + id;
}

function clearDrafts() {
  for (const key of ['baithak-conversation-v1', 'baithak-planner-v1', 'baithak-requirements-draft-v1']) {
    sessionStorage.removeItem(key);
  }
}

export async function apiFetch(url, options = {}) {
  if (!issuer) return fetch(url, options);
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.origin !== new URL(process.env.NEXT_PUBLIC_SOLVER_URL).origin)
    throw new Error('Unexpected API origin');
  const { tokens } = await client().fetchAuthSession();
  if (!tokens) {
    throw new Error('Sign in to use hosted tools. Manual planning is available locally.');
  }
  const headers = new Headers(options.headers);
  headers.set('Authorization', 'Bearer ' + tokens.accessToken.toString());
  return fetch(url, { ...options, headers, redirect: 'error' });
}

export function AccountButton() {
  return <button className="account-action" onClick={async () => {
    if (!window.confirm('End this session? Saved events stay in this browser. Delete private local copies from Events before leaving a shared device.')) return;
    clearDrafts();
    if (issuer) await client().signOut();
    window.location.replace('/');
  }}>{issuer ? 'Sign out' : 'End session'}</button>;
}

function Login({ onSuccess, onLocal }) {
  const [email, setEmail] = useState('');
  const [step, setStep] = useState('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const username = email.trim();
    const password = form.get('password');
    setBusy(true);
    setError('');
    try {
      if (step === 'forgot') {
        await client().resetPassword({ username });
        setStep('reset');
        return;
      }
      if (step === 'reset') {
        await client().confirmResetPassword({ username, confirmationCode: form.get('code').trim(), newPassword: password });
        setStep('login');
        return;
      }
      const result = step === 'login'
        ? await client().signIn({ username, password })
        : await client().confirmSignIn({ challengeResponse: step === 'code' ? form.get('code').trim() : password });
      if (result.isSignedIn) {
        clearDrafts();
        onSuccess();
        return;
      }
      const next = result.nextStep.signInStep;
      if (next === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED') setStep('new');
      else if (next.endsWith('_CODE')) setStep('code');
      else if (next === 'RESET_PASSWORD') setStep('forgot');
      else setError('Contact your planner to finish setting up your invitation.');
    } catch {
      setError(step === 'login' ? 'Could not sign in. Check your email, password and connection.' :
        'Check your details and try again. New passwords need eight or more characters, including upper and lowercase letters, a number and a symbol.');
    } finally { setBusy(false); }
  }
  return <main className="mandap login-page">
    <AnimatedPortrait alt="" />
    <form className="login-box" onSubmit={submit}>
      <Link href="/" className="wordmark">बैठक · BAITHAK</Link>
      <h1>{{ login: 'Welcome back', new: 'Choose a password', forgot: 'Reset password', reset: 'Check your email', code: 'Verify your sign-in' }[step]}</h1>
      <p>{step === 'login' ? 'Sign in with the email on your invitation.' : step === 'reset' ? 'Enter your reset code and choose a new password.' : 'Complete your sign-in to continue.'}</p>
      <label>Email<input type="email" autoComplete="username" value={email} required readOnly={!['login','forgot'].includes(step)} onChange={e => setEmail(e.target.value)} /></label>
      {['reset','code'].includes(step) && <label>Verification code<input name="code" autoComplete="one-time-code" required /></label>}
      {!['forgot','code'].includes(step) && <label>{step === 'login' ? 'Password' : 'New password'}
        <input key={step} name="password" type="password" autoComplete={step === 'login' ? 'current-password' : 'new-password'} required /></label>}
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} className="wine-button">{busy ? 'Please wait…' : step === 'login' ? <>Sign in <span aria-hidden="true">→</span></> : step === 'forgot' ? 'Send reset code' : 'Continue →'}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => { setError(''); setStep(step === 'login' ? 'forgot' : 'login'); }}>{step === 'login' ? 'Forgot password?' : 'Back to sign in'}</button>
      <button type="button" className="text-button" disabled={busy} onClick={onLocal}>Plan locally without signing in</button>
    </form>
  </main>;
}

export default function Session({ children }) {
  const path = usePathname();
  const [state, setState] = useState('checking');
  useEffect(() => {
    if (!issuer) return;
    let active = true;
    client().fetchAuthSession().then(({ tokens }) => {
      if (active) setState(tokens ? 'ready' : 'login');
    }).catch(() => { if (active) setState('error'); });
    return () => { active = false; };
  }, []);
  if (!issuer || path === '/' || /^\/(guest|staff)\b/.test(path || '') || state === 'ready') return <SignedIn.Provider value={state === 'ready'}>{children}</SignedIn.Provider>;
  if (state === 'local') return <SignedIn.Provider value={false}>{children}</SignedIn.Provider>;
  if (state === 'login') return <Login onSuccess={() => setState('ready')} onLocal={() => setState('local')} />;
  return <main className="mandap login-page">{state === 'error'
    ? <button className="wine-button" onClick={() => window.location.reload()}>Retry sign-in</button>
    : 'Checking sign-in…'}</main>;
}
