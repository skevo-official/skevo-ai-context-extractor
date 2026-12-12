import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { runExtraction } from "../../../../src/services/image-extractor";
import { ExtractResponseSchema } from "../../../../src/schemas/extraction";
import { corsHeaders, guard } from "../../../../src/utils/security";
import { ApiError, parseUpload } from "../../../../src/utils/validation";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Hard ceiling for the whole request, below maxDuration so we answer before Vercel kills us. */
const REQUEST_DEADLINE_MS = 55_000;

function respond(req: Request, requestId: string, body: unknown, status: number, extra?: Record<string, string>) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Request-Id": requestId,
      ...corsHeaders(req),
      ...extra,
    },
  });
}

function fail(req: Request, requestId: string, status: number, code: string, message: string, extra?: Record<string, string>) {
  return respond(req, requestId, { success: false, request_id: requestId, error: { code, message } }, status, extra);
}

export function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
}

export async function POST(req: Request) {
  const requestId = randomUUID();
  try {
    guard(req); // auth + rate limit before reading the body
    const upload = await parseUpload(req);
    const result = await runExtraction(upload, requestId, AbortSignal.timeout(REQUEST_DEADLINE_MS));
    // Validate our own output so a pipeline bug can never leak a malformed payload.
    const checked = ExtractResponseSchema.safeParse(result);
    if (!checked.success) throw new ApiError(500, "invalid_response", "Server produced an invalid response.");
    return respond(req, requestId, checked.data, 200);
  } catch (e) {
    if (e instanceof ApiError) return fail(req, requestId, e.status, e.code, e.message, e.headers);
    if (e instanceof Error && e.name === "TimeoutError") return fail(req, requestId, 504, "timeout", "Request timed out.");
    // Log the error class only: never image data, extracted content or provider bodies.
    console.error(`[${requestId}] unexpected error: ${e instanceof Error ? e.name : "unknown"}`);
    return fail(req, requestId, 500, "internal_error", "Unexpected server error.");
  }
}
