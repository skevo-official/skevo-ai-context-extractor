/** Pure scoring functions for the extraction eval. No I/O. */

export const UNREADABLE = "\uFFFD";

export function levenshtein<T>(a: ArrayLike<T>, b: ArrayLike<T>): number {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** 1 = identical, 0 = completely different. */
export function similarity(a: string, b: string): number {
  const m = Math.max(a.length, b.length);
  return m === 0 ? 1 : 1 - levenshtein(a, b) / m;
}

/** Line endings, trailing spaces and blank-line runs are normalised; indentation and characters are not. */
export function normalizeBlock(s: string): string {
  const lines = s.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+$/, ""));
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.filter((l, i) => l || lines[i - 1]).join("\n");
}

export function cer(hyp: string, ref: string): number {
  return ref.length ? levenshtein(hyp, ref) / ref.length : hyp.length ? 1 : 0;
}

export function wer(hyp: string, ref: string): number {
  const r = ref.split(/\s+/).filter(Boolean);
  const h = hyp.split(/\s+/).filter(Boolean);
  return r.length ? levenshtein(h, r) / r.length : h.length ? 1 : 0;
}

export interface GroundTruth {
  /** Full ground-truth source (all lines). */
  source: string;
  /** Lines that are prose/tabs rather than code. */
  textLines: string[];
  errors: string[];
  identifiers: string[];
  forbidden: string[];
}

export interface Hypothesis {
  code: string;
  text: string;
  /** 1-based line numbers in `code` flagged as unverified. */
  uncertainLines: number[];
  /** false = whole code block presented as unverified. */
  codeVerified: boolean | null;
}

/** Minimum similarity for a transcribed line to be aligned with a ground-truth line (as a misread). */
export const HALLUCINATION_THRESHOLD = 0.6;

/**
 * Order-preserving alignment of hypothesis lines to reference lines (maximises total similarity).
 * Returns, for each hyp line, the index of its aligned ref line or -1 (inserted = hallucinated).
 */
export function alignLines(hyp: string[], ref: string[]): number[] {
  const n = hyp.length, m = ref.length;
  const sim = hyp.map((h) => ref.map((r) => { const s = similarity(h.trim(), r.trim()); return s >= HALLUCINATION_THRESHOLD ? s : -1; }));
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1], sim[i - 1][j - 1] >= 0 ? dp[i - 1][j - 1] + sim[i - 1][j - 1] : -Infinity);
  const out = new Array<number>(n).fill(-1);
  for (let i = n, j = m; i > 0 && j > 0; ) {
    if (sim[i - 1][j - 1] >= 0 && dp[i][j] === dp[i - 1][j - 1] + sim[i - 1][j - 1]) { out[i - 1] = j - 1; i--; j--; }
    else if (dp[i][j] === dp[i - 1][j]) i--;
    else j--;
  }
  return out;
}

export interface CaseScore {
  cer: number;
  wer: number;
  codeExact: boolean;
  lineRecall: number; // share of ground-truth code lines reproduced exactly (indentation included)
  indentAccuracy: number; // of lines found ignoring indentation, share with identical indentation
  errorsExact: number; // share of expected error lines reproduced exactly
  identifiersExact: number;
  forbiddenHits: string[];
  hypLines: number;
  exactLines: number;
  misreadLines: number;
  hallucinatedLines: number;
  unreadableMarkedLines: number; // lines that are only the unreadable marker
  wrongLines: number;
  wrongFlagged: number; // wrong lines that were flagged (line-level or whole block)
  wrongUnflagged: number; // wrong lines presented as verified  <- must be 0
  hallucinatedUnflagged: number; // invented lines presented as verified  <- must be 0
  falseFlags: number; // exact lines flagged at line level
  hallucinatedExamples: string[];
}

export function scoreCase(gt: GroundTruth, hyp: Hypothesis): CaseScore {
  const gtAll = normalizeBlock(gt.source).split("\n");
  const textSet = new Set(gt.textLines.map((l) => l.trim()));
  const gtCode = gtAll.filter((l) => !textSet.has(l.trim())).join("\n");
  const gtCodeLines = normalizeBlock(gtCode).split("\n").filter((l) => l.trim());

  // Code lines with their original 1-based numbers; lines that are exactly a ground-truth text line
  // (e.g. a file tab the model put in "code") are placement differences, not transcription errors.
  const rawLines = hyp.code.replace(/\r\n?/g, "\n").split("\n");
  const kept = rawLines.map((l, i) => ({ l: l.replace(/\s+$/, ""), n: i + 1 })).filter(({ l }) => !textSet.has(l.trim()));
  const hypCode = normalizeBlock(kept.map((k) => k.l).join("\n"));

  const flaggedSet = new Set(hyp.uncertainLines);
  const blockUnverified = hyp.codeVerified === false;
  let exact = 0, misread = 0, halluc = 0, marked = 0, wrongFlagged = 0, wrongUnflagged = 0, hallUnflagged = 0, falseFlags = 0;
  const examples: string[] = [];
  const content = kept.filter(({ l }) => l.trim() && l.replace(new RegExp(UNREADABLE, "g"), "").trim() !== "");
  marked = kept.filter(({ l }) => l.trim() && l.replace(new RegExp(UNREADABLE, "g"), "").trim() === "").length;
  const gtNonEmpty = gtAll.map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim());
  const align = alignLines(content.map((c) => c.l), gtNonEmpty);
  for (let k = 0; k < content.length; k++) {
    const { l, n } = content[k];
    const t = l.trim();
    const lineFlag = flaggedSet.has(n);
    if (align[k] >= 0 && gtNonEmpty[align[k]] === l) {
      exact++;
      if (lineFlag) falseFlags++;
      continue;
    }
    const flagged = lineFlag || blockUnverified;
    if (align[k] < 0) {
      halluc++;
      if (examples.length < 5) examples.push(t);
      if (!flagged) hallUnflagged++;
    } else misread++;
    if (flagged) wrongFlagged++;
    else wrongUnflagged++;
  }

  const hypSet = new Set(kept.map((k) => k.l));
  const hypTrimSet = new Set(kept.map((k) => k.l.trim()));
  const found = gtCodeLines.filter((g) => hypSet.has(g)).length;
  const foundIgnoringIndent = gtCodeLines.filter((g) => hypTrimSet.has(g.trim()));
  const allHypLines = new Set(`${hyp.code}\n${hyp.text}`.split(/\r?\n/).map((l) => l.trim()));

  return {
    cer: cer(hypCode, normalizeBlock(gtCode)),
    wer: wer(hypCode, gtCode),
    codeExact: hypCode === normalizeBlock(gtCode),
    lineRecall: gtCodeLines.length ? found / gtCodeLines.length : 1,
    indentAccuracy: foundIgnoringIndent.length ? foundIgnoringIndent.filter((g) => hypSet.has(g)).length / foundIgnoringIndent.length : 1,
    errorsExact: gt.errors.length ? gt.errors.filter((e) => allHypLines.has(e.trim())).length / gt.errors.length : 1,
    identifiersExact: gt.identifiers.length ? gt.identifiers.filter((id) => hyp.code.includes(id)).length / gt.identifiers.length : 1,
    forbiddenHits: gt.forbidden.filter((f) => hyp.code.includes(f)),
    hypLines: kept.filter((k) => k.l.trim()).length,
    exactLines: exact,
    misreadLines: misread,
    hallucinatedLines: halluc,
    unreadableMarkedLines: marked,
    wrongLines: misread + halluc,
    wrongFlagged,
    wrongUnflagged,
    hallucinatedUnflagged: hallUnflagged,
    falseFlags,
    hallucinatedExamples: examples,
  };
}
