import { createHash, timingSafeEqual } from "node:crypto";
import { ApiError } from "./validation";

const sha = (s: string) => createHash("sha256").update(s).digest();

/** Valid keys come from API_KEYS (comma separated). */
function configuredKeys(): string[] {
  return (process.env.API_KEYS ?? "").split(",").map((k) => k.trim()).filter(Boolean);
}

export function extractApiKey(req: Request): string | null {
  const auth = req.headers.get("authorization");
  const m = auth?.match(/^Bearer\s+(.+)$/i);
  return (m?.[1] ?? req.headers.get("x-api-key"))?.trim() || null;
}

/** Returns a stable, non-reversible id for the key (used for rate limiting and logs). Throws ApiError if invalid. */
export function authenticate(req: Request): string {
  const keys = configuredKeys();
  if (keys.length === 0) throw new ApiError(503, "auth_not_configured", "Server API keys are not configured.");
  const given = extractApiKey(req);
  if (!given) throw new ApiError(401, "missing_api_key", "Provide an API key via 'Authorization: Bearer <key>' or 'x-api-key'.");
  const g = sha(given);
  // Compare against every key (no early exit) in constant time.
  let ok = false;
  for (const k of keys) ok = timingSafeEqual(g, sha(k)) || ok;
  if (!ok) throw new ApiError(401, "invalid_api_key", "Invalid API key.");
  return g.toString("hex").slice(0, 16);
}

// ---- Rate limiting -------------------------------------------------------
// Fixed window, in memory. On Vercel each warm instance has its own counter, so this is a
// best-effort guard against bursts, not a hard global quota. Use Upstash/Vercel KV for a strict one.
const windows = new Map<string, { start: number; count: number }>();
const WINDOW_MS = 60_000;

export function rateLimit(id: string, limit: number, now = Date.now()): void {
  if (windows.size > 5000) for (const [k, w] of windows) if (now - w.start >= WINDOW_MS) windows.delete(k);
  const w = windows.get(id);
  if (!w || now - w.start >= WINDOW_MS) {
    windows.set(id, { start: now, count: 1 });
    return;
  }
  if (++w.count > limit) {
    const retry = Math.ceil((WINDOW_MS - (now - w.start)) / 1000);
    throw new ApiError(429, "rate_limited", `Too many requests. Retry in ${retry}s.`, { "Retry-After": String(retry) });
  }
}

export const rateLimitPerMinute = () => Number(process.env.RATE_LIMIT_PER_MIN) || 20;
const FAILED_AUTH_LIMIT = 10;

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
}

export function resetRateLimits() {
  windows.clear();
}

/** Auth + rate limits. Failed auth is throttled per IP to slow key guessing. */
export function guard(req: Request): string {
  let keyId: string;
  try {
    keyId = authenticate(req);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) rateLimit(`bad:${clientIp(req)}`, FAILED_AUTH_LIMIT);
    throw e;
  }
  rateLimit(`key:${keyId}`, rateLimitPerMinute());
  return keyId;
}

// ---- CORS ---------------------------------------------------------------
const DEFAULT_ALLOWED_ORIGINS = [
  "http://localhost:3000",
  "https://www.skevo.in",
  "https://skevo-ai-context-extractor.vercel.app",
];

export function corsHeaders(req: Request): Record<string, string> {
  const allowed = [
    ...DEFAULT_ALLOWED_ORIGINS,
    ...(process.env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  ];
  const origin = req.headers.get("origin");
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, x-api-key, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}
