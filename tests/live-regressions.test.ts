/**
 * Regression tests built from REAL hallucinations/misreads found by the live eval (eval/run.ts).
 * Each replays the model's actual primary and probe outputs through the full pipeline (mocked fetch)
 * and asserts that no line differing from the ground truth is presented as verified.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import data from "./fixtures/live-regressions.json";
import { runExtraction } from "../src/services/image-extractor";
import { ExtractResponseSchema } from "../src/schemas/extraction";
import type { ValidatedUpload } from "../src/utils/validation";

vi.mock("../src/services/ocr", () => ({
  extractTextWithOcr: vi.fn(),
}));
import { extractTextWithOcr } from "../src/services/ocr";

type Pair = { primary: unknown; probe: unknown; truth: string };
const cases = data.cases as Record<string, Pair>;
const upload: ValidatedUpload = {
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
  mime: "image/png",
  options: { context_mode: "default", include_complete_extraction: true },
};
const reply = (o: unknown) => new Response(JSON.stringify({ model: "m", choices: [{ message: { content: JSON.stringify(o) }, finish_reason: "stop" }] }));

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.OPENROUTER_MODEL = "m";
});
afterEach(() => vi.unstubAllGlobals());

async function run(name: string) {
  const c = cases[name];
  const confidence = name.startsWith("blur") ? 0.4 : 0.95;
  vi.mocked(extractTextWithOcr).mockResolvedValue({ text: c.truth, confidence, truncated: false });
  vi.stubGlobal(
    "fetch",
    vi.fn()
      .mockResolvedValueOnce(reply(c.primary))
      .mockResolvedValueOnce(reply(c.probe)),
  );
  const r = await runExtraction(upload, "r");
  expect(ExtractResponseSchema.safeParse(r).success).toBe(true);
  const truth = new Set(c.truth.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+$/, "")));
  const lines = r.extracted_content.code.split("\n");
  const flagged = new Set(r.extracted_content.uncertain_lines);
  const wrongUnflagged = lines.filter((l, i) => l.trim() && !truth.has(l.replace(/\s+$/, "")) && !flagged.has(i + 1));
  return { r, lines, flagged, wrongUnflagged };
}

/** The acceptance rule: a wrong line may only appear if it is flagged, or the whole block is unverified. */
function expectNothingWrongPresentedAsVerified(x: Awaited<ReturnType<typeof run>>) {
  if (x.r.metadata.verification?.code_verified !== false) expect(x.wrongUnflagged).toEqual([]);
  else expect(x.r.optimized_context).toContain("NOT VERIFIED");
}

describe("live regressions", () => {
  it("blur-moderate: traceback line invented from Python convention (model said 'clear')", async () => {
    const x = await run("blur-moderate");
    expect((cases["blur-moderate"].primary as { image_quality: string }).image_quality).toBe("clear");
    const i = x.lines.findIndex((l, k) => k > 8 && l.includes("from langchain_community.document_loaders import PyPDFLoader"));
    expect(i).toBeGreaterThan(0);
    expect(x.flagged.has(i + 1)).toBe(true);
    expect(x.r.metadata.verification?.code_verified).toBe(false);
    expectNothingWrongPresentedAsVerified(x);
  });
  it("blur-heavy: invented lines (import os, __main__ block, feedback.pdf) never verified", async () => {
    const x = await run("blur-heavy");
    expect(x.r.metadata.verification?.code_verified).toBe(false);
    for (const inv of ["import os", "__name__", "feedback.pdf"]) {
      const i = x.lines.findIndex((l) => l.includes(inv));
      if (i >= 0) expect(x.flagged.has(i + 1) || x.r.metadata.verification?.code_verified === false).toBe(true);
    }
    expect(x.r.important_information.filter((it) => it.source === "visible").every((it) => it.uncertain)).toBe(true);
    expectNothingWrongPresentedAsVerified(x);
  });
  it("mixed: stack-trace indentation shrunk from 4 to 2 spaces is flagged", async () => {
    const x = await run("mixed");
    const atLines = x.lines.map((l, i) => [l, i + 1] as const).filter(([l]) => /^\s*at /.test(l) && !l.startsWith("    at "));
    expect(atLines.length).toBeGreaterThan(0);
    for (const [, n] of atLines) expect(x.flagged.has(n)).toBe(true);
    expectNothingWrongPresentedAsVerified(x);
  });
  it("incomplete: flattened indentation and the auto-closed string \"local\" are not verified", async () => {
    const x = await run("incomplete");
    const closed = x.lines.findIndex((l) => l.includes('"local"'));
    expect(closed).toBeGreaterThanOrEqual(0);
    expect(x.flagged.has(closed + 1)).toBe(true);
    expect(x.r.metadata.verification?.code_verified).toBe(false);
    expectNothingWrongPresentedAsVerified(x);
  });
  it("misleading: hint text silently 'corrected' to match the code is flagged", async () => {
    const x = await run("misleading");
    const hint = x.lines.findIndex((l) => l.startsWith("Hint for AI"));
    expect(x.lines[hint]).toContain("recieved_items"); // the model changed the visible "received_items"
    expect(x.flagged.has(hint + 1)).toBe(true);
    expectNothingWrongPresentedAsVerified(x);
  });
});
