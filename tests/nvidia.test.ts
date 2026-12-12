import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callNvidiaVision } from "../src/providers/nvidia";
import { ApiError } from "../src/utils/validation";

const req = {
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]),
  mime: "image/png",
  system: "sys",
  prompt: "extract",
};

function mockFetch(res: Response | Error) {
  const fn = vi.fn(async () => {
    if (res instanceof Error) throw res;
    return res;
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}
const ok = (content: unknown, finish = "stop") =>
  new Response(JSON.stringify({ model: "m", choices: [{ message: { content }, finish_reason: finish }] }), { status: 200 });

async function code(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e instanceof ApiError ? e.code : "other";
  }
  return "none";
}

beforeEach(() => {
  process.env.NVIDIA_API_KEY = "test-key";
  process.env.NVIDIA_MODEL = "test/model";
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.NVIDIA_API_KEY;
  delete process.env.NVIDIA_MODEL;
});

describe("callNvidiaVision", () => {
  it("sends a base64 image with auth and returns content", async () => {
    const f = mockFetch(ok("hello"));
    const r = await callNvidiaVision(req);
    expect(r).toEqual({ content: "hello", model: "m", truncated: false });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://integrate.api.nvidia.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("test/model");
    expect(body.messages[1].content[1].image_url.url).toMatch(/^data:image\/png;base64,/);
    expect(body.reasoning_effort).toBe("none");
  });
  it("uses OpenRouter, its default vision model and its reasoning field when OPENROUTER_API_KEY is set", async () => {
    process.env.OPENROUTER_API_KEY = "or-key";
    delete process.env.NVIDIA_MODEL;
    const f = mockFetch(ok("hi"));
    try {
      await callNvidiaVision(req);
      const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
      const body = JSON.parse(init.body as string);
      expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer or-key");
      expect(body.model).toBe("nvidia/nemotron-3.5-super-vl:free");
      expect(body.reasoning).toEqual({ effort: "none" });
      expect(body.reasoning_effort).toBeUndefined();
    } finally {
      delete process.env.OPENROUTER_API_KEY;
    }
  });
  it("maps 402 to quota exhausted", async () => {
    mockFetch(new Response("{}", { status: 402 }));
    expect(await code(callNvidiaVision(req))).toBe("provider_quota_exhausted");
  });
  it("flags truncated output", async () => {
    mockFetch(ok("partial", "length"));
    expect((await callNvidiaVision(req)).truncated).toBe(true);
  });
  it("fails when not configured", async () => {
    delete process.env.NVIDIA_API_KEY;
    expect(await code(callNvidiaVision(req))).toBe("provider_not_configured");
  });
  it.each([
    [429, "provider_rate_limited"],
    [401, "provider_auth_failed"],
    [422, "provider_rejected_input"],
    [500, "provider_error"],
  ])("maps HTTP %i to %s", async (status, c) => {
    mockFetch(new Response("secret details", { status }));
    expect(await code(callNvidiaVision(req))).toBe(c);
  });
  it("retries once on a transient 502 and succeeds", async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response("bad gateway", { status: 502 })).mockResolvedValueOnce(ok("recovered"));
    vi.stubGlobal("fetch", f);
    expect((await callNvidiaVision(req)).content).toBe("recovered");
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("gives up after one retry", async () => {
    const f = vi.fn(async () => new Response("x", { status: 503 }));
    vi.stubGlobal("fetch", f);
    expect(await code(callNvidiaVision(req))).toBe("provider_error");
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("does not retry client errors", async () => {
    const f = vi.fn(async () => new Response("x", { status: 429 }));
    vi.stubGlobal("fetch", f);
    await code(callNvidiaVision(req));
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("maps timeout to 504", async () => {
    mockFetch(Object.assign(new Error("t"), { name: "TimeoutError" }));
    expect(await code(callNvidiaVision(req))).toBe("provider_timeout");
  });
  it("maps network failure", async () => {
    mockFetch(new TypeError("fetch failed"));
    expect(await code(callNvidiaVision(req))).toBe("provider_unreachable");
  });
  it.each([["empty content", ok("")], ["null content", ok(null)], ["invalid json", new Response("<html>", { status: 200 })], ["no choices", new Response(JSON.stringify({ choices: [] }), { status: 200 })]])(
    "rejects malformed response: %s",
    async (_n, res) => {
      mockFetch(res as Response);
      expect(await code(callNvidiaVision(req))).toBe("provider_bad_response");
    },
  );
});
