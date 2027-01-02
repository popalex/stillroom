export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const result = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    headers: {
      'x-vault-request': '1',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!result.ok) {
    const error = await result.json().catch(() => ({}));
    throw new ApiError(result.status, error.error || 'The request failed.');
  }
  return result.json() as Promise<T>;
}
const RETRY_AFTER = [400, 800, 1600];
export async function uploadObject(
  id: string,
  data: Uint8Array,
  signal: AbortSignal,
  wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`/api/objects/${id}`, {
      method: 'PUT',
      credentials: 'same-origin',
      signal,
      headers: { 'Content-Type': 'application/octet-stream', 'x-vault-request': '1' },
      body: new Uint8Array(data),
    });
    if (response.ok) return;
    // A proxy in front of the server can answer with a page instead of JSON.
    const body = await response.json().catch(() => ({}));
    const error = new ApiError(
      response.status,
      body?.error || `Upload failed. The server answered with status ${response.status}.`,
    );
    // The server caps simultaneous uploads. Another tab, or a slow lane, can put
    // us over it; waiting is the whole remedy.
    if (error.status !== 429 || attempt >= RETRY_AFTER.length) throw error;
    await wait(RETRY_AFTER[attempt]);
    signal.throwIfAborted();
  }
}
export async function fetchObject(
  id: string,
  signal: AbortSignal,
  priority: RequestPriority = 'auto',
) {
  const response = await fetch(`/api/objects/${id}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    priority,
  });
  if (!response.ok)
    throw new ApiError(
      response.status,
      'Could not load this image. Sign in again if your session expired.',
    );
  return new Uint8Array(await response.arrayBuffer());
}
