import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { imageSize } from "image-size";
import englishData from "@tesseract.js-data/eng";
import Tesseract from "tesseract.js";
import { ApiError } from "../utils/validation";

export interface OcrResult {
  text: string;
  confidence: number;
  truncated: boolean;
}

const DEFAULT_MAX_IMAGE_PIXELS = 25_000_000;
const DEFAULT_MAX_OCR_CHARACTERS = 40_000;
const cachePath = join(tmpdir(), "skevo-tesseract-cache");

type OcrWorker = Awaited<ReturnType<typeof Tesseract.createWorker>>;
let workerPromise: Promise<OcrWorker> | null = null;

function positiveLimit(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getWorker(): Promise<OcrWorker> {
  if (!workerPromise) {
    mkdirSync(cachePath, { recursive: true });
    workerPromise = Tesseract.createWorker("eng", Tesseract.OEM.LSTM_ONLY, {
      langPath: englishData.langPath,
      cachePath,
    }).catch((error: unknown) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

function recognizeWithSignal(
  worker: OcrWorker,
  image: Buffer,
  signal?: AbortSignal,
): ReturnType<OcrWorker["recognize"]> {
  if (!signal) return worker.recognize(image);
  signal.throwIfAborted();

  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => {
      cleanup();
      reject(signal.reason ?? new DOMException("OCR request aborted.", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
      return;
    }
    Promise.resolve()
      .then(() => {
        if (signal.aborted) throw signal.reason;
        return worker.recognize(image);
      })
      .then(
        (result) => {
          cleanup();
          resolve(result);
        },
        (error: unknown) => {
          cleanup();
          reject(error);
        },
      );
  });
}

export async function extractTextWithOcr(
  upload: { bytes: Uint8Array; mime: string },
  signal?: AbortSignal,
): Promise<OcrResult> {
  const image = Buffer.from(upload.bytes);
  let dimensions: ReturnType<typeof imageSize>;
  try {
    dimensions = imageSize(image);
  } catch {
    throw new ApiError(415, "unsupported_image_type", "The uploaded file is not a valid PNG, JPEG, or WEBP image.");
  }

  if (dimensions.width * dimensions.height > positiveLimit(process.env.MAX_IMAGE_PIXELS, DEFAULT_MAX_IMAGE_PIXELS))
    throw new ApiError(413, "image_dimensions_too_large", "Image dimensions exceed the allowed limit.");

  let text: string;
  let rawConfidence: number;
  try {
    const worker = await getWorker();
    const result = await recognizeWithSignal(worker, image, signal);
    text = result.data.text.replace(/\r\n?/g, "\n");
    rawConfidence = result.data.confidence;
  } catch (error) {
    if (signal?.aborted) throw signal.reason ?? error;
    console.error(`[ocr] recognition failed: ${error instanceof Error ? error.name : "unknown"}`);
    throw new ApiError(500, "ocr_processing_failed", "OCR processing failed.");
  }

  if (!text.trim()) throw new ApiError(422, "no_content_extracted", "No readable text was found in the image.");

  const maxCharacters = positiveLimit(process.env.MAX_OCR_CHARACTERS, DEFAULT_MAX_OCR_CHARACTERS);
  const truncated = text.length > maxCharacters;
  const confidence = Number.isFinite(rawConfidence) ? Math.max(0, Math.min(1, rawConfidence / 100)) : 0;
  return { text: text.slice(0, maxCharacters), confidence, truncated };
}
