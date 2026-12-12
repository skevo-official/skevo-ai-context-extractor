import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractFromImage, parseModelJson, runExtraction } from "../src/services/image-extractor";
import { ExtractResponseSchema } from "../src/schemas/extraction";
import type { ValidatedUpload } from "../src/utils/validation";

const upload: ValidatedUpload = {
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
  mime: "image/png",
  options: { context_mode: "default", include_complete_extraction: true },
};

function modelSays(content: string, finish = "stop") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ model: "m", choices: [{ message: { content }, finish_reason: finish }] }))),
  );
}
beforeEach(() => {
  process.env.NVIDIA_API_KEY = "k";
  process.env.NVIDIA_MODEL = "m";
});
afterEach(() => vi.unstubAllGlobals());

const codeSample = "def f():\n    return 1\n\tx = 2";

describe("parseModelJson", () => {
  it("handles plain, fenced and prose-wrapped JSON", () => {
    expect(parseModelJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseModelJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseModelJson('Here you go: {"a":1} done')).toEqual({ a: 1 });
  });
  it("returns null for garbage", () => expect(parseModelJson("no json")).toBeNull());
});

describe("extractFromImage", () => {
  it("returns code with indentation untouched (code screenshot)", async () => {
    modelSays(JSON.stringify({ description: "Python editor", text: "main.py", code: codeSample, language: "python", uncertain: [] }));
    const r = await extractFromImage(upload);
    expect(r.raw.code).toBe(codeSample);
    expect(r.raw.language).toBe("python");
    expect(r.warnings).toEqual([]);
  });
  it("preserves terminal output and error messages", async () => {
    const term = "$ python app.py\nModuleNotFoundError: No module named 'langchain_community'";
    modelSays(JSON.stringify({ description: "Terminal", text: "", code: term, language: null, uncertain: [] }));
    expect((await extractFromImage(upload)).raw.code).toBe(term);
  });
  it("mixed content fills both fields", async () => {
    modelSays(JSON.stringify({ description: "Docs page", text: "Install guide", code: "npm i zod", language: "bash", uncertain: [] }));
    const r = (await extractFromImage(upload)).raw;
    expect(r.text).toBe("Install guide");
    expect(r.code).toBe("npm i zod");
  });
  it("blurry image: reports uncertain segments", async () => {
    modelSays(JSON.stringify({ description: "Blurry", text: "Error", code: "", language: null, uncertain: ["line 3 unreadable"] }));
    const r = await extractFromImage(upload);
    expect(r.raw.uncertain).toHaveLength(1);
    expect(r.warnings).toContain("uncertain_segments_present");
  });
  it("falls back to verbatim text when the model returns non-JSON", async () => {
    modelSays("Just some plain words");
    const r = await extractFromImage(upload);
    expect(r.raw.text).toBe("Just some plain words");
    expect(r.warnings).toContain("model_output_not_json");
  });
  it("flags truncated output", async () => {
    modelSays('{"text":"x"}', "length");
    expect((await extractFromImage(upload)).warnings).toContain("model_output_truncated");
  });
});

describe("runExtraction", () => {
  it("returns a schema-valid completed response", async () => {
    modelSays(JSON.stringify({ description: "d", text: "t", code: "c", language: "python", uncertain: [] }));
    const r = await runExtraction(upload, "req-1");
    expect(ExtractResponseSchema.safeParse(r).success).toBe(true);
    expect(r.metadata.processing_status).toBe("completed");
  });
  it("omits complete_extraction when disabled", async () => {
    modelSays('{"text":"t"}');
    const r = await runExtraction({ ...upload, options: { ...upload.options, include_complete_extraction: false } }, "r");
    expect(r.complete_extraction).toBeUndefined();
  });
  it("errors when nothing readable is found", async () => {
    modelSays('{"text":"","code":""}');
    await expect(runExtraction(upload, "r")).rejects.toMatchObject({ code: "no_content_extracted" });
  });
});
