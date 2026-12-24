import { SetupError, type ApiAccess } from "./config";

// The only door to BloomWatch data: GET requests to /api/v1 with your key.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export type Params = Record<string, string | number | boolean | undefined>;
export type ApiGet = (path: string, params?: Params) => Promise<unknown>;

const TIMEOUT_MS = 20_000;

export function apiClient(access: ApiAccess, fetcher: typeof fetch = fetch): ApiGet {
  return async (path, params = {}) => {
    const url = new URL(`${access.baseUrl}/api/v1${path}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
    const res = await fetcher(url, { headers: { authorization: `Bearer ${access.apiKey}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    if (!res.ok) throw new ApiError(res.status, typeof body?.error === "string" ? body.error : `HTTP ${res.status}`);
    if (body === null) throw new ApiError(res.status, "The API answered with something other than JSON.");
    return body;
  };
}

/** Checks the key before any model call is paid for. The status route returns no rows. */
export async function checkKey(get: ApiGet): Promise<void> {
  try {
    await get("/status");
  } catch (err) {
    if (err instanceof ApiError) throw new SetupError(`BloomWatch refused the request: ${err.message}`);
    throw new SetupError(`Could not reach BloomWatch: ${err instanceof Error ? err.message : String(err)}`);
  }
}
