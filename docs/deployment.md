# Deployment: Next.js on Vercel + Python OCR service

The Next.js API can run on Vercel. PaddleOCR is a separate Python container service; Vercel's serverless function does not run that Python service locally. The request path stays `POST /api/v1/extract`: the API sends the image to Python OCR, then sends only OCR text to OpenRouter.

Do not deploy `ocr_service` as a Vercel Python function. PaddleOCR's dependencies exceed Vercel's 500 MB function bundle limit. The repository's `.vercelignore` excludes that folder from the Next.js deployment; deploy its Dockerfile on a separate container host instead.

## 1. Run the OCR service locally

Docker and the OCR service's first model download require network access. The first startup may take several minutes.

```bash
docker build -t skevo-ocr ./ocr_service
docker run --rm -p 8000:8000 -e OCR_SERVICE_API_KEY=change-me-ocr-key skevo-ocr
```

Set the same `OCR_SERVICE_API_KEY` in the Next.js `.env`, with `OCR_SERVICE_URL=http://localhost:8000`. Do not pass `OPENROUTER_API_KEY` to the OCR container.

## 2. Deploy the OCR service

Deploy `ocr_service/Dockerfile` on a host that supports long-running Python containers and has enough memory for PaddleOCR. Configure:

| Variable | Value |
|---|---|
| `OCR_SERVICE_API_KEY` | A strong secret shared with the Next.js app |
| `MAX_IMAGE_BYTES` | `4000000` |
| `MAX_IMAGE_PIXELS` | `25000000` |
| `OCR_LANG` | `en` (optional) |
| `MAX_OCR_CHARACTERS` | `40000` (optional) |

Wait for the `/health` endpoint to become ready; model files are initialized by PaddleOCR. Copy the service's reachable base URL (do not include `/ocr`). The Next.js host must be able to reach it. Protect it with the shared API key and, where available, private networking.

## 3. Deploy the Next.js app to Vercel

Import the repository into Vercel and use the detected Next.js build defaults. Set these environment variables for Production (and Preview if used) before deploying:

| Name | Value |
|---|---|
| `API_KEYS` | Long random key(s) accepted by `/api/v1/extract` |
| `OPENROUTER_API_KEY` | OpenRouter key; sent only to OpenRouter |
| `OCR_SERVICE_URL` | Reachable base URL for the Python service |
| `OCR_SERVICE_API_KEY` | The same secret configured on the Python service |
| `ALLOWED_ORIGINS` | Optional extra exact origins; localhost:3000 and https://www.skevo.in are already allowed |

Optional: set `OPENROUTER_MODEL` to another text-capable OpenRouter model. See [environment-variables.md](environment-variables.md) for all settings. Redeploy after changing environment variables.

## 4. Verify

```bash
BASE=https://<your-project>.vercel.app
KEY=<one-of-your-API_KEYS>

# Expect provider_configured: true and ocr_configured: true
curl -s "$BASE/api/v1/health"

# Auth and request validation
curl -s -X POST "$BASE/api/v1/extract" -F "file=@eval/fixtures/images/clear.png"
curl -s -X POST "$BASE/api/v1/extract" -H "Authorization: Bearer $KEY" -F "file=@README.md;filename=x.png"

# Real extraction: image goes to Python OCR; two text-only model calls by default
curl -s -X POST "$BASE/api/v1/extract" -H "Authorization: Bearer $KEY" -F "file=@eval/fixtures/images/clear.png"
```

Use a client timeout of at least 60 seconds. On Windows PowerShell, use `curl.exe`.

| Symptom | Likely fix |
|---|---|
| `503 auth_not_configured` | Set `API_KEYS` in the Next.js environment and redeploy. |
| `503 provider_not_configured` | Set `OPENROUTER_API_KEY` and redeploy. |
| `503 ocr_not_configured` | Set `OCR_SERVICE_URL` and `OCR_SERVICE_API_KEY` in Next.js. |
| `502 ocr_unreachable` / `504 ocr_timeout` | Check the OCR service URL, host networking, startup/model initialization, and OCR timeout. |
| `502 ocr_auth_failed` | Ensure `OCR_SERVICE_API_KEY` matches on both services. |
| `413 ocr_input_too_large` | The OCR service rejected the image size or decoded dimensions. |
| `502 provider_auth_failed` | Check that the OpenRouter key is valid. |
| `429 provider_rate_limited` / `502 provider_quota_exhausted` | Check OpenRouter quota or rate limits. Each request uses two model calls by default. |
| `413 FUNCTION_PAYLOAD_TOO_LARGE` | The upload exceeds Vercel's 4.5 MB request limit. |

## Privacy and operations

- The screenshot is sent to the configured Python OCR host. Only its extracted text and confidence are sent to OpenRouter.
- The OpenRouter key is never sent to Python. The OCR service uses its own shared key and should not be exposed without authentication.
- The app does not intentionally persist or log screenshots/OCR text. Multipart libraries and hosting platforms may temporarily buffer uploads; hosting providers' retention policies still apply.
- On Vercel, mark secrets as **Sensitive**. Redeploy after changing configuration.
