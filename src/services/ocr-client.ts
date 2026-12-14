import { z } from "zod";
import { ApiError } from "../utils/validation";

const OcrResponseSchema = z.object({
  text: z.string(),
  confidence: z.number().min(0).max(1),
  truncated: z.boolean().default(false),
});

export interface OcrResult {
  text: string;
  confidence: number;
  truncated: boolean;
}

export async function extractTextWithOcr(
  upload: { bytes: Uint8Array; mime: string },
  signal?: AbortSignal,
): Promise<OcrResult> {
  const serviceUrl = process.env.OCR_SERVICE_URL?.trim().replace(/\/+$/, "");
  const serviceKey = process.env.OCR_SERVICE_API_KEY?.trim();
  if (!serviceUrl || !serviceKey)
    throw new ApiError(503, "ocr_not_configured", "The Python OCR service is not configured on the server.");

  const form = new FormData();
  form.append("file", new Blob([Buffer.from(upload.bytes)], { type: upload.mime }), "image");
  const timeout = AbortSignal.timeout(Number(process.env.OCR_SERVICE_TIMEOUT_MS) || 30_000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let response: Response;
  try {
    response = await fetch(`${serviceUrl}/ocr`, {
      method: "POST",
      headers: { "x-ocr-api-key": serviceKey },
      body: form,
      signal: requestSignal,
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"))
      throw new ApiError(504, "ocr_timeout", "The OCR service took too long to respond.");
    throw new ApiError(502, "ocr_unreachable", "Could not reach the Python OCR service.");
  }

  if (response.status === 413) throw new ApiError(413, "ocr_input_too_large", "The OCR service rejected this image because its size or dimensions are too large.");
  if (response.status === 415) throw new ApiError(415, "unsupported_image_type", "The OCR service does not support this image type.");
  if (response.status === 422) throw new ApiError(422, "no_content_extracted", "No readable text was found in the image.");
  if (response.status === 401 || response.status === 403)
    throw new ApiError(502, "ocr_auth_failed", "The Python OCR service rejected its server credentials.");
  if (!response.ok) throw new ApiError(502, "ocr_error", `The Python OCR service returned HTTP ${response.status}.`);

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new ApiError(502, "ocr_bad_response", "The Python OCR service returned invalid JSON.");
  }
  const parsed = OcrResponseSchema.safeParse(json);
  if (!parsed.success) throw new ApiError(502, "ocr_bad_response", "The Python OCR service returned an invalid response.");
  if (!parsed.data.text.trim()) throw new ApiError(422, "no_content_extracted", "No readable text was found in the image.");
  return parsed.data;
}
