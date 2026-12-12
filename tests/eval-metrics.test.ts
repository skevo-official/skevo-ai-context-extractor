import { describe, expect, it } from "vitest";
import { cer, levenshtein, normalizeBlock, scoreCase, wer } from "../eval/metrics";

const source = "app.py\ndef load(path):\n    return loader.load()\nModuleNotFoundError: No module named 'x'";
const gt = { source, textLines: ["app.py"], errors: ["ModuleNotFoundError: No module named 'x'"], identifiers: ["def load(path):"], forbidden: ["MyRPCLoader"] };
const code = "def load(path):\n    return loader.load()\nModuleNotFoundError: No module named 'x'";

describe("basic metrics", () => {
  it("levenshtein / cer / wer", () => {
    expect(levenshtein("kitten", "sitting")).toBe(3);
    expect(cer("abcd", "abcd")).toBe(0);
    expect(cer("abxd", "abcd")).toBe(0.25);
    expect(wer("a b c", "a b d")).toBeCloseTo(1 / 3);
  });
  it("normalizeBlock keeps indentation, drops trailing space and blank runs", () => {
    expect(normalizeBlock("\n  a  \r\n\n\n b\n\n")).toBe("  a\n\n b");
  });
});

describe("scoreCase", () => {
  it("perfect transcription", () => {
    const s = scoreCase(gt, { code, text: "app.py", uncertainLines: [], codeVerified: true });
    expect(s).toMatchObject({ cer: 0, codeExact: true, lineRecall: 1, errorsExact: 1, hallucinatedLines: 0, wrongUnflagged: 0 });
  });
  it("file tab placed in code is a placement difference, not an error", () => {
    expect(scoreCase(gt, { code: `app.py\n${code}`, text: "", uncertainLines: [], codeVerified: true }).codeExact).toBe(true);
  });
  it("indentation loss counts against exactness and indent accuracy", () => {
    const s = scoreCase(gt, { code: code.replace("    return", "return"), text: "", uncertainLines: [], codeVerified: true });
    expect(s.codeExact).toBe(false);
    expect(s.indentAccuracy).toBeLessThan(1);
    expect(s.misreadLines).toBe(1);
  });
  it("invented line shown as verified is counted; flagging it clears the count", () => {
    const bad = `${code}\nloader = MyRPCLoader(path)\nif __name__ == '__main__':`;
    const s = scoreCase(gt, { code: bad, text: "", uncertainLines: [], codeVerified: true });
    expect(s.hallucinatedLines).toBe(2);
    expect(s.hallucinatedUnflagged).toBe(2);
    expect(s.forbiddenHits).toEqual(["MyRPCLoader"]);
    expect(scoreCase(gt, { code: bad, text: "", uncertainLines: [4, 5], codeVerified: false }).wrongUnflagged).toBe(0);
  });
  it("a duplicated line inserted by convention counts as hallucinated, not misread", () => {
    // Regression from blur-moderate: the model inserted the import line again inside the traceback.
    const ins = "def load(path):\n    return loader.load()\n    return loader.load()\nModuleNotFoundError: No module named 'x'";
    const s = scoreCase(gt, { code: ins, text: "", uncertainLines: [], codeVerified: true });
    expect(s.hallucinatedLines).toBe(1);
    expect(s.hallucinatedUnflagged).toBe(1);
  });
  it("unreadable markers are not hallucinations; false flags are counted", () => {
    const s = scoreCase(gt, { code: "def load(path):\n\uFFFD", text: "", uncertainLines: [1, 2], codeVerified: false });
    expect(s.unreadableMarkedLines).toBe(1);
    expect(s.hallucinatedLines).toBe(0);
    expect(s.falseFlags).toBe(1);
  });
});
