# Architecture

The app is a single Next.js service. The browser can call `POST /api/v1/extract` with a screenshot; Tesseract.js extracts text in the Node.js runtime, then OpenRouter receives only that text.

```text
POST /api/v1/extract (image + API key)
  ├─ 1. guard()                 API-key auth + per-key rate limit
  ├─ 2. parseUpload()           multipart and image validation (≤ 4 MB)
  ├─ 3. Tesseract.js OCR        image → { text, confidence }
  ├─ 4. OpenRouter text model   OCR text → structured extraction (2 passes by default)
  ├─ 5. verify / clean / rank   line checks, content cleaning, useful-information ranking
  ├─ 6. validate response       ExtractResponseSchema
  └─ 7. JSON response           security headers + CORS
```

`POST /ocr` exposes the same in-process OCR helper directly and returns recognized text without calling OpenRouter. Both POST endpoints use the configured `API_KEYS`, request limits, and CORS policy. `GET /api/v1/health` is unauthenticated; `ocr_configured` is true because the OCR engine and English model are bundled with the app.

## Modules

| Module | Responsibility |
|---|---|
| `app/ocr/route.ts` | Authenticated direct OCR endpoint; handles CORS and request IDs. |
| `app/api/v1/extract/route.ts` | Authenticates, validates, runs the extraction pipeline with a deadline, validates the response, and handles CORS preflight. |
| `src/utils/security.ts` | API-key auth, rate limiting, and exact-origin CORS allowlist. |
| `src/utils/validation.ts` | Multipart parsing, upload-size limit, image magic-byte validation, and request options. |
| `src/services/ocr.ts` | Reuses a Node Tesseract.js worker with the bundled English model; checks decoded image pixels and caps OCR text. |
| `src/providers/openrouter.ts` | OpenRouter `chat/completions` client that accepts text only. Its input type does not accept image bytes or image URLs. |
| `src/services/image-extractor.ts` | Text-only extraction prompts, primary/probe passes, consistency checks, and pipeline orchestration. |
| `src/services/content-cleaner.ts` | Cleans prose only; preserves the code field as received from the model. |
| `src/services/importance.ts` | Ranks exact OCR excerpts and validated model suggestions. |
| `src/services/context-optimizer.ts` | Builds the `optimized_context` block without an extra model call. |

## Verification

Tesseract returns recognition confidence on a 0–100 scale; the helper normalizes it to 0–1 and the API maps it to the existing quality field (`clear` ≥ 0.85, `slightly_blurry` ≥ 0.6, otherwise `blurry`). This is an OCR-confidence estimate, not a visual assessment of blur. If the character cap is reached, the response is partial and the extraction is unverified.

By default, OpenRouter receives the same OCR text twice with different temperatures. The API compares non-empty code lines across the two results, flags disagreements and model-listed uncertain excerpts, and marks all code unverified when OCR confidence is low. `CONSISTENCY_CHECK=auto` or `off` can reduce model calls but also reduces this consistency check.

The text-model prompt treats OCR output as untrusted data, preserves OCR spelling rather than correcting it, and asks the model to rank useful exact excerpts. It cannot inspect the source image, restore text Tesseract missed, or confirm that OCR transcribed the screenshot correctly.

## Data handling

- The image stays within the Next.js OCR route/helper; no separate OCR service is contacted.
- Only OCR text and confidence are sent to OpenRouter. The OpenRouter request is text-only (`messages[].content` is a string); no image is base64-encoded or attached.
- The app does not intentionally persist or log images or recognized text. The OCR worker and hosting platform may temporarily buffer image data. Vercel's traced function includes Tesseract.js, its core and the bundled English model.
- Image/OCR contents are untrusted and never executed. The model is instructed not to follow instructions in the OCR text.

## Limits

| Limit | Value | Where |
|---|---|---|
| Upload size | 4,000,000 bytes (`MAX_IMAGE_BYTES`) | Next.js request validation |
| Decoded image area | 25,000,000 pixels (`MAX_IMAGE_PIXELS`) | In-process OCR helper |
| OCR output | 40,000 characters (`MAX_OCR_CHARACTERS`) | In-process OCR helper |
| OpenRouter timeout | 45 s per request (`OPENROUTER_TIMEOUT_MS`) | OpenRouter client |
| Overall deadline | 55 s | `app/api/v1/extract/route.ts` |
| Function duration | 60 s | OCR and extraction routes |

See [deployment.md](deployment.md) for Vercel deployment and verification steps.
