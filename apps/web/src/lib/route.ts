import { useSyncExternalStore } from 'react';

// Hash routing without a dependency: `#/jobs?id=abc` -> path `/jobs`, query `id=abc`.

export interface Route {
  path: string;
  query: URLSearchParams;
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '');
  const [pathPart = '', search = ''] = raw.split('?', 2);
  const trimmed = pathPart.replace(/\/+$/, '');
  return {
    path: trimmed.startsWith('/') ? trimmed : `/${trimmed}`,
    query: new URLSearchParams(search),
  };
}

export type QueryValues = Record<string, string | null | undefined>;

/** `#/path?a=1`; empty or missing values are left out so URLs stay short. */
export function buildHash(path: string, query: QueryValues = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  const search = params.toString();
  return `#${path}${search ? `?${search}` : ''}`;
}

/** True when `path` is `base` or sits below it (`/jobs/sources` is under `/jobs`). */
export function isUnder(path: string, base: string): boolean {
  if (base === '/') return path === '/';
  return path === base || path.startsWith(`${base}/`);
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

const snapshot = (): string => window.location.hash;

/** The current route; re-renders on every hash change. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, snapshot);
  return parseHash(hash);
}

export function navigate(path: string, query?: QueryValues): void {
  window.location.hash = buildHash(path, query);
}

/** Change only the query of the current page (replaces history so Back is not flooded). */
export function setQuery(path: string, query: QueryValues): void {
  window.history.replaceState(null, '', buildHash(path, query));
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}
