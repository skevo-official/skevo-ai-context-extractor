# Deployment: Next.js on Vercel

OCR runs inside the Next.js Node.js app using Tesseract.js and a bundled English model. There is no separate Python OCR container to deploy or connect, and no `OCR_SERVICE_URL` / `OCR_SERVICE_API_KEY` environment variables.

## 1. Run locally

Requirements: Node.js 24 and an OpenRouter API key for the full extraction pipeline.

```bash
npm install
cp .env.example .env
# Set API_KEYS and OPENROUTER_API_KEY in .env
npm run dev
```

In another terminal:

```bash
BASE=http://localhost:3000
KEY=<one-of-your-API_KEYS>

curl -s "$BASE/api/v1/health"

# OCR only (no OpenRouter call)
curl -s -X POST "$BASE/ocr" \
  -H "Authorization: Bearer $KEY" \
  -F "file=@eval/fixtures/images/clear.png"

# OCR, then text-only OpenRouter analysis
curl -s -X POST "$BASE/api/v1/extract" \
  -H "Authorization: Bearer $KEY" \
  -F "file=@eval/fixtures/images/clear.png"
```

The first OCR request initializes the worker. The English traineddata is bundled locally, so runtime model downloads are not needed.

## 2. Deploy to Vercel

Import the repository into Vercel and use the detected Next.js build defaults. Set these server-side environment variables for Production (and Preview if used) before deploying:

| Name | Value |
|---|---|
| `API_KEYS` | Long random key(s) accepted by `/ocr` and `/api/v1/extract` |
| `OPENROUTER_API_KEY` | OpenRouter key; used only by `/api/v1/extract` |
| `ALLOWED_ORIGINS` | Optional extra exact origins. `http://localhost:3000`, `https://www.skevo.in`, and `https://skevo-ai-context-extractor.vercel.app` are already allowed. |

Optional: set `OPENROUTER_MODEL` to another text-capable OpenRouter model. See [environment-variables.md](environment-variables.md) for all settings. The Next.js config traces Tesseract.js, its core and the bundled English data into both `/ocr` and `/api/v1/extract` functions. Redeploy after changing environment variables.

## 3. Verify

```bash
BASE=https://<your-project>.vercel.app
KEY=<one-of-your-API_KEYS>

# Expect provider_configured: true and ocr_configured: true
curl -s "$BASE/api/v1/health"

# Auth and request validation
curl -s -X POST "$BASE/ocr" -F "file=@eval/fixtures/images/clear.png"
curl -s -X POST "$BASE/ocr" -H "Authorization: Bearer $KEY" -F "file=@README.md;filename=x.png"

# Verify the in-app OCR endpoint
curl -s -X POST "$BASE/ocr" -H "Authorization: Bearer $KEY" -F "file=@eval/fixtures/images/clear.png"

# Full extraction: OCR is local; OpenRouter receives text only
curl -s -X POST "$BASE/api/v1/extract" -H "Authorization: Bearer $KEY" -F "file=@eval/fixtures/images/clear.png"
```

Use a client timeout of at least 60 seconds. On Windows PowerShell, use `curl.exe`.

| Symptom | Likely fix |
|---|---|
| `503 auth_not_configured` | Set `API_KEYS` in the Next.js environment and redeploy. |
| `503 provider_not_configured` | Set `OPENROUTER_API_KEY` and redeploy. This is only needed for `/api/v1/extract`, not `/ocr`. |
| `413 FUNCTION_PAYLOAD_TOO_LARGE` | The upload exceeds Vercel's 4.5 MB request limit. |
| OCR worker or function initialization error | Confirm the latest build includes the configured Next.js tracing rules and deploy the latest commit. |
| `502 provider_auth_failed` | Check that the OpenRouter key is valid. |
| `429 provider_rate_limited` / `502 provider_quota_exhausted` | Check OpenRouter quota or rate limits. Each extraction uses two model calls by default. |

## Privacy and operations

- The screenshot is processed by the Next.js OCR code. Only extracted text and confidence are sent to OpenRouter.
- OCR and the OpenRouter key are not separate services; `OPENROUTER_API_KEY` is never used by `/ocr`.
- The app does not intentionally persist or log screenshots/OCR text. Hosting providers may temporarily buffer uploads; their retention policies still apply.
- On Vercel, mark secrets as **Sensitive**. Redeploy after changing configuration.
