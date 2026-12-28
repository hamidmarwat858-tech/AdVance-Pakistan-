import type { AuthUser } from './types';

// Access tokens live strictly in JS memory (never in localStorage or sessionStorage).
// Session persistence across page reloads uses an HttpOnly rotating refresh cookie on /api/auth/refresh.
let developerToken: string | null = null;
let schoolToken: string | null = null;

export function setDeveloperToken(token: string | null) {
  developerToken = token;
}
export function getDeveloperToken(): string | null {
  return developerToken;
}

export function setSchoolToken(token: string | null) {
  schoolToken = token;
}
export function getSchoolToken(): string | null {
  return schoolToken;
}

export type TokenScope = 'none' | 'developer' | 'school';

export async function tryRefreshSession(scope: 'developer' | 'school'): Promise<AuthUser | null> {
  try {
    const res = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'EdVanceSPA',
      },
      body: JSON.stringify({ scope }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { token?: string; user?: AuthUser };
    if (!data.token || !data.user) return null;
    if (scope === 'developer') setDeveloperToken(data.token);
    else setSchoolToken(data.token);
    return data.user;
  } catch {
    return null;
  }
}

export async function apiRequest<T = unknown>(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    scope?: TokenScope;
    isFormData?: boolean;
    retried?: boolean;
  } = {}
): Promise<T> {
  const { method = 'GET', body, scope = 'none', isFormData = false, retried = false } = options;
  const headers: Record<string, string> = {
    'X-Requested-With': 'EdVanceSPA',
  };

  const token = scope === 'developer' ? developerToken : scope === 'school' ? schoolToken : null;
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (!isFormData && body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, {
    method,
    headers,
    credentials: 'include',
    body: isFormData ? (body as BodyInit) : body !== undefined ? JSON.stringify(body) : undefined,
  });

  // Automatically attempt one silent token refresh on expired access token
  if (res.status === 401 && !retried && (scope === 'developer' || scope === 'school')) {
    const refreshed = await tryRefreshSession(scope);
    if (refreshed) {
      return apiRequest<T>(url, { ...options, retried: true });
    }
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    if (contentType.includes('application/json')) {
      const data = (await res.json()) as { error?: string };
      if (data?.error) errMsg = data.error;
    }
    throw new Error(errMsg);
  }
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return undefined as T;
}

export async function fetchAuthorizedBlobUrl(url: string, scope: TokenScope): Promise<string> {
  const headers: Record<string, string> = { 'X-Requested-With': 'EdVanceSPA' };
  const token = scope === 'developer' ? developerToken : scope === 'school' ? schoolToken : null;
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(url, { headers, credentials: 'include' });
  if (!res.ok) {
    throw new Error(`Unable to fetch document (${res.status})`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function downloadAuthorizedFile(url: string, fileName: string, scope: TokenScope) {
  const blobUrl = await fetchAuthorizedBlobUrl(url, scope);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}
