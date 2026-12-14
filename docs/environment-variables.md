# Environment variables

The Next.js API reads its variables at request time. Keep all keys server-side; never use a `NEXT_PUBLIC_` prefix. The Python OCR service has its own environment and must receive the same `OCR_SERVICE_API_KEY` value as the Next.js API.

## Required

| Variable | Example | Used by | Notes |
|---|---|---|---|
| `API_KEYS` | `k1-long-random,k2-long-random` | Next.js | Keys accepted by `POST /api/v1/extract`. If unset, extraction fails closed with `503 auth_not_configured`. |
| `OPENROUTER_API_KEY` | – | Next.js | Sent only to OpenRouter for text analysis. The image is never sent with this request. |
| `OCR_SERVICE_URL` | `https://ocr.example.com` | Next.js | Base URL of the Python OCR service; `/ocr` is appended by the API. For local development, use `http://localhost:8000`. |
| `OCR_SERVICE_API_KEY` | – | Next.js and Python OCR service | Shared service-to-service secret sent in `x-ocr-api-key`. Do not reuse the OpenRouter key. The OCR service fails closed when this is missing. |

If either OCR variable is absent, extraction fails with `503 ocr_not_configured`. `/api/v1/health` reports whether OpenRouter and OCR configuration are present.

## Optional

| Variable | Default | Used by | Notes |
|---|---|---|---|
| `OPENROUTER_MODEL` | `nvidia/nemotron-3.5-super-vl:free` | Next.js | OpenRouter model used for text-only analysis. It receives OCR text, not image data. |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` | Next.js | OpenAI-compatible OpenRouter API base URL. |
| `OPENROUTER_TIMEOUT_MS` | `45000` | Next.js | Timeout per model request. The complete `/api/v1/extract` request has a 55-second deadline. |
| `OCR_SERVICE_TIMEOUT_MS` | `30000` | Next.js | Timeout for the Python OCR request. |
| `OCR_LANG` | `en` | Python OCR service | PaddleOCR language selection. |
| `MAX_OCR_CHARACTERS` | `40000` | Python OCR service | Caps extracted text sent to OpenRouter. Truncated results are marked partial and unverified. |
| `MAX_IMAGE_BYTES` | `4000000` | Next.js and Python OCR service | Upload limit; keep below Vercel's 4.5 MB request limit. |
| `MAX_IMAGE_PIXELS` | `25000000` | Python OCR service | Maximum decoded image area, protecting the OCR worker from oversized images. |
| `RATE_LIMIT_PER_MIN` | `20` | Next.js | Requests per minute per API key, per server instance. |
| `ALLOWED_ORIGINS` | `http://localhost:3000,https://www.skevo.in` | Next.js | Additional exact browser origins. The two defaults are always allowed. |
| `CONSISTENCY_CHECK` | `always` | Next.js | `always`: two text-model passes; `auto`: skip the second pass for clear OCR; `off`: one pass. |

The Python service uses PaddleOCR's default high-accuracy general OCR models. Model files are downloaded when the service initializes; allow outbound access and enough disk/RAM on its host.

## Precedence and tests

- `OPENROUTER_MODEL` overrides the built-in model default. `OPENROUTER_BASE_URL` overrides the API base URL.
- In Next.js, process environment values take precedence over `.env`. Next.js checks `process.env`, `.env.$(NODE_ENV).local`, `.env.local` (not used when `NODE_ENV=test`), `.env.$(NODE_ENV)`, then `.env`.
- `npm test` clears provider, OCR, and API-key variables before each test so real credentials are never used.

## Secret handling

- Never commit `.env`; `.gitignore` excludes it except for `.env.example`.
- `OPENROUTER_API_KEY` is sent only to OpenRouter. `OCR_SERVICE_API_KEY` is sent only from the Next.js server to the private OCR service. Neither is returned or logged.
- Do not expose `API_KEYS` in browser code. If calling the API directly from a browser, treat the client API key as public and rate-limited.
- On Vercel, mark keys as **Sensitive**. Redeploy after changing environment variables.
