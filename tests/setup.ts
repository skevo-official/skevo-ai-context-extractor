import { beforeEach } from "vitest";

// Tests must never see (or use) real credentials from the developer's shell.
const VARS = ["OPENROUTER_API_KEY", "OPENROUTER_MODEL", "OPENROUTER_BASE_URL", "OPENROUTER_TIMEOUT_MS", "API_KEYS", "RATE_LIMIT_PER_MIN", "MAX_IMAGE_BYTES", "MAX_IMAGE_PIXELS", "MAX_OCR_CHARACTERS", "ALLOWED_ORIGINS", "CONSISTENCY_CHECK"];
beforeEach(() => {
  for (const v of VARS) delete process.env[v];
});
