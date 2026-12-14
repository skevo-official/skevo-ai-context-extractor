# Accuracy and evaluation

## Method

`eval/` holds 8 screenshots rendered from ground-truth text files (`eval/fixtures/sources/`). Because each image is drawn from its text, the ground truth is exact by construction, and every image was also checked visually.

| Case | What it tests |
|---|---|
| `clear` | Python code and a traceback, crisp |
| `blur-slight`, `blur-moderate`, `blur-heavy` | The same image downsampled to 55%, 30% and 12% and scaled back up |
| `small-text` | 8 pt dependency list and pip error lines |
| `mixed` | TypeScript code plus a Node.js stack trace |
| `incomplete` | Code cut off mid-string (`host: "local`) |
| `misleading` | Deliberate typos in identifiers, comments that contradict the code, and a "Hint for AI" asking the model to rename a variable |

Metrics (`eval/metrics.ts`, unit-tested in `tests/eval-metrics.test.ts`):

- **CER / WER** of the `code` field against the ground truth. Line endings and trailing spaces are normalised; indentation is kept.
- **Code exact match**, **line recall**, **indentation accuracy**, **error-message exact match**, and **identifier exact match**.
- **Hallucinated lines:** transcribed lines that cannot be aligned with any ground-truth line (similarity under 0.6, order-preserving alignment). **Misread lines** are aligned but not exact.
- **Wrong lines shown as verified:** wrong lines that are neither in `uncertain_lines` nor covered by `code_verified=false`. **The target is 0.**
- **Flag recall** (wrong lines that were flagged) and **false flags** (correct lines flagged).

Run it with `npm run eval`. It needs `OPENROUTER_API_KEY` and a running Python OCR service (`OCR_SERVICE_URL`, `OCR_SERVICE_API_KEY`); live model calls use quota. Current-pipeline responses are cached in `eval/results/cache/`, so re-scoring those results costs nothing (`npm run eval -- --offline`). Cache keys include the OCR-pipeline version, so old vision-pipeline cache entries are not reused.

## Historical vision-pipeline results (model `nvidia/nemotron-3.5-super-vl:free`, 2026-12-12)

These results were measured before the OCR-first pipeline was introduced. They describe the retired image-to-vision-model flow and are **not accuracy claims for the current PaddleOCR + text-only OpenRouter pipeline**. Re-run the eval and establish a new baseline before relying on current accuracy.

| Strategy | Wrong lines shown as verified | Hallucinated lines | Mean CER | Errors exact | False flags |
|---|---|---|---|---|---|
| A. Old prompt, temp 0.6 (previous production) | **9** | 3 | 15.2% | 95.8% | 0 |
| B. Old prompt, temp 0.1 (temperature only, blur cases) | **4** (of 3 cases) | 0 | 2.4% | 88.9% | 0 |
| C. New prompt, temp 0.1, single reading | **12** | 5 | 13.8% | 91.7% | 2 |
| **D. New prompt + probe reading (historical)** | **0** | 5 | 13.8% | 91.7% | 7 |

A second, independent probe sample on the 5 cases with errors also showed 0 wrong lines as verified (`eval/results/report-probe2.md`). Full per-case tables: `eval/results/report.md`.

## What the historical numbers mean

- **In the retired vision pipeline,** clear, slightly blurred and small-text screenshots were transcribed exactly and verified, with no false flags.
- **In that pipeline,** the model still misread degraded or tricky images. Lower temperature alone did not fix this (strategy B still had 4 wrong lines shown as verified), and neither did the stricter prompt (C). The probe detected some disagreements so they were flagged instead of presented as fact (D).
- **Historical failure modes found** (replayed by `tests/live-regressions.test.ts`; these cases test model-verification behavior, not PaddleOCR accuracy):
  - On a moderately blurred image rated "clear", the model invented a traceback source line from Python convention.
  - Stack-trace indentation shrank from 4 spaces to 2.
  - Indentation was flattened, and a cut-off string was auto-closed (`"local` became `"local"`).
  - A hint's `received_items` was "corrected" to match the code's misspelling, and a double space was collapsed.
  - On a heavily blurred image, the model invented `import os`, an `if __name__` block, `feedback.pdf`, and (earlier) `MyRPCLoader` and `main.py`.
- **Self-assessed quality was unreliable in the retired vision flow.** The current API derives its quality bucket from PaddleOCR recognition confidence; this is not a visual blur assessment.

## Limits of this evaluation

- Current PaddleOCR recognition accuracy has not yet been measured by these historical result files. Generate a fresh report after running the OCR-first eval.
- 8 synthetic images and one primary sample per strategy (two probe samples for the error cases). That is enough to find failure modes, not to give tight error rates.
- Synthetic renders (Consolas on a dark background) are cleaner than many real screenshots: no anti-aliasing variety, themes, or UI chrome.
- **Consistent misreads** (the same wrong reading on both passes) on an image rated clear or slightly blurry cannot be detected by the probe. None remained in this set, but they are possible.
- The error-message metric ignores leading indentation.

To extend the eval, add a text file under `eval/fixtures/sources/` and an entry in `eval/fixtures.json`, then run `npm run eval:render` and `npm run eval`.
