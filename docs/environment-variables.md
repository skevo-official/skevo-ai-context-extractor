# Environment variables

All variables are read **at request time on the server**. None uses the `NEXT_PUBLIC_` prefix, so none is ever bundled into browser code. Locally, put them in `.env` (git-ignored; start from `.env.example`). On Vercel, set them under **Project → Settings → Environment Variables**.

## Required

| Variable | Example | Notes |
|---|---|---|
| `API_KEYS` | `k1-long-random,k2-long-random` | Comma-separated keys that clients send to `/api/v1/extract`. If it's unset, every extraction request gets `503 auth_not_configured` (fails closed). Use long random values, for example `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. |
| `OPENROUTER_API_KEY` **or** `NVIDIA_API_KEY` | – | The vision provider key. If both are set, **OpenRouter wins**. If neither is set, `/health` reports `provider_configured: false` and extraction returns `503 provider_not_configured`. |

## Optional

| Variable | Default | Notes |
|---|---|---|
| `VISION_MODEL` | OpenRouter: `nvidia/nemotron-3.5-super-vl:free`; NVIDIA: `nvidia/nemotron-3.5-super-vl-120b-a12b` | The model must accept **image** input. `nvidia/nemotron-3-ultra-550b-a55b:free` is text-only and will not work. `NVIDIA_MODEL` is accepted as a fallback name. |
| `VISION_BASE_URL` | OpenRouter: `https://openrouter.ai/api/v1`; NVIDIA: `https://integrate.api.nvidia.com/v1` | Any OpenAI-compatible base URL. `NVIDIA_BASE_URL` is accepted as a fallback name. |
| `CONSISTENCY_CHECK` | `always` | `always`: every image is read twice (2 model calls per request). `auto`: skips the second reading when the model calls the image clear. Not recommended, because the model rated all 4 images it misread as clear in the eval. `off`: single reading, no instability detection. |
| `NVIDIA_TIMEOUT_MS` | `45000` | Timeout per provider attempt. It applies to OpenRouter too, despite the name. The overall request deadline (55 s) is fixed in code. |
| `MAX_IMAGE_BYTES` | `4000000` | Upload limit. Keep it at or below about 4.4 MB on Vercel, whose request body limit is 4.5 MB including multipart overhead. |
| `RATE_LIMIT_PER_MIN` | `20` | Requests per minute per API key, per server instance. |
| `ALLOWED_ORIGINS` | *(empty: CORS off)* | Comma-separated exact origins allowed to call the API from a browser, for example `https://app.example.com`. |

## Precedence

- **Provider key:** `OPENROUTER_API_KEY` (if non-empty) beats `NVIDIA_API_KEY`.
- **Model:** `VISION_MODEL` beats `NVIDIA_MODEL`, which beats the provider default.
- **Base URL:** `VISION_BASE_URL` beats `NVIDIA_BASE_URL`, which beats the provider default.
- **Process environment vs `.env`:** a variable already set in the process environment (for example exported in your shell) **takes precedence over** `.env`. Next.js looks up `process.env`, then `.env.$(NODE_ENV).local`, `.env.local` (not used when `NODE_ENV=test`), `.env.$(NODE_ENV)`, and `.env`, stopping at the first match.
- **Tests:** `npm test` clears all of these variables before each test (`tests/setup.ts`), so real keys are never used.

## Secret handling

- Never commit `.env`. `.gitignore` excludes `.env` and `.env.*`, except `.env.example`.
- Provider keys are only sent to the provider in an `Authorization` header. They are never logged or returned in responses, and error messages never include them.
- On Vercel, mark the keys as **Sensitive** environment variables, so their values cannot be read back from the dashboard.
- If a key leaks, revoke it at the provider (OpenRouter: openrouter.ai/keys, NVIDIA: build.nvidia.com), set the new value, and redeploy. Environment changes on Vercel only apply to **new** deployments.
