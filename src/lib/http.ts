/** Longer than the backend's own upstream timeouts, short enough that a
 * stalled 3G connection doesn't look like a frozen app. */
const REQUEST_TIMEOUT_MS = 45_000;

/**
 * fetch with a time limit that covers the whole response, not just its
 * headers. AbortController rather than AbortSignal.timeout: older Android
 * WebViews and Safari 15 lack the latter.
 */
export async function fetchJson(
  url: string,
  init: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<{ status: number; ok: boolean; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      // Non-JSON body (a proxy's HTML error page): callers use the status.
    }
    return { status: res.status, ok: res.ok, body };
  } finally {
    clearTimeout(timer);
  }
}

/** The backend answers errors with { error, code }. */
export function errorFields(body: unknown): { error?: string; code?: string } {
  if (typeof body !== "object" || body === null) return {};
  const { error, code } = body as Record<string, unknown>;
  return {
    error: typeof error === "string" ? error : undefined,
    code: typeof code === "string" ? code : undefined,
  };
}

/** For SDK calls that have no time limit of their own. Errors with "timed
 * out", which errorText turns into a plain sentence. */
export async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Request timed out")), ms);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}
