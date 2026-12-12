import { z } from "zod";
import { ApiError } from "../utils/validation";

/**
 * Vision provider (OpenAI-compatible chat completions) for NVIDIA directly or via OpenRouter.
 * Configuration is env-driven; callNvidiaVision sends one image per request.
 */

// ---- Placeholders: fill via environment variables (see .env.example) ----
export const DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
// Vision-capable (input: text, image, video). NOTE: nvidia/nemotron-3-ultra-550b-a55b:free is TEXT-ONLY.
export const DEFAULT_OPENROUTER_MODEL = "nvidia/nemotron-3.5-super-vl:free";
export const DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";

export interface NvidiaConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  openRouter: boolean;
}

/** OPENROUTER_API_KEY takes precedence; otherwise NVIDIA_API_KEY against NVIDIA directly. */
export function getNvidiaConfig(): NvidiaConfig {
  const orKey = process.env.OPENROUTER_API_KEY ?? "";
  const openRouter = orKey.length > 0;
  return {
    apiKey: openRouter ? orKey : (process.env.NVIDIA_API_KEY ?? ""),
    model: process.env.VISION_MODEL || process.env.NVIDIA_MODEL || (openRouter ? DEFAULT_OPENROUTER_MODEL : DEFAULT_NVIDIA_MODEL),
    baseUrl: process.env.VISION_BASE_URL || process.env.NVIDIA_BASE_URL || (openRouter ? OPENROUTER_BASE_URL : DEFAULT_NVIDIA_BASE_URL),
    timeoutMs: Number(process.env.NVIDIA_TIMEOUT_MS) || 45_000,
    openRouter,
  };
}

export function isNvidiaConfigured(): boolean {
  const c = getNvidiaConfig();
  return c.apiKey.length > 0 && c.model.length > 0;
}

// ---------------------------------------------------------------------------
// Phase 3: vision request
// ---------------------------------------------------------------------------

const ChatResponseSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable().optional() }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .min(1),
});

export interface VisionRequest {
  bytes: Uint8Array;
  mime: string;
  /** Trusted instructions (system role). */
  system: string;
  /** Trusted user instruction that accompanies the image. */
  prompt: string;
  maxTokens?: number;
  /** Defaults to 0.6 (NVIDIA recommendation for vision). */
  temperature?: number;
  signal?: AbortSignal;
}

export interface VisionResult {
  content: string;
  model: string;
  truncated: boolean;
}

/** Sends one image to the NVIDIA chat-completions endpoint and returns the raw text. */
export async function callNvidiaVision(req: VisionRequest): Promise<VisionResult> {
  const cfg = getNvidiaConfig();
  if (!cfg.apiKey || !cfg.model)
    throw new ApiError(503, "provider_not_configured", "The vision provider is not configured on the server.");

  const dataUrl = `data:${req.mime};base64,${Buffer.from(req.bytes).toString("base64")}`;
  const body = {
    model: cfg.model,
    messages: [
      { role: "system", content: req.system },
      {
        role: "user",
        content: [
          { type: "text", text: req.prompt },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ],
    temperature: req.temperature ?? 0.6,
    top_p: 0.95,
    max_tokens: req.maxTokens ?? 4096,
    stream: false,
    // Skip chain-of-thought: faster, and no empty content from budget exhaustion. Field differs per host.
    ...(cfg.openRouter ? { reasoning: { effort: "none" } } : { reasoning_effort: "none" }),
  };

  const send = async (): Promise<Response> => {
    const timeout = AbortSignal.timeout(cfg.timeoutMs);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
    return fetch(`${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal,
    });
  };

  // Free endpoints blip now and then: retry ONCE on a transient gateway error.
  let res: Response;
  try {
    res = await send();
    if ([502, 503, 504].includes(res.status)) {
      await new Promise((r) => setTimeout(r, 600));
      res = await send();
    }
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))
      throw new ApiError(504, "provider_timeout", "The vision model took too long to respond.");
    throw new ApiError(502, "provider_unreachable", "Could not reach the vision model.");
  }

  if (!res.ok) {
    // Never forward the provider's body: it may echo request details.
    if (res.status === 402)
      throw new ApiError(502, "provider_quota_exhausted", "Vision model credits or free quota are exhausted.");
    if (res.status === 429)
      throw new ApiError(429, "provider_rate_limited", "Vision model quota or rate limit reached. Retry later.");
    if (res.status === 401 || res.status === 403)
      throw new ApiError(502, "provider_auth_failed", "The server's vision provider credentials were rejected.");
    if (res.status === 400 || res.status === 413 || res.status === 422)
      throw new ApiError(422, "provider_rejected_input", "The vision model rejected this image or request.");
    throw new ApiError(502, "provider_error", `Vision model returned HTTP ${res.status}.`);
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new ApiError(502, "provider_bad_response", "Vision model returned invalid JSON.");
  }
  const parsed = ChatResponseSchema.safeParse(json);
  const content = parsed.success ? parsed.data.choices[0].message.content : null;
  if (!parsed.success || !content || !content.trim())
    throw new ApiError(502, "provider_bad_response", "Vision model returned an empty or malformed response.");

  return {
    content,
    model: parsed.data.model ?? cfg.model,
    truncated: parsed.data.choices[0].finish_reason === "length",
  };
}
