/**
 * Rule-based cleaning. Source code is NEVER modified: only the prose "text" field is cleaned,
 * and every removed line is reported so nothing disappears silently.
 */

// Conservative: exact-match chrome that carries no technical meaning.
const NOISE_LINES = new Set(
  [
    "menu", "home", "skip to content", "toggle navigation", "close", "back", "next", "previous",
    "share", "like", "follow", "subscribe", "sign in", "log in", "sign up", "accept cookies",
    "accept all", "reject all", "cookie settings", "privacy policy", "terms of service",
  ].map((s) => s.toLowerCase()),
);

export interface CleanResult {
  text: string;
  code: string; // identical to the input
  removed: { line: string; reason: "duplicate" | "ui_noise" | "duplicate_of_code" }[];
}

export function cleanContent(text: string, code: string): CleanResult {
  const codeLines = new Set(code.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= 4));
  const seen = new Set<string>();
  const kept: string[] = [];
  const removed: CleanResult["removed"] = [];

  for (const rawLine of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.replace(/[ \t]+$/g, "").replace(/\t/g, "  ");
    const key = line.trim();
    if (!key) {
      kept.push(""); // blank lines collapsed below
      continue;
    }
    if (NOISE_LINES.has(key.toLowerCase())) {
      removed.push({ line: key, reason: "ui_noise" });
      continue;
    }
    if (codeLines.has(key)) {
      removed.push({ line: key, reason: "duplicate_of_code" });
      continue;
    }
    if (key.length >= 4 && seen.has(key)) {
      removed.push({ line: key, reason: "duplicate" });
      continue;
    }
    seen.add(key);
    kept.push(line);
  }

  const cleaned = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { text: cleaned, code, removed };
}
