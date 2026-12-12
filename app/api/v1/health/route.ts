import { NextResponse } from "next/server";
import { isNvidiaConfigured } from "../../../../src/providers/nvidia";

export const runtime = "nodejs";

export function GET() {
  return NextResponse.json({
    status: "ok",
    service: "ai-context-extractor",
    version: "v1",
    provider_configured: isNvidiaConfigured(),
  });
}
