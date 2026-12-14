# AI Screenshot Context Extractor

An API-only Next.js service that reads text from screenshots in-process with Tesseract.js, then sends only the extracted text to an OpenRouter text model for structuring and ranking. The image is never sent to OpenRouter, and OCR does not require a separate Python service.

The main design goal is to **never present invented or misread code as fact**. OCR text is analyzed twice by default. Lines that change between the two readings, model-reported uncertainty, and low OCR confidence are flagged as unverified.

```text
Frontend ── image + API key ──▶ Next.js /api/v1/extract
                                ├─ Tesseract.js OCR (local English model)
                                └─ extracted text ──▶ OpenRouter
Frontend ◀──────────────────────── structured JSON
```

## Quick start (local)

Requirements: Node.js 24 and an OpenRouter API key.

```bash
npm install
cp .env.example .env          # set API_KEYS and OPENROUTER_API_KEY
npm run dev                   # http://localhost:3000
```

```bash
curl http://localhost:3000/api/v1/health

curl -X POST http://localhost:3000/ocr \
  -H "Authorization: Bearer <one of your API_KEYS>" \
  -F "file=@screenshot.png"

curl -X POST http://localhost:3000/api/v1/extract \
  -H "Authorization: Bearer <one of your API_KEYS>" \
  -F "file=@screenshot.png"
```

The English Tesseract model is bundled with the app; the first OCR request initializes a reusable worker.

## API at a glance

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/v1/health` | none | Service status and OpenRouter/OCR configuration |
| `POST /ocr` | `Authorization: Bearer <key>` or `x-api-key` | OCR one PNG, JPEG or WEBP image and return text/confidence |
| `POST /api/v1/extract` | `Authorization: Bearer <key>` or `x-api-key` | OCR one image, then return useful structured context |

Both POST endpoints accept `multipart/form-data` with a `file` field and a 4 MB default upload limit. Full details: [docs/api-reference.md](docs/api-reference.md).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Unit, route and regression tests (OCR and model calls mocked; no network) |
| `npm run eval` | OCR-first evaluation against ground-truth screenshots; requires OpenRouter and uses real model quota |
| `npm run eval:render` | Re-render eval screenshots from ground-truth text (Windows PowerShell) |

## Project structure

```text
app/ocr/route.ts                  Authenticated in-process OCR endpoint
app/api/v1/extract/route.ts       Extraction handler: auth, validation, deadline and response checking
app/api/v1/health/route.ts        Health status
src/services/ocr.ts               Tesseract.js worker and image/text limits
src/providers/openrouter.ts        Text-only OpenRouter client
src/services/image-extractor.ts   Text-only prompts, verification and pipeline orchestration
src/services/content-cleaner.ts   Cleans prose only; preserves code
src/services/importance.ts        Ranks important items
src/services/context-optimizer.ts Builds optimized_context
src/schemas/extraction.ts         Zod schemas
src/utils/validation.ts           Multipart parsing, size and image validation
src/utils/security.ts              API-key auth, rate limiting and CORS
tests/                             Vitest suites and regression replays
eval/                              Ground-truth fixtures, metrics and runner
docs/                              Architecture, API, deployment, environment and accuracy
```

## Documentation

- [Architecture](docs/architecture.md)
- [API reference](docs/api-reference.md)
- [Environment variables](docs/environment-variables.md)
- [Deployment](docs/deployment.md)
- [Accuracy and evaluation](docs/accuracy.md)

## Known limitations

- **OCR accuracy:** Tesseract.js English recognition can misread punctuation, indentation, or small text; the text model cannot recover details absent from the OCR result. The probe checks model consistency, not OCR correctness. Historical vision-pipeline eval results do not measure Tesseract.js; see [docs/accuracy.md](docs/accuracy.md).
- **Quota:** each extraction makes two text-only model calls by default. OpenRouter free-tier limits vary by model and account.
- **Rate limiting:** the limiter is in-memory, so each server instance counts separately. It protects against bursts but is not a strict global quota.
- **Privacy:** screenshots are processed by this Next.js app; only OCR text is sent to OpenRouter. Hosting providers may temporarily buffer uploads, and their data policies apply.
