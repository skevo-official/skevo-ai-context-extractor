# Environment variables

The Next.js app reads its variables at request time. Keep all keys server-side; never use a `NEXT_PUBLIC_` prefix. OCR runs in-process with the bundled Tesseract.js English model, so no OCR service URL, OCR service key, or OCR CORS configuration is required.

## Required

| Variable | Example | Used by | Notes |
|---|---|---|---|
| `API_KEYS` | `k1-long-random,k2-long-random` | Next.js | Keys accepted by `POST /ocr` and `POST /api/v1/extract`. If unset, requests fail closed with `503 auth_not_configured`. |
| `OPENROUTER_API_KEY` | – | Next.js | Sent only to OpenRouter for text analysis by `/api/v1/extract`. `/ocr` does not need it. The image is never sent with this request. |

## Optional

| Variable | Default | Used by | Notes |
|---|---|---|---|
| `OPENROUTER_MODEL` | `nvidia/nemotron-3.5-super-vl:free` | Next.js | OpenRouter model used for text-only analysis. It receives OCR text, not image data. |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` | Next.js | OpenAI-compatible OpenRouter API base URL. |
| `OPENROUTER_TIMEOUT_MS` | `45000` | Next.js | Timeout per model request. The complete `/api/v1/extract` request has a 55-second deadline. |
| `MAX_OCR_CHARACTERS` | `40000` | Next.js | Caps extracted text sent to OpenRouter. Truncated results are marked partial and unverified. |
| `MAX_IMAGE_BYTES` | `4000000` | Next.js | Upload limit; keep below Vercel's 4.5 MB request limit. |
| `MAX_IMAGE_PIXELS` | `25000000` | Next.js | Maximum decoded image area, protecting the OCR worker from oversized images. |
| `RATE_LIMIT_PER_MIN` | `20` | Next.js | Requests per minute per API key, per server instance. |
| `ALLOWED_ORIGINS` | `https://another.example` | Next.js | Additional exact browser origins. `http://localhost:3000`, `https://www.skevo.in`, and `https://skevo-ai-context-extractor.vercel.app` are always allowed. |
| `CONSISTENCY_CHECK` | `always` | Next.js | `always`: two text-model passes; `auto`: skip the second pass for clear OCR; `off`: one pass. |

OCR uses the bundled English Tesseract data; it does not download models at runtime. The OCR confidence is a recognition estimate, not a visual blur assessment.

## Precedence and tests

- `OPENROUTER_MODEL` overrides the built-in model default. `OPENROUTER_BASE_URL` overrides the API base URL.
- In Next.js, process environment values take precedence over `.env`. Next.js checks `process.env`, `.env.$(NODE_ENV).local`, `.env.local` (not used when `NODE_ENV=test`), `.env.$(NODE_ENV)`, then `.env`.
- `npm test` clears provider, OCR limit, and API-key variables before each test so real credentials are never used.

## Secret handling

- Never commit `.env`; `.gitignore` excludes it except for `.env.example`.
- `OPENROUTER_API_KEY` is sent only to OpenRouter. `API_KEYS` are used for inbound API authentication. Neither is returned or logged.
- Do not expose `API_KEYS` in browser code. If calling the API directly from a browser, treat the client API key as public and rate-limited.
- On Vercel, mark keys as **Sensitive**. Redeploy after changing environment variables.
