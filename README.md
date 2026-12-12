# AI Screenshot Context Extractor

An API-only service that takes a screenshot (code, terminal output, stack traces, error messages), transcribes it with an NVIDIA Nemotron vision model, and returns structured JSON plus a ready-to-paste context block for another LLM.

The main design goal is to **never present invented or misread code as fact**. Every image is read twice. Any line that changes between the two readings, any character the model could not read, and anything read from a blurry image is flagged as unverified.

```
Your website/backend ──POST /api/v1/extract (image + API key)──▶ this service ──▶ Nemotron VL (OpenRouter or NVIDIA)
        ◀──────────── JSON: transcription, uncertain lines, key items, optimized_context ────────────┘
```

## Quick start (local)

Requirements: Node.js 20.9 or newer, plus an OpenRouter key (free) or an NVIDIA API key.

```bash
npm install
cp .env.example .env          # then fill in API_KEYS and OPENROUTER_API_KEY (or NVIDIA_API_KEY)
npm run dev                   # http://localhost:3000
```

```bash
curl http://localhost:3000/api/v1/health

curl -X POST http://localhost:3000/api/v1/extract \
  -H "Authorization: Bearer <one of your API_KEYS>" \
  -F "file=@screenshot.png"
```

> Environment variables already set in your shell take precedence over `.env`. If a request uses an unexpected provider key, check `echo $OPENROUTER_API_KEY`.

## API at a glance

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/v1/health` | none | Service status and whether a vision provider is configured |
| `POST /api/v1/extract` | `Authorization: Bearer <key>` or `x-api-key` | Upload one PNG, JPEG or WEBP image (max 4 MB) as `multipart/form-data`, field `file` |

Key response fields:

- `extracted_content.code` is the verbatim transcription. It is never altered after the model returns it.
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
| `npm test` | Unit, route and regression tests (91 tests, model mocked, no network) |
| `npm run eval` | Live accuracy eval against ground-truth screenshots. **Uses real model quota**; cached responses are reused |
| `npm run eval:render` | Re-render the eval screenshots from their ground-truth text (Windows PowerShell) |

## Project structure

```
app/api/v1/extract/route.ts   POST handler: auth, rate limit, validation, deadline, response checking
app/api/v1/health/route.ts    GET health
src/providers/nvidia.ts       OpenAI-compatible vision client (OpenRouter or NVIDIA), timeout, retry, error mapping
src/services/image-extractor.ts  Prompt, two-pass reading, verification, pipeline orchestration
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
- **Consistent misreads:** if the model misreads a line the same way twice on an image it rates as clear, the probe cannot detect it. The eval found none of these after the final changes, but the sample is small (8 images). See [docs/accuracy.md](docs/accuracy.md).
- **Rate limiting:** the limiter is in-memory, so each server instance counts separately. It protects against bursts but is not a strict global quota.
- **Privacy:** screenshots are sent to a third-party model provider (OpenRouter and/or NVIDIA). This service does not store them, but the provider's data policy applies.
