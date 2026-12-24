// Settings come from the environment (or a local .env file). Nothing is stored
// in the code.

/** A setup problem the user can fix. Shown as one line, with no stack trace. */
export class SetupError extends Error {}

export interface ModelSpec {
  name: string;
  /** USD per million tokens. Unset means the cost is not tracked. */
  priceIn?: number;
  priceOut?: number;
}

export interface ModelServer {
  baseUrl: string;
  apiKey?: string;
  main: ModelSpec;
  backup?: ModelSpec;
}

export interface ApiAccess {
  baseUrl: string;
  apiKey: string;
}

type Env = Record<string, string | undefined>;

const value = (env: Env, name: string) => env[name]?.trim() || undefined;

/** Keys travel in a header, so plain http is allowed only on this machine. */
function safeUrl(name: string, raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SetupError(`${name} is not a web address: ${raw}`);
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new SetupError(`${name} must start with https://`);
  return raw.replace(/\/+$/, "");
}

export function apiAccess(env: Env): ApiAccess {
  const apiKey = value(env, "BLOOMWATCH_API_KEY");
  if (!apiKey) throw new SetupError("No API key. Set BLOOMWATCH_API_KEY to a key from your BloomWatch account (API plan). See README.md.");
  return { apiKey, baseUrl: safeUrl("BLOOMWATCH_BASE_URL", value(env, "BLOOMWATCH_BASE_URL") ?? "https://bloomwatch.co") };
}

function price(env: Env, name: string): number | undefined {
  const raw = value(env, name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new SetupError(`${name} must be a number.`);
  return n;
}

export function modelServer(env: Env): ModelServer {
  const baseUrl = value(env, "MODEL_BASE_URL");
  const main = value(env, "MODEL");
  if (!baseUrl || !main) throw new SetupError("No model. Set MODEL_BASE_URL and MODEL (and MODEL_API_KEY if the server needs one). See README.md.");
  const backup = value(env, "BACKUP_MODEL");
  return {
    baseUrl: safeUrl("MODEL_BASE_URL", baseUrl),
    apiKey: value(env, "MODEL_API_KEY"),
    main: { name: main, priceIn: price(env, "MODEL_PRICE_IN"), priceOut: price(env, "MODEL_PRICE_OUT") },
    backup: backup ? { name: backup, priceIn: price(env, "BACKUP_PRICE_IN"), priceOut: price(env, "BACKUP_PRICE_OUT") } : undefined,
  };
}
