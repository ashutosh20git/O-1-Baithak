'use client';

import { useEffect, useState } from 'react';
import { UserManager } from 'oidc-client-ts';

const authority = process.env.NEXT_PUBLIC_COGNITO_ISSUER;
const clientId = process.env.NEXT_PUBLIC_COGNITO_CLIENT;
let manager;
let pending;
let data = {}, version = 0, saving = false, dirty = false, timer, conflict = false;
const draftUrl = process.env.NEXT_PUBLIC_SOLVER_URL + '/api/draft';
const notify = message => window.dispatchEvent(new CustomEvent('draft-status', { detail: message }));

async function draftRequest(payload) {
  const response = await apiFetch(draftUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

async function flush() {
  if (saving || !dirty || conflict) return;
  saving = true;
  try {
    while (dirty) {
      dirty = false;
      version = (await draftRequest({ action: 'save', version, data })).version;
    }
    notify('Saved to your account');
  } catch (error) {
    dirty = true;
    conflict = error.message === '409';
    notify(conflict ? 'Another tab or device changed this plan. Copy your changes before reloading.'
      : error.message === '413' ? 'Draft too large to save. Export your changes.'
      : 'Save failed. Keep this tab open and retry.');
  } finally { saving = false; }
}

export const drafts = {
  getItem(key) {
    if (!authority) return localStorage.getItem(key);
    return JSON.stringify(data[key === 'baithak-planner-v1' ? 'plan' : 'requirements'] ?? null);
  },
  setItem(key, value) {
    if (!authority) return localStorage.setItem(key, value);
    const field = key === 'baithak-planner-v1' ? 'plan' : 'requirements';
    if (JSON.stringify(data[field]) === value) return;
    data[field] = JSON.parse(value);
    dirty = true;
    if (conflict) return;
    notify('Saving…');
    clearTimeout(timer);
    timer = setTimeout(flush, 350);
  }
};

function session() {
  return manager ??= new UserManager({
    authority, client_id: clientId, redirect_uri: location.origin + '/',
    response_type: 'code', scope: 'openid email', automaticSilentRenew: true,
    loadUserInfo: false, monitorSession: false,
  });
}

async function initialize() {
  const params = new URLSearchParams(location.search);
  if (params.has('state') && (params.has('code') || params.has('error'))) {
    const user = await session().signinRedirectCallback();
    const path = ['/planner/', '/plan/'].includes(user.state) ? user.state : '/';
    location.replace(path);
    return false;
  }
  const user = await session().getUser();
  if (!user || user.expired) return false;
  const loaded = await draftRequest({ action: 'load' }).catch(() => null);
  if (!loaded) throw new Error('load');
  data = loaded.data;
  version = loaded.version;
  return true;
}

export async function apiFetch(url, options) {
  if (!authority) return fetch(url, options);
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.origin !== new URL(process.env.NEXT_PUBLIC_SOLVER_URL).origin)
    throw new Error('Unexpected API origin');
  const user = await session().getUser();
  if (!user || user.expired) {
    await session().signinRedirect({ state: location.pathname });
    throw new Error('Please sign in again.');
  }
  const headers = new Headers(options.headers);
  headers.set('Authorization', 'Bearer ' + user.access_token);
  return fetch(url, { ...options, headers, redirect: 'error' });
}

export default function Session({ children }) {
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState('Checking sign-in…');
  useEffect(() => {
    if (!authority) return;
    const update = event => setMessage(event.detail);
    const guard = event => {
      if (dirty || saving) { event.preventDefault(); event.returnValue = true; }
    };
    window.addEventListener('beforeunload', guard);
    window.addEventListener('draft-status', update);
    (pending ??= initialize()).then(ok => setStatus(ok ? 'ready' : 'Sign in to Baithak'))
      .catch(error => setStatus(error.message === 'load'
        ? 'Could not load your saved draft. Reload to retry.'
        : 'Sign-in failed. Try again.'));
    return () => {
      window.removeEventListener('beforeunload', guard);
      window.removeEventListener('draft-status', update);
    };
  }, []);
  if (!authority) return children;
  if (status !== 'ready') return <main style={{ padding: '10vw' }}>
    <h1>{status}</h1>
    {status.startsWith('Could not') ? <button onClick={() => location.reload()}>Reload</button>
      : !status.startsWith('Checking') && <button onClick={() => session().signinRedirect({ state: location.pathname })}>Sign in</button>}
  </main>;
  return <><div role="status">{message}
    {message.startsWith('Save failed') && <button onClick={flush}>Retry</button>}
  </div><button onClick={async () => {
    await flush();
    if (saving || dirty) return;
    await session().removeUser();
    for (const key of ['baithak-planner-v1', 'baithak-requirements-draft-v1']) localStorage.removeItem(key);
    location.assign(process.env.NEXT_PUBLIC_COGNITO_DOMAIN + '/logout?' +
      new URLSearchParams({ client_id: clientId, logout_uri: location.origin + '/' }));
  }}>Sign out</button>{children}</>;
}
