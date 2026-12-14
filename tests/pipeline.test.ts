import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanContent } from "../src/services/content-cleaner";
import { identifyImportance } from "../src/services/importance";
import { buildOptimizedContext } from "../src/services/context-optimizer";
import { runExtraction } from "../src/services/image-extractor";
import { ExtractResponseSchema } from "../src/schemas/extraction";
import type { ValidatedUpload } from "../src/utils/validation";

vi.mock("../src/services/ocr", () => ({
  extractTextWithOcr: vi.fn(),
}));
import { extractTextWithOcr } from "../src/services/ocr";

describe("cleanContent", () => {
  it("never touches code", () => {
    const code = "def f():\n\treturn  1   \n\n\n\nx=2";
    expect(cleanContent("hi", code).code).toBe(code);
  });
  it("removes duplicates and UI noise but reports them", () => {
    const r = cleanContent("Menu\nBuild failed\nBuild failed\n\n\n\nHome\nDone   ", "");
    expect(r.text).toBe("Build failed\n\nDone");
    expect(r.removed.map((x) => x.reason).sort()).toEqual(["duplicate", "ui_noise", "ui_noise"]);
  });
  it("drops text lines already present in code", () => {
    const r = cleanContent("import os\nHello", "import os");
    expect(r.text).toBe("Hello");
    expect(r.removed[0].reason).toBe("duplicate_of_code");
  });
  it("keeps short repeated lines (e.g. numbers)", () => {
    expect(cleanContent("1\n1\n1", "").text).toBe("1\n1\n1");
  });
});

describe("identifyImportance", () => {
  const base = { text: "", code: "", modelHints: [], uncertain: [], removedLines: [] };
  it("rates the error critical and references high", () => {
    const code = "Traceback (most recent call last):\n  File \"app.py\", line 3\nfrom langchain_community.document_loaders import PyPDFLoader\nModuleNotFoundError: No module named 'langchain_community'";
    const items = identifyImportance({ ...base, code });
    expect(items.find((x) => x.content.startsWith("ModuleNotFoundError"))).toMatchObject({ priority: "critical", type: "error" });
    expect(items.find((x) => x.content === "app.py")).toMatchObject({ priority: "high", type: "file" });
    expect(items.find((x) => x.type === "dependency")?.priority).toBe("high");
    expect(items[0].priority).toBe("critical");
  });
  it("detects functions and classes", () => {
    const items = identifyImportance({ ...base, code: "class Foo:\n    def bar(self):\n        pass\nfunction baz() {}" });
    expect(items.filter((x) => x.type === "function").map((x) => x.content).sort()).toEqual(["Foo", "bar", "baz"]);
  });
  it("marks hints that are not visible as interpretation, and drops invalid hints", () => {
    const items = identifyImportance({
      ...base,
      text: "Server is down",
      modelHints: [
        { content: "Server is down", priority: "critical", type: "error" },
        { content: "Probably a firewall issue", priority: "high", type: "other" },
        { content: "bad", priority: "urgent", type: "error" },
        "junk",
        null,
      ],
    });
    expect(items.find((x) => x.content === "Server is down")?.source).toBe("visible");
    expect(items.find((x) => x.content.includes("firewall"))?.source).toBe("interpretation");
    expect(items.find((x) => x.content === "bad")).toBeUndefined();
  });
  it("keeps removed UI lines as LOW and flags uncertain text", () => {
    const items = identifyImportance({ ...base, text: "x", removedLines: ["Menu"], uncertain: ["line 4 blurry"] });
    expect(items.find((x) => x.content === "Menu")?.priority).toBe("low");
    expect(items.find((x) => x.uncertain)).toBeTruthy();
  });
  it("dedupes keeping highest priority", () => {
    const items = identifyImportance({ ...base, text: "TypeError: x", modelHints: [{ content: "TypeError: x", priority: "low", type: "error" }] });
    expect(items.filter((x) => x.content === "TypeError: x")).toHaveLength(1);
    expect(items.find((x) => x.content === "TypeError: x")?.priority).toBe("critical");
  });
});

describe("buildOptimizedContext", () => {
  it("separates visible content from interpretation and does not invent", () => {
    const out = buildOptimizedContext({
      description: "A terminal with an import error",
      text: "",
      code: "ModuleNotFoundError: x",
      language: "python",
      uncertain: ["line 2"],
      items: [
        { content: "ModuleNotFoundError: x", priority: "critical", type: "error", source: "visible", uncertain: false },
        { content: "Likely missing pip install", priority: "high", type: "other", source: "interpretation", uncertain: false },
      ],
    });
    expect(out).toContain("What it shows (AI interpretation)");
    expect(out).toContain("Errors visible in the screenshot:\n- ModuleNotFoundError: x");
    expect(out).toContain("AI interpretations (not literally visible):\n- Likely missing pip install");
    expect(out).toContain("```\nModuleNotFoundError: x\n```");
    expect(out).toContain("Unclear or unreadable parts");
  });
  it("truncates very long blocks with a note", () => {
    const out = buildOptimizedContext({ description: "", text: "a".repeat(7000), code: "", language: null, items: [], uncertain: [] });
    expect(out).toContain("[truncated, 1000 more characters");
  });
});

describe("runExtraction end to end (mocked model)", () => {
  const upload: ValidatedUpload = {
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
    mime: "image/png",
    options: { context_mode: "default", include_complete_extraction: true },
  };
  beforeEach(() => {
    vi.mocked(extractTextWithOcr).mockResolvedValue({
      text: "Menu\nterminal\nterminal\nModuleNotFoundError: No module named 'langchain_community'",
      confidence: 0.95,
      truncated: false,
    });
    process.env.OPENROUTER_API_KEY = "test-key";
    process.env.OPENROUTER_MODEL = "m";
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps raw and cleaned separate and returns a valid response", async () => {
    const model = {
      description: "Terminal showing a Python import error",
      text: "Menu\nterminal\nterminal",
      code: "ModuleNotFoundError: No module named 'langchain_community'",
      language: "python",
      uncertain: [],
      important: [{ content: "ModuleNotFoundError", priority: "critical", type: "error" }],
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ model: "m", choices: [{ message: { content: JSON.stringify(model) }, finish_reason: "stop" }] }))));
    const r = await runExtraction(upload, "id");
    expect(ExtractResponseSchema.safeParse(r).success).toBe(true);
    expect(r.complete_extraction?.text).toBe(model.text);
    expect(r.extracted_content.text).toBe("terminal");
    expect(r.extracted_content.code).toBe(model.code);
    expect(r.optimized_context).toContain("langchain_community");
    expect(r.metadata.cleaning?.removed_lines).toBe(2);
    expect(r.metadata.processing_status).toBe("completed");
  });
});
