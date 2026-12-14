import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RawExtractionSchema, runExtraction, shouldProbe, verifyExtraction } from "../src/services/image-extractor";
import { ExtractResponseSchema } from "../src/schemas/extraction";
import type { ValidatedUpload } from "../src/utils/validation";

vi.mock("../src/services/ocr", () => ({
  extractTextWithOcr: vi.fn(),
}));
import { extractTextWithOcr } from "../src/services/ocr";

const raw = (o: Record<string, unknown>) => RawExtractionSchema.parse(o);
const upload: ValidatedUpload = {
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
  mime: "image/png",
  options: { context_mode: "default", include_complete_extraction: true },
};

/** Each fetch call returns the next model output; records request bodies. */
function modelSequence(...outputs: unknown[]) {
  const bodies: Record<string, unknown>[] = [];
  const confidence = typeof outputs[outputs.length - 1] === "number" ? Number(outputs.pop()) : 0.95;
  const f = vi.fn(async (url: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    const o = outputs[Math.min(bodies.length - 1, outputs.length - 1)];
    if (o instanceof Response) return o;
    return new Response(JSON.stringify({ model: "m", choices: [{ message: { content: JSON.stringify(o) }, finish_reason: "stop" }] }));
  });
  vi.mocked(extractTextWithOcr).mockResolvedValue({ text: CLEAR_CODE, confidence, truncated: false });
  vi.stubGlobal("fetch", f);
  return { f, bodies };
}

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.OPENROUTER_MODEL = "m";
});
afterEach(() => vi.unstubAllGlobals());

const CLEAR_CODE = "from langchain_community.document_loaders import PyPDFLoader\n\ndef load(path):\n    loader = PyPDFLoader(path)\n    return loader.load()";

describe("schema tolerance", () => {
  it("accepts v1 string uncertain entries, v2 objects, and drops junk", () => {
    const r = raw({ code: "x", uncertain: ["a thing", { excerpt: "y", reason: "blur" }, 3, null, {}] });
    expect(r.uncertain).toEqual([{ excerpt: "a thing", reason: "" }, { excerpt: "y", reason: "blur" }]);
  });
  it("invalid image_quality becomes null", () => {
    expect(raw({ image_quality: "pristine" }).image_quality).toBeNull();
    expect(raw({}).image_quality).toBeNull();
  });
});

describe("verifyExtraction", () => {
  it("clear + stable probe = verified", () => {
    const r = raw({ image_quality: "clear", code: CLEAR_CODE });
    const v = verifyExtraction(r, r);
    expect(v).toMatchObject({ codeVerified: true, uncertainLines: [], consistency: "stable" });
  });
  it("lines with the unreadable marker are uncertain", () => {
    const v = verifyExtraction(raw({ image_quality: "clear", code: "a = 1\nb = \uFFFD\uFFFD" }), null);
    expect(v.uncertainLines).toEqual([2]);
    expect(v.codeVerified).toBe(false);
  });
  it("model-listed uncertain excerpts map to their lines", () => {
    const v = verifyExtraction(raw({ image_quality: "slightly_blurry", code: "x = 1\nloader = PyPDFLoader(path)", uncertain: [{ excerpt: "PyPDFLoader(path)", reason: "blur" }] }), null);
    expect(v.uncertainLines).toEqual([2]);
  });
  it("probe disagreement flags exactly the unstable lines", () => {
    const a = raw({ image_quality: "clear", code: "def load(path):\n    loader = PyPDFLoader(path)" });
    const b = raw({ image_quality: "clear", code: "def load(path):\n    loader = PyPOFLoader(path)" });
    const v = verifyExtraction(a, b);
    expect(v.uncertainLines).toEqual([2]);
    expect(v.consistency).toBe("unstable");
    expect(v.codeVerified).toBe(false);
  });
  it("blurry quality never yields verified code, even if stable", () => {
    const r = raw({ image_quality: "blurry", code: "abc" });
    expect(verifyExtraction(r, r).codeVerified).toBe(false);
  });
  it("unknown quality is verified only with a stable probe", () => {
    const r = raw({ code: "abc" });
    expect(verifyExtraction(r, null).codeVerified).toBe(false);
    expect(verifyExtraction(r, r).codeVerified).toBe(true);
  });
  it("failed probe = not verified", () => {
    expect(verifyExtraction(raw({ image_quality: "clear", code: "abc" }), "failed")).toMatchObject({ codeVerified: false, consistency: "failed" });
  });
  it("no code = null", () => {
    expect(verifyExtraction(raw({ text: "hello" }), null).codeVerified).toBeNull();
  });
});

describe("shouldProbe", () => {
  it("auto skips only clear, doubt-free, marker-free code", () => {
    expect(shouldProbe(raw({ image_quality: "clear", code: "a" }), "auto")).toBe(false);
    expect(shouldProbe(raw({ image_quality: "slightly_blurry", code: "a" }), "auto")).toBe(true);
    expect(shouldProbe(raw({ code: "a" }), "auto")).toBe(true);
    expect(shouldProbe(raw({ image_quality: "clear", code: "a\uFFFD" }), "auto")).toBe(true);
    expect(shouldProbe(raw({ image_quality: "clear", code: "a" }), "always")).toBe(true);
    expect(shouldProbe(raw({ image_quality: "blurry", code: "a" }), "off")).toBe(false);
    expect(shouldProbe(raw({ image_quality: "blurry", text: "only text" }), "always")).toBe(false);
  });
});

describe("runExtraction verification wiring", () => {
  it("uses low temperature for the primary pass and a higher one for the probe", async () => {
    const { bodies } = modelSequence({ image_quality: "slightly_blurry", code: CLEAR_CODE });
    await runExtraction(upload, "r");
    expect(bodies.map((b) => b.temperature)).toEqual([0.1, 0.8]);
  });
  it("default mode probes every image, even ones the model calls clear", async () => {
    const { f } = modelSequence({ image_quality: "clear", code: CLEAR_CODE });
    const r = await runExtraction(upload, "r");
    expect(f).toHaveBeenCalledTimes(2);
    expect(r.metadata.verification).toMatchObject({ code_verified: true, consistency_check: "stable" });
  });
  it("auto mode: clear image with no doubts makes a single call and is verified", async () => {
    process.env.CONSISTENCY_CHECK = "auto";
    const { f } = modelSequence({ image_quality: "clear", code: CLEAR_CODE });
    const r = await runExtraction(upload, "r");
    expect(f).toHaveBeenCalledTimes(1);
    expect(r.metadata.verification).toMatchObject({ code_verified: true, consistency_check: "not_run", image_quality: "clear" });
  });
  it("CONSISTENCY_CHECK=off makes a single call; a clear self-assessment alone still verifies", async () => {
    process.env.CONSISTENCY_CHECK = "off";
    const { f } = modelSequence({ image_quality: "clear", code: CLEAR_CODE });
    const r = await runExtraction(upload, "r");
    expect(f).toHaveBeenCalledTimes(1);
    expect(r.metadata.verification?.consistency_check).toBe("not_run");
  });
  it("a failed probe does not fail the request", async () => {
    const { f } = modelSequence({ image_quality: "slightly_blurry", code: CLEAR_CODE }, new Response("{}", { status: 429 }));
    const r = await runExtraction(upload, "r");
    expect(f).toHaveBeenCalledTimes(2);
    expect(r.metadata.verification?.consistency_check).toBe("failed");
    expect(r.metadata.verification?.code_verified).toBe(false);
  });
});

describe("REGRESSION: heavy-blur hallucination found in Phase 7 (MyRPCLoader)", () => {
  // Actual hallucinated reading returned live for an 8x-downscaled python screenshot.
  const hallucinated = {
    image_quality: "blurry",
    description: "Blurry Python editor with a traceback",
    text: "main.py",
    code: "from langchain_community.document_loaders import MyRPCLoader\n\ndef main(path):\n    loader = MyRPCLoader(path)\n    results = loader.load()\n\nif __name__ == '__main__':\nTraceback (most recent call last):\nModuleNotFoundError: No module named 'langchain_community'",
    language: "python",
    uncertain: [{ excerpt: "line numbers in the traceback", reason: "partially obscured" }],
    important: [{ content: "MyRPCLoader", priority: "high", type: "code_reference" }],
  };
  const probe = { ...hallucinated, code: "from langchain_community.document_loaders import PyRDFLoader\n\ndef load(path):\n    loader = PyRDFLoader(path)\n    return loader.load()\n\nTraceback (most recent call last):\nModuleNotFoundError: No module named 'langchain_community'" };

  it("never presents the invented code as verified", async () => {
    modelSequence(hallucinated, probe, 0.4);
    const r = await runExtraction(upload, "r");
    expect(ExtractResponseSchema.safeParse(r).success).toBe(true);
    expect(r.metadata.verification?.code_verified).toBe(false);
    const lines = r.extracted_content.code.split("\n");
    const flagged = r.extracted_content.uncertain_lines.map((n) => lines[n - 1]);
    for (const invented of ["MyRPCLoader(path)", "def main(path):", "if __name__", "results = loader.load()"])
      expect(flagged.some((l) => l.includes(invented))).toBe(true);
    // Stable lines (seen in both readings) are not flagged individually.
    expect(flagged.some((l) => l.startsWith("ModuleNotFoundError"))).toBe(false);
    expect(r.important_information.find((i) => i.content === "MyRPCLoader")?.uncertain).toBe(true);
    expect(r.optimized_context).toContain("WARNING: OCR confidence is blurry");
    expect(r.optimized_context).toContain("NOT VERIFIED");
    // Second regression from the same output: the invented file name "main.py" arrived via the text field.
    expect(r.important_information.filter((i) => i.content.includes("main")).every((i) => i.uncertain)).toBe(true);
    expect(r.optimized_context).toContain("Transcribed text, NOT VERIFIED");
    const keyRefs = r.optimized_context.split("\n\n").find((p) => p.startsWith("Key references (visible):")) ?? "";
    expect(keyRefs).not.toContain("MyRPCLoader");
    expect(keyRefs).not.toContain("main");
    expect(r.metadata.warnings).toEqual(expect.arrayContaining(["image_blurry", "code_unverified", "unstable_lines_detected"]));
  });
  it("even with an identical (consistently wrong) probe, a blurry image is unverified", async () => {
    modelSequence(hallucinated, hallucinated, 0.4);
    const r = await runExtraction(upload, "r");
    expect(r.metadata.verification?.code_verified).toBe(false);
    expect(r.optimized_context).toContain("NOT VERIFIED");
  });
});
