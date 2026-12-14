import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { extractTextWithOcr } from "../../src/services/ocr";
import { corsHeaders, guard } from "../../src/utils/security";
import { ApiError, parseUpload } from "../../src/utils/validation";

export const runtime = "nodejs";
export const maxDuration = 60;
const REQUEST_DEADLINE_MS = 55_000;

function respond(req: Request, requestId: string, body: unknown, status: number) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Request-Id": requestId,
      ...corsHeaders(req),
    },
  });
}

function fail(req: Request, requestId: string, status: number, code: string, message: string) {
  return respond(req, requestId, { success: false, request_id: requestId, error: { code, message } }, status);
}

export function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
}

export async function POST(req: Request) {
  const requestId = randomUUID();
  try {
    guard(req);
    const upload = await parseUpload(req);
    const result = await extractTextWithOcr(upload, AbortSignal.timeout(REQUEST_DEADLINE_MS));
    return respond(req, requestId, { success: true, request_id: requestId, ...result }, 200);
  } catch (error) {
    if (error instanceof ApiError) return fail(req, requestId, error.status, error.code, error.message);
    if (error instanceof Error && error.name === "TimeoutError")
      return fail(req, requestId, 504, "timeout", "Request timed out.");
    console.error(`[${requestId}] unexpected OCR route error: ${error instanceof Error ? error.name : "unknown"}`);
    return fail(req, requestId, 500, "internal_error", "Unexpected server error.");
  }
}
