import { $ } from './state.js';

// Replace with your Firebase project's values from Project Settings -> General
export const FIREBASE_CONFIG = {
  projectId: 'draft-tracker-564da',
  apiKey: 'AIzaSyDpf1gvv_aXosr6vDFWgnj62mD5W1Pe-Ms'
};

const AUTH_STORAGE_KEY = 'dvt-auth';
let auth = null;
try {
  auth = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || 'null');
} catch (e) {}

let authChangeCallback = () => {};
export const onAuthChange = fn => { authChangeCallback = fn; };
export const getAuth = () => auth;

function saveAuth(next) {
  auth = next;
  try {
    if (auth) localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
    else localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch (e) {}
  authChangeCallback(auth);
}

const AUTH_ERRORS = {
  EMAIL_EXISTS: 'An account with this email already exists.',
  EMAIL_NOT_FOUND: 'No account found with that email.',
  INVALID_PASSWORD: 'Incorrect password.',
  INVALID_LOGIN_CREDENTIALS: 'Invalid email or password.',
  WEAK_PASSWORD: 'Password must be at least 6 characters.',
  INVALID_EMAIL: 'Please enter a valid email address.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many attempts. Please try again later.'
};

function friendlyError(code) {
  if (!code) return 'Authentication failed.';
  const clean = code.split(' : ')[0].trim();
  return AUTH_ERRORS[clean] || clean.replace(/_/g, ' ').toLowerCase();
}

export async function signUp(email, password) {
  const r = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${FIREBASE_CONFIG.apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    }
  );
  const d = await r.json();
  if (!r.ok) throw new Error(friendlyError(d.error?.message));
  saveAuth({
    uid: d.localId,
    email: d.email,
    idToken: d.idToken,
    refreshToken: d.refreshToken,
    expiresAt: Date.now() + (parseInt(d.expiresIn, 10) - 60) * 1000
  });
  return auth;
}

export async function signIn(email, password) {
  const r = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_CONFIG.apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    }
  );
  const d = await r.json();
  if (!r.ok) throw new Error(friendlyError(d.error?.message));
  saveAuth({
    uid: d.localId,
    email: d.email,
    idToken: d.idToken,
    refreshToken: d.refreshToken,
    expiresAt: Date.now() + (parseInt(d.expiresIn, 10) - 60) * 1000
  });
  return auth;
}

export function signOut() {
  saveAuth(null);
}

export async function getValidAuth() {
  if (!auth) return null;
  if (Date.now() < (auth.expiresAt || 0)) return auth;

  try {
    const r = await fetch(
      `https://securetoken.googleapis.com/v1/token?key=${FIREBASE_CONFIG.apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(auth.refreshToken)}`
      }
    );
    const d = await r.json();
    if (!r.ok) {
      signOut();
      return null;
    }
    saveAuth({
      ...auth,
      idToken: d.id_token,
      refreshToken: d.refresh_token,
      expiresAt: Date.now() + (parseInt(d.expires_in, 10) - 60) * 1000
    });
    return auth;
  } catch (e) {
    return auth;
  }
}

export function renderAuthBar() {
  const box = $('#authBar');
  if (!box) return;
  if (auth && auth.uid) {
    box.innerHTML = `
      <span class="auth-user" title="${auth.email}">${auth.email}</span>
      <button type="button" data-act="signOut">Sign out</button>
    `;
  } else {
    box.innerHTML = `
      <button type="button" class="primary" data-act="openAuth" data-mode="signin">Sign in</button>
    `;
  }
}

export function openAuthModal(mode = 'signin') {
  const modal = $('#authModal');
  if (!modal) return;
  modal.dataset.mode = mode;
  $('#authTitle').textContent = mode === 'signup' ? 'Create an account' : 'Sign in';
  $('#authSub').textContent = mode === 'signup'
    ? 'Your local drafts will automatically sync to your new account.'
    : 'Sign in to sync your drafts and card collection across devices.';
  $('#authSubmitBtn').textContent = mode === 'signup' ? 'Create account' : 'Sign in';
  $('#authSwitchText').textContent = mode === 'signup' ? 'Already have an account?' : "Don't have an account?";
  $('#authSwitchBtn').textContent = mode === 'signup' ? 'Sign in' : 'Create one';
  $('#authSwitchBtn').dataset.mode = mode === 'signup' ? 'signin' : 'signup';
  $('#authErr').textContent = '';
  modal.style.display = 'flex';
  $('#authEmail').focus();
}

export function closeAuthModal() {
  const modal = $('#authModal');
  if (modal) modal.style.display = 'none';
}