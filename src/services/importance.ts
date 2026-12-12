import { INFO_TYPES, PRIORITIES, ImportantItemSchema, type ImportantItem } from "../schemas/extraction";

const ORDER = Object.fromEntries(PRIORITIES.map((p, i) => [p, i])) as Record<(typeof PRIORITIES)[number], number>;
const MAX_ITEMS = 50;

const ERROR_RE =
  /\b(\w*(?:Error|Exception)\b|Traceback|FATAL|panic:|segmentation fault|No module named|Cannot find|cannot find|not found|failed to|ENOENT|EACCES|ECONNREFUSED)/;
const WARN_RE = /\b(warn(?:ing)?|deprecated)\b/i;
const FILE_RE = /(?:[\w.-]+[\\/])*[\w.-]+\.(?:py|ts|tsx|js|jsx|mjs|json|md|ya?ml|toml|java|go|rs|c|cpp|h|hpp|cs|rb|php|sh|html|css|sql|txt|lock|env|ipynb)\b/g;
const IMPORT_RE = /^\s*(?:from\s+[\w.]+\s+import\s+.+|import\s+[\w.*{}, ]+(?:\s+from\s+['"].+['"])?;?|.*\brequire\(['"].+['"]\).*|use\s+[\w:]+;|#include\s*[<"].+[>"])\s*$/;
const FUNC_RE = /^\s*(?:export\s+)?(?:async\s+)?(?:def|function|class|fn|func)\s+\*?\s*([A-Za-z_]\w*)/;

function norm(s: string) {
  return s.replace(/\s+/g, " ").trim();
}

/** Rule-based candidates from visible text and code. */
function ruleItems(text: string, code: string): ImportantItem[] {
  const out: ImportantItem[] = [];
  const add = (content: string, priority: ImportantItem["priority"], type: ImportantItem["type"]) => {
    const c = content.trim();
    if (c) out.push({ content: c.slice(0, 300), priority, type, source: "visible", uncertain: false });
  };

  for (const line of `${text}\n${code}`.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (ERROR_RE.test(line)) add(line, "critical", "error");
    else if (WARN_RE.test(line)) add(line, "medium", "log");
  }
  for (const line of code.split(/\r?\n/)) {
    if (IMPORT_RE.test(line)) add(line, "high", "dependency");
    const f = FUNC_RE.exec(line);
    if (f) add(f[1], "high", "function");
  }
  for (const m of `${text}\n${code}`.matchAll(FILE_RE)) add(m[0], "high", "file");
  return out;
}

/** Validates model hints one by one; invalid ones are dropped, not fatal. */
function modelItems(hints: unknown[], visible: string): ImportantItem[] {
  const hay = norm(visible).toLowerCase();
  const out: ImportantItem[] = [];
  for (const h of hints) {
    if (!h || typeof h !== "object") continue;
    const r = ImportantItemSchema.pick({ content: true, priority: true, type: true }).safeParse(h);
    if (!r.success || !r.data.content.trim()) continue;
    const found = hay.includes(norm(r.data.content).toLowerCase());
    // Content not literally visible = AI interpretation, never presented as extracted text.
    out.push({ ...r.data, content: r.data.content.trim(), source: found ? "visible" : "interpretation", uncertain: false });
  }
  return out;
}

export interface ImportanceInput {
  text: string;
  code: string;
  modelHints: unknown[];
  uncertain: string[];
  /** Lines the cleaner removed; kept as LOW items so nothing is lost. */
  removedLines: string[];
}

export function identifyImportance(i: ImportanceInput): ImportantItem[] {
  const items = [...modelItems(i.modelHints, `${i.text}\n${i.code}`), ...ruleItems(i.text, i.code)];

  if (i.code.trim() && !items.some((x) => x.priority === "critical" && x.type === "code"))
    items.push({ content: i.code.trim().slice(0, 800), priority: "critical", type: "code", source: "visible", uncertain: false });

  for (const u of i.uncertain) items.push({ content: u, priority: "medium", type: "other", source: "interpretation", uncertain: true });
  for (const l of i.removedLines.slice(0, 10)) items.push({ content: l, priority: "low", type: "ui", source: "visible", uncertain: false });

  // Dedupe by content: keep the highest priority, and prefer "visible" on ties.
  const best = new Map<string, ImportantItem>();
  for (const it of items) {
    const k = norm(it.content).toLowerCase();
    const cur = best.get(k);
    if (!cur || ORDER[it.priority] < ORDER[cur.priority] || (ORDER[it.priority] === ORDER[cur.priority] && it.source === "visible" && cur.source !== "visible"))
      best.set(k, it);
  }
  return [...best.values()].sort((a, b) => ORDER[a.priority] - ORDER[b.priority]).slice(0, MAX_ITEMS);
}

export { INFO_TYPES };
