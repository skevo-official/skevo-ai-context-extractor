import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractTextWithOcr } from "../src/services/ocr-client";

const upload = { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mime: "image/png" };

beforeEach(() => {
  process.env.OCR_SERVICE_URL = "https://ocr.example.test/";
  process.env.OCR_SERVICE_API_KEY = "ocr-secret";
});
afterEach(() => vi.unstubAllGlobals());

describe("extractTextWithOcr", () => {
  it("sends the image only to the authenticated Python OCR endpoint", async () => {
    const fetchMock = vi.fn(async () => Response.json({ text: "recognized text", confidence: 0.93 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(extractTextWithOcr(upload)).resolves.toEqual({ text: "recognized text", confidence: 0.93, truncated: false });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ocr.example.test/ocr");
    expect((init.headers as Record<string, string>)["x-ocr-api-key"]).toBe("ocr-secret");
    expect(init.body).toBeInstanceOf(FormData);
  });

  it("fails closed when the OCR service or its separate key is not configured", async () => {
    delete process.env.OCR_SERVICE_API_KEY;
    await expect(extractTextWithOcr(upload)).rejects.toMatchObject({ code: "ocr_not_configured", status: 503 });
  });
});
