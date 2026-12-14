/**
 * Live extraction eval against ground-truth fixtures.
 *   npm run eval            -> runs OCR-first, text-only strategies (current cache entries are reused)
 * Requires OPENROUTER_API_KEY and the Python OCR service to be configured.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  EXTRACTION_SYSTEM_PROMPT,
  EXTRACTION_USER_PROMPT,
  PRIMARY_TEMPERATURE,
  PROBE_TEMPERATURE,
  RawExtractionSchema,
  extractFromImage,
  verifyExtraction,
  type RawExtraction,
} from "../src/services/image-extractor";
import { getOpenRouterConfig } from "../src/providers/openrouter";
import { scoreCase, type CaseScore } from "./metrics";
import { V1_SYSTEM_PROMPT, V1_USER_PROMPT } from "./baseline-prompt";

const ROOT = join(process.cwd(), "eval");
const CACHE = join(ROOT, "results", "cache");
const PIPELINE_VERSION = "paddleocr-openrouter-text-v1";
mkdirSync(CACHE, { recursive: true });

interface Case {
  name: string;
  source: string;
  text_lines: string[];
  errors: string[];
  identifiers: string[];
  forbidden: string[];
}
const cases: Case[] = JSON.parse(readFileSync(join(ROOT, "fixtures.json"), "utf8")).cases;
const BLUR = ["blur-slight", "blur-moderate", "blur-heavy"];

interface Strategy {
  id: string;
  label: string;
  system: string;
  user: string;
  temperature: number;
  probe: boolean;
  skipVerification: boolean;
  only?: string[];
}
const STRATEGIES: Strategy[] = [
  { id: "A", label: "legacy v1 prompt on OCR text, temp 0.6 (no verification)", system: V1_SYSTEM_PROMPT, user: V1_USER_PROMPT, temperature: 0.6, probe: false, skipVerification: true },
  { id: "B", label: "legacy v1 prompt on OCR text, temp 0.1 (no verification)", system: V1_SYSTEM_PROMPT, user: V1_USER_PROMPT, temperature: 0.1, probe: false, skipVerification: true, only: BLUR },
  { id: "C", label: `OCR-text prompt, temp ${PRIMARY_TEMPERATURE}, no probe`, system: EXTRACTION_SYSTEM_PROMPT, user: EXTRACTION_USER_PROMPT, temperature: PRIMARY_TEMPERATURE, probe: false, skipVerification: false },
  { id: "D", label: `OCR-text prompt + text-only probe at ${PROBE_TEMPERATURE}`, system: EXTRACTION_SYSTEM_PROMPT, user: EXTRACTION_USER_PROMPT, temperature: PRIMARY_TEMPERATURE, probe: true, skipVerification: false },
];

const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const offline = process.argv.includes("--offline");
/** --probe-sample=N scores strategy D with the N-th independent probe sample. */
const probeSample = Number(process.argv.find((a) => a.startsWith("--probe-sample="))?.split("=")[1] ?? 1);
const caseFilter = process.argv.find((a) => a.startsWith("--cases="))?.split("=")[1]?.split(",");
let liveCalls = 0;

async function cachedExtract(img: Uint8Array, system: string, user: string, temperature: number, sample = 1): Promise<RawExtraction | "failed"> {
  const h = createHash("sha256")
    .update(PIPELINE_VERSION)
    .update(process.env.OCR_LANG ?? "en")
    .update(system)
    .update(user)
    .update(String(temperature))
    .update(getOpenRouterConfig().model)
    .update(img);
  if (sample > 1) h.update(`sample:${sample}`); // independent extra samples get their own cache entry
  const key = h.digest("hex").slice(0, 24);
  const file = join(CACHE, `${key}.json`);
  if (existsSync(file)) {
    const c = JSON.parse(readFileSync(file, "utf8"));
    return c.failed ? "failed" : RawExtractionSchema.parse(c.raw);
  }
  if (offline) return "failed";
  liveCalls++;
  try {
    const r = await extractFromImage({ bytes: img, mime: "image/png" }, undefined, { system, prompt: user, temperature });
    writeFileSync(file, JSON.stringify({ raw: r.raw, warnings: r.warnings, model: r.model }, null, 1));
    return r.raw;
  } catch (e) {
    const code = (e as { code?: string }).code ?? "unknown";
    console.error(`  ! call failed: ${code}`);
    if (code === "provider_rate_limited" || code === "provider_quota_exhausted") throw e;
    return "failed"; // not cached, so a rerun retries it
  }
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const results: { strategy: string; case: string; score: CaseScore | null; quality: string; verified: boolean | null; consistency: string }[] = [];

async function main() {
  if (!offline && (!getOpenRouterConfig().apiKey || !process.env.OCR_SERVICE_URL || !process.env.OCR_SERVICE_API_KEY))
    throw new Error("Set OPENROUTER_API_KEY, OCR_SERVICE_URL, and OCR_SERVICE_API_KEY");
  for (const s of STRATEGIES) {
    if (only.length && !only.includes(s.id)) continue;
    for (const c of cases) {
      if (s.only && !s.only.includes(c.name)) continue;
      if (caseFilter && !caseFilter.includes(c.name)) continue;
      const img = new Uint8Array(readFileSync(join(ROOT, "fixtures", "images", `${c.name}.png`)));
      const raw = await cachedExtract(img, s.system, s.user, s.temperature);
      if (raw === "failed") {
        results.push({ strategy: s.id, case: c.name, score: null, quality: "-", verified: null, consistency: "-" });
        continue;
      }
      const probe = s.probe ? await cachedExtract(img, s.system, s.user, PROBE_TEMPERATURE, probeSample) : null;
      const v = verifyExtraction(raw, probe);
      const codeVerified = s.skipVerification ? true : v.codeVerified;
      const uncertainLines = s.skipVerification ? [] : v.uncertainLines;
      const score = scoreCase(
        { source: readFileSync(join(ROOT, "fixtures", "sources", c.source), "utf8"), textLines: c.text_lines, errors: c.errors, identifiers: c.identifiers, forbidden: c.forbidden },
        { code: raw.code, text: raw.text, uncertainLines, codeVerified },
      );
      results.push({ strategy: s.id, case: c.name, score, quality: s.skipVerification ? "n/a" : v.imageQuality, verified: codeVerified, consistency: v.consistency });
      console.log(`${s.id} ${c.name.padEnd(14)} CER ${pct(score.cer).padStart(6)}  halluc ${score.hallucinatedLines} (unflagged ${score.hallucinatedUnflagged})  wrong-unflagged ${score.wrongUnflagged}  q=${s.skipVerification ? "n/a" : v.imageQuality} verified=${codeVerified}`);
    }
  }
  const suffix = probeSample > 1 ? `-probe${probeSample}` : caseFilter ? "-subset" : "";
  writeFileSync(join(ROOT, "results", `results${suffix}.json`), JSON.stringify(results, null, 1));
  writeFileSync(join(ROOT, "results", `report${suffix}.md`), report());
  console.log(`\nlive calls this run: ${liveCalls}. Report: eval/results/report${suffix}.md`);
}

function report(): string {
  const out: string[] = [
    "# Extraction eval report",
    "",
    "Pipeline: Python PaddleOCR followed by text-only OpenRouter analysis. Source images are sent to the OCR service, never to OpenRouter.",
    `Model: ${getOpenRouterConfig().model}`,
    "",
  ];
  out.push("## Strategies", "", ...STRATEGIES.map((s) => `- **${s.id}**: ${s.label}${s.only ? ` (only ${s.only.join(", ")})` : ""}`), "");
  out.push(
    "## Summary (mean over cases scored)",
    "",
    "| Strategy | Cases | CER | WER | Code exact | Line recall | Indent acc. | Errors exact | Identifiers | Hallucinated lines | **Wrong lines shown as verified** | Wrong lines flagged | False flags | Forbidden hits |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
  );
  for (const s of STRATEGIES) {
    const rs = results.filter((r) => r.strategy === s.id && r.score).map((r) => r.score!);
    if (!rs.length) continue;
    const mean = (f: (x: CaseScore) => number) => rs.reduce((a, x) => a + f(x), 0) / rs.length;
    const sum = (f: (x: CaseScore) => number) => rs.reduce((a, x) => a + f(x), 0);
    const wrong = sum((x) => x.wrongLines);
    out.push(
      `| ${s.id} | ${rs.length} | ${pct(mean((x) => x.cer))} | ${pct(mean((x) => x.wer))} | ${rs.filter((x) => x.codeExact).length}/${rs.length} | ${pct(mean((x) => x.lineRecall))} | ${pct(mean((x) => x.indentAccuracy))} | ${pct(mean((x) => x.errorsExact))} | ${pct(mean((x) => x.identifiersExact))} | ${sum((x) => x.hallucinatedLines)} | **${sum((x) => x.wrongUnflagged)}** | ${wrong ? `${sum((x) => x.wrongFlagged)}/${wrong}` : "-"} | ${sum((x) => x.falseFlags)} | ${sum((x) => x.forbiddenHits.length)} |`,
    );
  }
  out.push("", "## Per case", "", "| Strategy | Case | CER | WER | Exact | Line recall | Errors | Halluc. | Misread | Wrong unflagged | Unreadable-marked | Quality | Verified | Consistency | Forbidden | Hallucinated examples |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of results) {
    const x = r.score;
    if (!x) {
      out.push(`| ${r.strategy} | ${r.case} | call failed |||||||||||||| |`);
      continue;
    }
    out.push(
      `| ${r.strategy} | ${r.case} | ${pct(x.cer)} | ${pct(x.wer)} | ${x.codeExact ? "yes" : "no"} | ${pct(x.lineRecall)} | ${pct(x.errorsExact)} | ${x.hallucinatedLines} | ${x.misreadLines} | ${x.wrongUnflagged} | ${x.unreadableMarkedLines} | ${r.quality} | ${r.verified} | ${r.consistency} | ${x.forbiddenHits.join(", ").replace(/\|/g, "\\|")} | ${x.hallucinatedExamples.map((e) => "`" + e.replace(/\|/g, "\\|").replace(/`/g, "'") + "`").join("<br>")} |`,
    );
  }
  out.push("", "Metrics: CER/WER on the code field vs ground truth (line endings, trailing spaces and blank-line runs normalised; indentation kept). A wrong line is *hallucinated* if its best similarity to every ground-truth line is below 0.6, otherwise *misread*. *Wrong lines shown as verified* = wrong lines neither flagged in `uncertain_lines` nor covered by `code_verified=false`; target 0.");
  return out.join("\n");
}

main().catch((e) => {
  writeFileSync(join(ROOT, "results", "results.json"), JSON.stringify(results, null, 1));
  writeFileSync(join(ROOT, "results", "report.md"), report());
  console.error(`stopped: ${(e as Error).message ?? e}`);
  process.exit(1);
});
