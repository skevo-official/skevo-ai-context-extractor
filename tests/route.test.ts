import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/v1/extract/route";
import { GET } from "../app/api/v1/health/route";
import { OPTIONS as OCR_OPTIONS, POST as OCR_POST } from "../app/ocr/route";
import { rateLimit, resetRateLimits } from "../src/utils/security";

vi.mock("../src/services/ocr", () => ({
  extractTextWithOcr: vi.fn(),
}));
import { extractTextWithOcr } from "../src/services/ocr";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function request(opts: { key?: string; header?: "bearer" | "x-api-key"; file?: Uint8Array | null; name?: string; type?: string; extra?: Record<string, string> } = {}) {
  const fd = new FormData();
  if (opts.file !== null) fd.set("file", new File([(opts.file ?? PNG) as BlobPart], opts.name ?? "s.png", { type: opts.type ?? "image/png" }));
  for (const [k, v] of Object.entries(opts.extra ?? {})) fd.set(k, v);
  const headers: Record<string, string> = {};
  if (opts.key) headers[opts.header === "x-api-key" ? "x-api-key" : "authorization"] = opts.header === "x-api-key" ? opts.key : `Bearer ${opts.key}`;
  return new Request("http://localhost/api/v1/extract", { method: "POST", body: fd, headers });
}
const modelSays = (obj: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    return new Response(JSON.stringify({ model: "m", choices: [{ message: { content: JSON.stringify(obj) }, finish_reason: "stop" }] }));
  }));

beforeEach(() => {
  process.env.API_KEYS = "good-key,other-key";
  vi.mocked(extractTextWithOcr).mockResolvedValue({ text: "hello", confidence: 0.95, truncated: false });
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.OPENROUTER_MODEL = "m";
  resetRateLimits();
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of ["API_KEYS", "OPENROUTER_API_KEY", "OPENROUTER_MODEL", "RATE_LIMIT_PER_MIN", "MAX_IMAGE_BYTES", "MAX_IMAGE_PIXELS", "MAX_OCR_CHARACTERS", "ALLOWED_ORIGINS"]) delete process.env[k];
});

describe("POST /ocr", () => {
  it("authenticates, extracts text locally and returns the OCR result", async () => {
    const r = await OCR_POST(request({ key: "good-key" }));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      success: true,
      text: "hello",
      confidence: 0.95,
      truncated: false,
    });
    expect(extractTextWithOcr).toHaveBeenCalledOnce();
  });

  it("rejects requests without an API key", async () => {
    const r = await OCR_POST(request());
    expect(r.status).toBe(401);
    expect((await r.json()).error.code).toBe("missing_api_key");
  });

  it("answers CORS preflight for the deployed Vercel origin", () => {
    const req = new Request("https://skevo-ai-context-extractor.vercel.app/ocr", {
      method: "OPTIONS",
      headers: { origin: "https://skevo-ai-context-extractor.vercel.app" },
    });
    const r = OCR_OPTIONS(req);
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://skevo-ai-context-extractor.vercel.app");
  });
});

describe("auth", () => {
  it("rejects a missing key (401)", async () => {
    const r = await POST(request());
    expect(r.status).toBe(401);
    expect((await r.json()).error.code).toBe("missing_api_key");
  });
  it("rejects an invalid key (401)", async () => {
    const r = await POST(request({ key: "nope" }));
    expect(r.status).toBe(401);
    expect((await r.json()).error.code).toBe("invalid_api_key");
  });
  it("fails closed if no keys are configured (503)", async () => {
    delete process.env.API_KEYS;
    expect((await POST(request({ key: "anything" }))).status).toBe(503);
  });
  it("accepts Bearer and x-api-key", async () => {
    modelSays({ text: "hello" });
    expect((await POST(request({ key: "good-key" }))).status).toBe(200);
    expect((await POST(request({ key: "other-key", header: "x-api-key" }))).status).toBe(200);
  });
});

describe("validation through the route", () => {
  it("empty input -> 400", async () => {
    const r = await POST(request({ key: "good-key", file: null }));
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe("missing_file");
  });
  it("zero-byte file -> 400", async () => {
    expect((await POST(request({ key: "good-key", file: new Uint8Array() }))).status).toBe(400);
  });
  it("invalid format (text disguised as png) -> 415", async () => {
    const r = await POST(request({ key: "good-key", file: new TextEncoder().encode("<?php echo 1; ?>"), name: "x.png" }));
    expect(r.status).toBe(415);
  });
  it("GIF is rejected -> 415", async () => {
    expect((await POST(request({ key: "good-key", file: new TextEncoder().encode("GIF89a....") }))).status).toBe(415);
  });
  it("oversize -> 413", async () => {
    process.env.MAX_IMAGE_BYTES = "5";
    expect((await POST(request({ key: "good-key" }))).status).toBe(413);
  });
  it("invalid context_mode -> 400", async () => {
    expect((await POST(request({ key: "good-key", extra: { context_mode: "weird" } }))).status).toBe(400);
  });
});

describe("provider failures through the route", () => {
  it("OpenRouter 500 -> 502 with no provider details", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("internal secret stack", { status: 500 })));
    const r = await POST(request({ key: "good-key" }));
    expect(r.status).toBe(502);
    expect(JSON.stringify(await r.json())).not.toContain("secret");
  });
  it("OpenRouter 429 -> 429", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 429 })));
    expect((await POST(request({ key: "good-key" }))).status).toBe(429);
  });
  it("malformed model response -> 502", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>", { status: 200 })));
    expect((await POST(request({ key: "good-key" }))).status).toBe(502);
  });
  it("provider not configured -> 503", async () => {
    delete process.env.OPENROUTER_API_KEY;
    expect((await POST(request({ key: "good-key" }))).status).toBe(503);
  });
});

describe("rate limiting", () => {
  it("blocks after the per-minute limit with Retry-After", async () => {
    process.env.RATE_LIMIT_PER_MIN = "2";
    modelSays({ text: "x" });
    expect((await POST(request({ key: "good-key" }))).status).toBe(200);
    expect((await POST(request({ key: "good-key" }))).status).toBe(200);
    const r = await POST(request({ key: "good-key" }));
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBeTruthy();
  });
  it("window resets over time", () => {
    rateLimit("a", 1, 0);
    expect(() => rateLimit("a", 1, 1000)).toThrow();
    expect(() => rateLimit("a", 1, 61_000)).not.toThrow();
  });
  it("throttles repeated bad keys", async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await POST(request({ key: "bad" }))).status;
    expect(last).toBe(429);
  });
});

describe("response hygiene", () => {
  it.each(["http://localhost:3000", "https://www.skevo.in", "https://skevo-ai-context-extractor.vercel.app"])("allows CORS for %s by default", async (origin) => {
    delete process.env.ALLOWED_ORIGINS;
    modelSays({ text: "x" });
    const req = request({ key: "good-key" });
    req.headers.set("origin", origin);
    const r = await POST(req);
    expect(r.headers.get("access-control-allow-origin")).toBe(origin);
  });

  it("sets security headers, request id and CORS only for allowed origins", async () => {
    process.env.ALLOWED_ORIGINS = "https://site.example";
    modelSays({ text: "x" });
    const req = request({ key: "good-key" });
    req.headers.set("origin", "https://site.example");
    const r = await POST(req);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-request-id")).toBe((await r.json()).request_id);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://site.example");
    const other = request({ key: "good-key" });
    other.headers.set("origin", "https://evil.example");
    expect((await POST(other)).headers.get("access-control-allow-origin")).toBeNull();
  });
  it("health works without auth", async () => {
    const r = GET();
    expect(await r.json()).toMatchObject({ status: "ok", ocr_configured: true });
  });
});
