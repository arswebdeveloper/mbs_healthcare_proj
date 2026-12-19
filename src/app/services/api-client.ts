const FALLBACK_API_ORIGIN = 'http://localhost:3000';

export function isLocalDevHost(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1'
  );
}

export function getApiUnavailableMessage(): string {
  if (isLocalDevHost()) {
    return 'Cannot connect to local MBS API server (port 3000). Run "npm start" and open http://localhost:4200.';
  }
  return 'Live Admin API backend is not deployed yet on this domain. Please deploy Cloud Functions or enable the live cloud backend.';
}

/**
 * Calls `/api/...` on same origin, and on local dev (`localhost` / `127.0.0.1`)
 * falls back to `http://localhost:3000/api/...` if `ng serve` returned HTML or 404.
 */
export async function apiFetch(
  path: string,
  init?: RequestInit
): Promise<Response> {
  const opts: RequestInit = { credentials: 'include', ...init };
  const resp = await fetch(path, opts);
  const ct = (resp.headers.get('content-type') || '').toLowerCase();

  const isHtmlFallback = ct.includes('text/html');
  const isDevServer404 =
    resp.status === 404 &&
    typeof window !== 'undefined' &&
    window.location.port === '4200';

  if (
    (isHtmlFallback || isDevServer404) &&
    isLocalDevHost() &&
    window.location.port !== '3000' &&
    window.location.port !== '9876'
  ) {
    return fetch(`${FALLBACK_API_ORIGIN}${path}`, opts);
  }

  return resp;
}

export async function parseApiJson<T>(resp: Response): Promise<T> {
  const text = await resp.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(getApiUnavailableMessage());
  }
}
