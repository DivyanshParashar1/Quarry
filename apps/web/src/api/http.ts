// The one transport for the Quarry API. Reads are plain GETs; every write carries `x-quarry: 1`
// (the server refuses state changes without it: CSRF guard).

export interface ErrorBody {
  error?: string;
  message?: string;
  issues?: string[];
  details?: string[];
  [extra: string]: unknown;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The parsed JSON error body, for endpoints that put detail beside the message (e.g. `conflicts`). */
    readonly body: ErrorBody = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function failure(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => ({}))) as ErrorBody;
  const detail = body.details?.length ? `: ${body.details.join('; ')}` : '';
  const message = body.message ?? body.issues?.join('; ') ?? res.statusText;
  return new ApiError(res.status, body.error ?? 'error', `${message}${detail}`, body);
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return json<T>(
    await fetch(path, { headers: { accept: 'application/json' }, ...(signal ? { signal } : {}) }),
  );
}

export type WriteMethod = 'POST' | 'PATCH' | 'PUT' | 'DELETE';

const writeHeaders = { accept: 'application/json', 'x-quarry': '1' } as const;

export async function send<T>(
  path: string,
  method: WriteMethod,
  body: unknown = {},
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { ...writeHeaders, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  return json<T>(res);
}

/** Multipart POST (file uploads). The browser sets the boundary header. */
export async function sendForm<T>(
  path: string,
  form: FormData,
  method: WriteMethod = 'POST',
): Promise<T> {
  return json<T>(await fetch(path, { method, headers: writeHeaders, body: form }));
}

export interface BinaryResponse {
  blob: Blob;
  headers: Headers;
}

/** POST that answers bytes (the live resume preview). Rejects with ApiError on a JSON error body. */
export async function sendForBlob(
  path: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<BinaryResponse> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { ...writeHeaders, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) throw await failure(res);
  return { blob: await res.blob(), headers: res.headers };
}

/** GET bytes. Used for PDFs so they can be shown inline from a blob URL whatever Content-Disposition says. */
export async function getBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  const res = await fetch(path, signal ? { signal } : {});
  if (!res.ok) throw await failure(res);
  return res.blob();
}

/** The endpoint is not built (404/501) or its backend is not configured (503): show a calm "not available yet". */
export function isUnavailable(err: unknown): boolean {
  return (
    err instanceof ApiError && (err.status === 404 || err.status === 501 || err.status === 503)
  );
}

export const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);
