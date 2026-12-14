import { NextResponse } from "next/server";
import { isOpenRouterConfigured } from "../../../../src/providers/openrouter";

export const runtime = "nodejs";

export function GET() {
  return NextResponse.json({
    status: "ok",
    service: "ai-context-extractor",
    version: "v1",
    provider_configured: isOpenRouterConfigured(),
    ocr_configured: Boolean(process.env.OCR_SERVICE_URL?.trim() && process.env.OCR_SERVICE_API_KEY?.trim()),
  });
}
