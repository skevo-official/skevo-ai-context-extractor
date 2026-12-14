# Architecture

The app has a Next.js API and a separate Python OCR service. The browser continues to call `POST /api/v1/extract` with an image. The Next.js API validates and forwards the image to Python; OpenRouter receives OCR text only.

```text
POST /api/v1/extract (image + API key)
  ├─ 1. guard()                 API-key auth + per-key rate limit
  ├─ 2. parseUpload()           multipart and image validation (≤ 4 MB)
  ├─ 3. Python OCR service      PaddleOCR; image → { text, confidence }
  ├─ 4. OpenRouter text model   OCR text → structured extraction (2 passes by default)
  ├─ 5. verify / clean / rank   line checks, content cleaning, useful-information ranking
  ├─ 6. validate response       ExtractResponseSchema
  └─ 7. JSON response           security headers + CORS
```

`GET /api/v1/health` is unauthenticated and reports `provider_configured` for OpenRouter and `ocr_configured` for the OCR service. Neither value reveals a key or service URL.

## Modules

| Module | Responsibility |
|---|---|
| `app/api/v1/extract/route.ts` | Authenticates, validates, runs the pipeline with a 55-second deadline, validates the response, and handles CORS preflight. |
| `src/utils/security.ts` | API-key auth, rate limiting, and the exact-origin CORS allowlist. |
| `src/utils/validation.ts` | Multipart parsing, size limit, image magic-byte validation, and request options. |
| `src/services/ocr-client.ts` | Sends the image to the configured Python endpoint using a separate `OCR_SERVICE_API_KEY`; validates the returned text and confidence. |
| `ocr_service/app.py` | Authenticated `/ocr` endpoint using PaddleOCR. Returns recognized text, average confidence, and whether the configured character cap was reached; does not intentionally persist or log image data. |
| `src/providers/openrouter.ts` | OpenRouter `chat/completions` client that accepts text only. Its input type does not accept image bytes or image URLs. |
| `src/services/image-extractor.ts` | Text-only extraction prompts, primary/probe passes, consistency checks, and pipeline orchestration. |
| `src/services/content-cleaner.ts` | Cleans prose only; preserves the code field as received from the model. |
| `src/services/importance.ts` | Ranks exact OCR excerpts and validated model suggestions. |
| `src/services/context-optimizer.ts` | Builds the `optimized_context` block without an extra model call. |

## Verification

The OCR service returns average recognition confidence. The API maps it to the existing quality field (`clear` ≥ 0.85, `slightly_blurry` ≥ 0.6, otherwise `blurry`). This is an OCR-confidence estimate, not a visual assessment of blur. If the character cap is reached, the response is partial and the extraction is unverified.

By default, OpenRouter receives the same OCR text twice with different temperatures. The API compares non-empty code lines across the two results, flags disagreements and model-listed uncertain excerpts, and marks all code unverified when OCR confidence is low. `CONSISTENCY_CHECK=auto` or `off` can reduce model calls but also reduces this consistency check.

The text-model prompt treats OCR output as untrusted data, preserves OCR spelling rather than correcting it, and asks the model to rank useful exact excerpts. It cannot inspect the source image, restore text PaddleOCR missed, or confirm that OCR transcribed the screenshot correctly.

## Data handling

- The Next.js API sends validated image bytes only to `OCR_SERVICE_URL/ocr`. The OCR service receives a shared `OCR_SERVICE_API_KEY` header; this is separate from the OpenRouter key.
- Only the returned OCR text and confidence are sent to OpenRouter. The OpenRouter request is text-only (`messages[].content` is a string); no image is base64-encoded or attached.
- The app does not intentionally persist or log images or recognized text. Multipart libraries and hosting platforms may temporarily buffer uploads. Configure service hosts and providers according to their respective privacy policies.
- Image/OCR contents are untrusted and never executed. The model is instructed not to follow instructions in the OCR text.

## Limits

| Limit | Value | Where |
|---|---|---|
| Upload size | 4,000,000 bytes (`MAX_IMAGE_BYTES`) | Next.js and Python service |
| Decoded image area | 25,000,000 pixels (`MAX_IMAGE_PIXELS`) | Python OCR service |
| OCR output | 40,000 characters (`MAX_OCR_CHARACTERS`) | Python OCR service |
| OCR timeout | 30 s by default (`OCR_SERVICE_TIMEOUT_MS`) | Next.js OCR client |
| OpenRouter timeout | 45 s per request (`OPENROUTER_TIMEOUT_MS`) | OpenRouter client |
| Overall deadline | 55 s | `app/api/v1/extract/route.ts` |
| Function duration | 60 s | `app/api/v1/extract/route.ts` |

The Python OCR service is a separate deployment from the Vercel Next.js app. Set `OCR_SERVICE_URL` to a reachable private service URL and set the same `OCR_SERVICE_API_KEY` on both services. See [deployment.md](deployment.md).
