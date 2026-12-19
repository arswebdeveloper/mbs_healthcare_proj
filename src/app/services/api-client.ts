const FALLBACK_API_ORIGIN = 'http://localhost:3000';

/**
 * Calls `/api/...` through Angular dev proxy, and automatically falls back to
 * `http://localhost:3000/api/...` if `ng serve` was started without proxyConfig
 * and returned HTML (`<!doctype html>`) or 404.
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
    typeof window !== 'undefined' &&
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
    throw new Error(
      'MBS API server is not reachable. Start the backend with "npm start" or "npm run server".'
    );
  }
}
