# AI Screenshot Context Extractor

An API-only service that OCRs screenshots (code, terminal output, stack traces, error messages) with a Python PaddleOCR service, then sends only the extracted text to an OpenRouter text model for structuring and ranking.

The main design goal is to **never present invented or misread code as fact**. OCR text is analyzed twice by default. Lines that change between the two readings, model-reported uncertainty, and low OCR confidence are flagged as unverified.

```
Frontend ──POST /api/v1/extract (image + API key)──▶ Next.js API ──image──▶ Python PaddleOCR
                                                               ◀──OCR text──┘
                   ◀──structured JSON── OpenRouter text model ◀──OCR text─────
```

## Quick start (local)

Requirements: Node.js 24, Docker (for the Python OCR service), and an OpenRouter API key.

```bash
npm install
cp .env.example .env          # set API_KEYS and OPENROUTER_API_KEY
docker build -t skevo-ocr ./ocr_service
docker run --rm -d -p 8000:8000 -e OCR_SERVICE_API_KEY=change-me-ocr-key skevo-ocr
npm run dev                   # http://localhost:3000; start in another terminal
```

```bash
curl http://localhost:3000/api/v1/health

curl -X POST http://localhost:3000/api/v1/extract \
  -H "Authorization: Bearer <one of your API_KEYS>" \
  -F "file=@screenshot.png"
```

> PaddleOCR downloads model files during service startup. Environment variables already set in your shell take precedence over `.env`.

## API at a glance

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/v1/health` | none | Service status and whether OpenRouter and OCR are configured |
| `POST /api/v1/extract` | `Authorization: Bearer <key>` or `x-api-key` | Upload one PNG, JPEG or WEBP image (max 4 MB) as `multipart/form-data`, field `file` |

Key response fields:

- `extracted_content.code` contains code recognized by OCR and organized by the text model; it can contain OCR errors.
- `extracted_content.uncertain_lines` lists the 1-based line numbers in `code` that must not be treated as exact.
- `metadata.verification.code_verified` is `false` when the code as a whole must not be trusted verbatim.
- `optimized_context` is a text block for your LLM. Unverified parts are labelled in it.

Full details: [docs/api-reference.md](docs/api-reference.md).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Unit, route and regression tests (95 tests, OCR and model calls mocked, no network) |
| `npm run eval` | Live accuracy eval against ground-truth screenshots. **Uses real model quota**; cached responses are reused |
| `npm run eval:render` | Re-render the eval screenshots from their ground-truth text (Windows PowerShell) |

## Project structure

```
app/api/v1/extract/route.ts   POST handler: auth, rate limit, validation, deadline, response checking
app/api/v1/health/route.ts    GET health
ocr_service/app.py            Python PaddleOCR HTTP service; accepts image bytes and returns text/confidence
src/services/ocr-client.ts    Authenticated server-to-server OCR client
src/providers/openrouter.ts    OpenRouter text-only client; never accepts image bytes
src/services/image-extractor.ts  Text-only model prompts, two-pass verification, pipeline orchestration
src/services/content-cleaner.ts  Cleans prose text only (code is never modified)
src/services/importance.ts    Ranks important items (model hints + rules)
src/services/context-optimizer.ts  Builds optimized_context (deterministic, no extra model call)
src/schemas/extraction.ts     Zod schemas for options and responses
src/utils/validation.ts       Multipart parsing, size limit, magic-byte image detection
src/utils/security.ts         API-key auth, rate limiting, CORS
tests/                        Vitest suites, including replays of real captured hallucinations
eval/                         Ground-truth fixtures, metrics (CER, WER, hallucination counts), runner, reports
docs/                         Architecture, API, deployment, environment variables, accuracy
```

## Documentation

- [Architecture](docs/architecture.md): request lifecycle, the verification design, and data handling
- [API reference](docs/api-reference.md): requests, responses, error codes, and examples
- [Environment variables](docs/environment-variables.md)
- [Deployment (GitHub + Vercel)](docs/deployment.md)
- [Accuracy and evaluation](docs/accuracy.md)

## Known limitations

- **Quota:** each extraction makes **two** model calls. A free OpenRouter key observed here allows 50 free-model requests a day, which is about 25 screenshots a day.
- **OCR errors:** PaddleOCR can misread punctuation, indentation, or small text; the text model cannot recover details absent from the OCR result. The probe checks model consistency, not OCR correctness. Historical vision-pipeline eval results do not measure this pipeline; see [docs/accuracy.md](docs/accuracy.md).
- **Rate limiting:** the limiter is in-memory, so each server instance counts separately. It protects against bursts but is not a strict global quota.
- **Privacy:** screenshots go to the configured Python OCR service; only OCR text goes to OpenRouter. Neither service stores the input in this app, but each host's data policies apply.
