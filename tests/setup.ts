import { beforeEach } from "vitest";

// Tests must never see (or use) real credentials from the developer's shell.
const VARS = ["OPENROUTER_API_KEY", "NVIDIA_API_KEY", "NVIDIA_MODEL", "VISION_MODEL", "VISION_BASE_URL", "NVIDIA_BASE_URL", "NVIDIA_TIMEOUT_MS", "API_KEYS", "RATE_LIMIT_PER_MIN", "MAX_IMAGE_BYTES", "ALLOWED_ORIGINS", "CONSISTENCY_CHECK"];
beforeEach(() => {
  for (const v of VARS) delete process.env[v];
});
