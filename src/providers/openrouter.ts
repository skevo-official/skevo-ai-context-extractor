import { z } from "zod";
import { ApiError } from "../utils/validation";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const DEFAULT_OPENROUTER_MODEL = "nvidia/nemotron-3.5-super-vl:free";

interface OpenRouterConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
}

export function getOpenRouterConfig(): OpenRouterConfig {
  return {
    apiKey: process.env.OPENROUTER_API_KEY ?? "",
    model: process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_MODEL,
    baseUrl: process.env.OPENROUTER_BASE_URL || OPENROUTER_BASE_URL,
    timeoutMs: Number(process.env.OPENROUTER_TIMEOUT_MS) || 45_000,
  };
}

export function isOpenRouterConfigured(): boolean {
  const config = getOpenRouterConfig();
  return config.apiKey.length > 0 && config.model.length > 0;
}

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

export interface TextRequest {
  system: string;
  prompt: string;
  temperature?: number;
  signal?: AbortSignal;
}

export interface TextResult {
  content: string;
  model: string;
  truncated: boolean;
}

/** Sends OCR text only; image bytes are never accepted by this provider. */
export async function callOpenRouterText(req: TextRequest): Promise<TextResult> {
  const config = getOpenRouterConfig();
  if (!config.apiKey || !config.model)
    throw new ApiError(503, "provider_not_configured", "The OpenRouter provider is not configured on the server.");

  const body = {
    model: config.model,
    messages: [
      { role: "system", content: req.system },
      { role: "user", content: req.prompt },
    ],
    temperature: req.temperature ?? 0.1,
    max_tokens: 4096,
    stream: false,
    reasoning: { effort: "none" },
  };

  const send = async (): Promise<Response> => {
    const timeout = AbortSignal.timeout(config.timeoutMs);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
    return fetch(`${config.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal,
    });
  };

  let response: Response;
  try {
    response = await send();
    if ([502, 503, 504].includes(response.status)) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      response = await send();
    }
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"))
      throw new ApiError(504, "provider_timeout", "The text model took too long to respond.");
    throw new ApiError(502, "provider_unreachable", "Could not reach the text model.");
  }

  if (!response.ok) {
    if (response.status === 402)
      throw new ApiError(502, "provider_quota_exhausted", "OpenRouter credits or free quota are exhausted.");
    if (response.status === 429)
      throw new ApiError(429, "provider_rate_limited", "OpenRouter quota or rate limit reached. Retry later.");
    if (response.status === 401 || response.status === 403)
      throw new ApiError(502, "provider_auth_failed", "The server's OpenRouter credentials were rejected.");
    if ([400, 413, 422].includes(response.status))
      throw new ApiError(422, "provider_rejected_input", "OpenRouter rejected this request.");
    throw new ApiError(502, "provider_error", `OpenRouter returned HTTP ${response.status}.`);
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new ApiError(502, "provider_bad_response", "OpenRouter returned invalid JSON.");
  }
  const parsed = ChatResponseSchema.safeParse(json);
  const content = parsed.success ? parsed.data.choices[0].message.content : null;
  if (!parsed.success || !content || !content.trim())
    throw new ApiError(502, "provider_bad_response", "OpenRouter returned an empty or malformed response.");

  return {
    content,
    model: parsed.data.model ?? config.model,
    truncated: parsed.data.choices[0].finish_reason === "length",
  };
}
