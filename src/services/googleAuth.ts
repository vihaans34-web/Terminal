import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = ['https://www.googleapis.com/auth/drive.readonly'];

export interface GoogleAuthUser {
  email: string;
  displayName: string;
}

interface GisTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            prompt?: string;
            callback: (resp: GisTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GisTokenClient;
          revoke?: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({
  prompt: 'select_account',
});

// Strict in-memory token cache — never stored in localStorage or sessionStorage.
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedUser: GoogleAuthUser | null = null;
let firebaseDomainAuthorized: boolean | null = null;

function matchAuthorizedDomain(pattern: string, hostname: string): boolean {
  if (!pattern || !hostname) return false;
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(pattern)) {
    return hostname.toLowerCase() === pattern.toLowerCase();
  }
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`^(.+\\.${escaped}|${escaped})$`, 'i');
  return regex.test(hostname);
}

async function checkFirebaseAuthorizedDomain(): Promise<boolean> {
  if (typeof window === 'undefined') return true;
  const hostname = window.location.hostname;
  if (!hostname) return false;

  try {
    const res = await fetch(
      `https://www.googleapis.com/identitytoolkit/v3/relyingparty/getProjectConfig?key=${encodeURIComponent(
        firebaseConfig.apiKey
      )}`
    );
    if (!res.ok) return true;
    const data = (await res.json()) as { authorizedDomains?: string[] };
    if (!Array.isArray(data.authorizedDomains)) return true;
    const matched = data.authorizedDomains.some((d) => matchAuthorizedDomain(d, hostname));
    firebaseDomainAuthorized = matched;
    return matched;
  } catch {
    return true;
  }
}

function loadGsiScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src*="accounts.google.com/gsi/client"]'
    );
    if (existing) {
      let checks = 0;
      const timer = window.setInterval(() => {
        checks += 1;
        if (window.google?.accounts?.oauth2?.initTokenClient) {
          window.clearInterval(timer);
          resolve(true);
        } else if (checks > 40) {
          window.clearInterval(timer);
          resolve(false);
        }
      }, 100);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(window.google?.accounts?.oauth2?.initTokenClient));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

async function fetchDriveAboutUser(accessToken: string): Promise<GoogleAuthUser> {
  try {
    const res = await fetch(
      'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        user?: { displayName?: string; emailAddress?: string };
      };
      const email = data.user?.emailAddress || '';
      const displayName = data.user?.displayName || email || 'Google User';
      return { email, displayName };
    }
  } catch {
    // Fall back cleanly if profile lookup fails
  }
  return { email: '', displayName: 'Google User' };
}

function formatGoogleAuthError(err: unknown): string {
  const code = (err as { code?: string; type?: string })?.code || '';
  const type = (err as { type?: string })?.type || '';
  const raw = err instanceof Error ? err.message : String(err || '');
  const combined = `${code} ${type} ${raw}`.toLowerCase();

  if (
    combined.includes('access_denied') ||
    combined.includes('app has not completed') ||
    combined.includes('not_verified') ||
    combined.includes('testing')
  ) {
    return 'Google blocked access for this account because this app is unverified or restricted to test users. You can still use "Mount Folder" to load your Google Drive folder locally into ~/drive.';
  }
  if (combined.includes('admin_policy_enforced') || combined.includes('org_internal')) {
    return 'Your organization or school Google account restricts third-party Drive apps. Use "Mount Folder" to mount a local or synced Google Drive folder into ~/drive.';
  }
  if (
    combined.includes('popup_closed_by_user') ||
    combined.includes('popup_closed') ||
    combined.includes('cancelled')
  ) {
    return 'Google sign-in popup was closed before completing.';
  }
  if (combined.includes('popup_blocked') || combined.includes('popup-blocked')) {
    return 'Google sign-in popup was blocked by your browser. Please allow pop-ups and try again, or use "Mount Folder".';
  }
  if (combined.includes('origin_mismatch') || combined.includes('unauthorized-domain')) {
    return `Domain "${typeof window !== 'undefined' ? window.location.hostname : 'this host'}" is not authorized for Google Sign-In on this OAuth client. Use "Mount Folder" to load your Drive folder directly.`;
  }
  return raw || 'Google sign-in failed. Please try again or use "Mount Folder".';
}

function gisSignInSync(): Promise<{ user: GoogleAuthUser; accessToken: string }> {
  const clientId = (firebaseConfig as { oAuthClientId?: string }).oAuthClientId;
  const oauth2 = window.google?.accounts?.oauth2;
  if (!clientId || !oauth2?.initTokenClient) {
    return Promise.reject(
      new Error(
        `Domain "${window.location.hostname}" is not in Firebase authorized domains (${firebaseConfig.projectId}), and Google Identity Services is not ready yet. You can also use "Mount Folder".`
      )
    );
  }

  return new Promise((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPES.join(' '),
      prompt: 'select_account',
      callback: async (resp: GisTokenResponse) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(formatGoogleAuthError(resp.error_description || resp.error || 'Google sign-in failed.')));
          return;
        }
        const token = resp.access_token;
        const userInfo = await fetchDriveAboutUser(token);
        cachedAccessToken = token;
        cachedUser = userInfo;
        resolve({ user: userInfo, accessToken: token });
      },
      error_callback: (err) => {
        reject(new Error(formatGoogleAuthError(err)));
      },
    });
    tokenClient.requestAccessToken({ prompt: 'select_account' });
  });
}

export function initAuth(
  onAuthSuccess?: (user: GoogleAuthUser, token: string) => void,
  onAuthFailure?: (user: GoogleAuthUser | null) => void
) {
  void checkFirebaseAuthorizedDomain();
  void loadGsiScript();

  return onAuthStateChanged(auth, (user: User | null) => {
    if (cachedAccessToken && cachedUser) {
      onAuthSuccess?.(cachedUser, cachedAccessToken);
      return;
    }
    if (user) {
      if (cachedAccessToken) {
        const mapped = {
          email: user.email || '',
          displayName: user.displayName || user.email || 'Google User',
        };
        cachedUser = mapped;
        onAuthSuccess?.(mapped, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        cachedUser = null;
        onAuthFailure?.({
          email: user.email || '',
          displayName: user.displayName || user.email || 'Google User',
        });
      }
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      cachedUser = null;
      onAuthFailure?.(null);
    }
  });
}

export async function googleSignIn(): Promise<{ user: GoogleAuthUser; accessToken: string }> {
  try {
    isSigningIn = true;

    // If we already know this domain is not in Firebase's authorizedDomains (e.g. localhost),
    // invoke GIS directly so the popup opens synchronously inside the click gesture.
    if (firebaseDomainAuthorized === false && window.google?.accounts?.oauth2?.initTokenClient) {
      return await gisSignInSync();
    }

    try {
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Failed to obtain Google Drive access token.');
      }
      const mapped: GoogleAuthUser = {
        email: result.user.email || '',
        displayName: result.user.displayName || result.user.email || 'Google User',
      };
      cachedAccessToken = credential.accessToken;
      cachedUser = mapped;
      return { user: mapped, accessToken: cachedAccessToken };
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const message = err instanceof Error ? err.message : String(err);
      const isUnauthorizedDomain =
        code === 'auth/unauthorized-domain' || message.includes('unauthorized-domain');

      if (!isUnauthorizedDomain) {
        throw new Error(formatGoogleAuthError(err));
      }

      firebaseDomainAuthorized = false;
      const gsiReady = await loadGsiScript();
      if (gsiReady) {
        try {
          return await gisSignInSync();
        } catch (gisErr) {
          throw new Error(formatGoogleAuthError(gisErr));
        }
      }

      throw new Error(
        `Domain "${window.location.hostname}" is not authorized for OAuth in Firebase project "${firebaseConfig.projectId}". Add it under Authorized domains, or use "Mount Folder" to load your Drive folder locally.`
      );
    }
  } finally {
    isSigningIn = false;
  }
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearAccessToken(): void {
  cachedAccessToken = null;
  cachedUser = null;
}

export async function googleSignOut(): Promise<void> {
  const tokenToRevoke = cachedAccessToken;
  cachedAccessToken = null;
  cachedUser = null;
  if (tokenToRevoke && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(tokenToRevoke);
    } catch {
      // Ignore revoke errors
    }
  }
  try {
    await auth.signOut();
  } catch {
    // Ignore signOut errors if signed in via GIS token client
  }
}
