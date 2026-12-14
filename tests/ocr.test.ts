import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { worker, createWorker } = vi.hoisted(() => {
  const worker = {
    recognize: vi.fn(),
    terminate: vi.fn(),
  };
  return { worker, createWorker: vi.fn(async () => worker) };
});

vi.mock("tesseract.js", () => ({
  default: {
    OEM: { LSTM_ONLY: 1 },
    createWorker,
  },
}));
vi.mock("@tesseract.js-data/eng", () => ({
  default: { langPath: "/mock/english-data" },
}));

import { extractTextWithOcr } from "../src/services/ocr";

const image = new Uint8Array(readFileSync("eval/fixtures/images/clear.png"));

beforeEach(() => {
  worker.recognize.mockReset().mockResolvedValue({ data: { text: "def run():\n    return 1\n", confidence: 93 } });
  createWorker.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("extractTextWithOcr", () => {
  it("uses the bundled English model and preserves text indentation", async () => {
    await expect(extractTextWithOcr({ bytes: image, mime: "image/png" })).resolves.toEqual({
      text: "def run():\n    return 1\n",
      confidence: 0.93,
      truncated: false,
    });
    expect(createWorker).toHaveBeenCalledWith(
      "eng",
      1,
      expect.objectContaining({ langPath: "/mock/english-data", cachePath: expect.stringContaining("skevo-tesseract-cache") }),
    );
  });

  it("rejects images exceeding the configured pixel limit before OCR", async () => {
    process.env.MAX_IMAGE_PIXELS = "1";
    await expect(extractTextWithOcr({ bytes: image, mime: "image/png" })).rejects.toMatchObject({
      status: 413,
      code: "image_dimensions_too_large",
    });
    expect(worker.recognize).not.toHaveBeenCalled();
  });

  it("rejects corrupt image bytes", async () => {
    await expect(extractTextWithOcr({ bytes: new Uint8Array([1, 2, 3]), mime: "image/png" })).rejects.toMatchObject({
      status: 415,
      code: "unsupported_image_type",
    });
  });

  it("returns an explicit error when no text is recognized", async () => {
    worker.recognize.mockResolvedValueOnce({ data: { text: " \n ", confidence: 0 } });
    await expect(extractTextWithOcr({ bytes: image, mime: "image/png" })).rejects.toMatchObject({
      status: 422,
      code: "no_content_extracted",
    });
  });

  it("propagates a request deadline abort", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("Request timed out.", "TimeoutError"));
    await expect(extractTextWithOcr({ bytes: image, mime: "image/png" }, controller.signal)).rejects.toMatchObject({
      name: "TimeoutError",
    });
    expect(worker.recognize).not.toHaveBeenCalled();
  });

  it("caps extracted text and reports truncation", async () => {
    process.env.MAX_OCR_CHARACTERS = "5";
    worker.recognize.mockResolvedValueOnce({ data: { text: "abcdef", confidence: 100 } });
    await expect(extractTextWithOcr({ bytes: image, mime: "image/png" })).resolves.toEqual({
      text: "abcde",
      confidence: 1,
      truncated: true,
    });
  });
});
