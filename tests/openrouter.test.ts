import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callOpenRouterText } from "../src/providers/openrouter";
import { ApiError } from "../src/utils/validation";

const request = { system: "system instructions", prompt: "OCR text: print('hello')" };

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

async function errorCode(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error instanceof ApiError ? error.code : "other";
  }
  return "none";
}

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = "or-key";
  process.env.OPENROUTER_MODEL = "test/model";
});
afterEach(() => vi.unstubAllGlobals());

describe("callOpenRouterText", () => {
  it("sends OCR text only with OpenRouter auth", async () => {
    const fetchMock = mockFetch(ok("hello"));
    const result = await callOpenRouterText(request);
    expect(result).toEqual({ content: "hello", model: "m", truncated: false });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer or-key");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("test/model");
    expect(body.messages[1].content).toBe(request.prompt);
    expect(JSON.stringify(body)).not.toContain("image_url");
    expect(JSON.stringify(body)).not.toContain("base64");
  });
  it("uses the default model when no model is configured", async () => {
    delete process.env.OPENROUTER_MODEL;
    const fetchMock = mockFetch(ok("hi"));
    await callOpenRouterText(request);
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.model).toBe("nvidia/nemotron-3.5-super-vl:free");
  });
  it("maps 402 to quota exhausted", async () => {
    mockFetch(new Response("{}", { status: 402 }));
    expect(await errorCode(callOpenRouterText(request))).toBe("provider_quota_exhausted");
  });
  it("flags truncated output", async () => {
    mockFetch(ok("partial", "length"));
    expect((await callOpenRouterText(request)).truncated).toBe(true);
  });
  it("fails when the OpenRouter key is not configured", async () => {
    delete process.env.OPENROUTER_API_KEY;
    expect(await errorCode(callOpenRouterText(request))).toBe("provider_not_configured");
  });
  it.each([
    [429, "provider_rate_limited"],
    [401, "provider_auth_failed"],
    [422, "provider_rejected_input"],
    [500, "provider_error"],
  ])("maps HTTP %i to %s", async (status, code) => {
    mockFetch(new Response("secret details", { status }));
    expect(await errorCode(callOpenRouterText(request))).toBe(code);
  });
  it("retries once on a transient 502 and succeeds", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("bad gateway", { status: 502 })).mockResolvedValueOnce(ok("recovered"));
    vi.stubGlobal("fetch", fetchMock);
    expect((await callOpenRouterText(request)).content).toBe("recovered");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("gives up after one retry", async () => {
    const fetchMock = vi.fn(async () => new Response("x", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await errorCode(callOpenRouterText(request))).toBe("provider_error");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("does not retry client errors", async () => {
    const fetchMock = vi.fn(async () => new Response("x", { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);
    await errorCode(callOpenRouterText(request));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("maps timeout to 504", async () => {
    mockFetch(Object.assign(new Error("timeout"), { name: "TimeoutError" }));
    expect(await errorCode(callOpenRouterText(request))).toBe("provider_timeout");
  });
  it("maps network failure", async () => {
    mockFetch(new TypeError("fetch failed"));
    expect(await errorCode(callOpenRouterText(request))).toBe("provider_unreachable");
  });
  it.each([
    ["empty content", ok("")],
    ["null content", ok(null)],
    ["invalid json", new Response("<html>", { status: 200 })],
    ["no choices", new Response(JSON.stringify({ choices: [] }), { status: 200 })],
  ])("rejects malformed response: %s", async (_name, response) => {
    mockFetch(response as Response);
    expect(await errorCode(callOpenRouterText(request))).toBe("provider_bad_response");
  });
});
