# Extraction eval report

> Historical report from the retired image-to-vision pipeline. These metrics do not measure the current Python PaddleOCR + text-only OpenRouter pipeline. Run `npm run eval -- --probe-sample=2` with the OCR service configured to generate current results.

Model: nvidia/nemotron-3.5-super-vl:free

## Strategies

- **A**: v1 prompt, temp 0.6 (old production)
- **B**: v1 prompt, temp 0.1 (temperature only) (only blur-slight, blur-moderate, blur-heavy)
- **C**: v2 prompt, temp 0.1, no probe
- **D**: v2 prompt, temp 0.1 + probe at 0.8 (always)

## Summary (mean over cases scored)

| Strategy | Cases | CER | WER | Code exact | Line recall | Indent acc. | Errors exact | Identifiers | Hallucinated lines | **Wrong lines shown as verified** | Wrong lines flagged | False flags | Forbidden hits |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| D | 5 | 22.1% | 23.5% | 0/5 | 66.1% | 79.8% | 86.7% | 95.0% | 5 | **0** | 17/17 | 2 | 2 |

## Per case

| Strategy | Case | CER | WER | Exact | Line recall | Errors | Halluc. | Misread | Wrong unflagged | Unreadable-marked | Quality | Verified | Consistency | Forbidden | Hallucinated examples |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| D | blur-moderate | 23.1% | 13.3% | no | 100.0% | 100.0% | 1 | 0 | 0 | 0 | clear | false | unstable |  | `from langchain_community.document_loaders import PyPDFLoader` |
| D | blur-heavy | 35.9% | 56.7% | no | 50.0% | 33.3% | 4 | 1 | 0 | 0 | blurry | false | unstable | __name__ | `import os`<br>`if __name__ == "__main__":`<br>`feedback = load_pdf("feedback.pdf")`<br>`print("Loaded", len(feedback), "documents")` |
| D | mixed | 0.8% | 0.0% | no | 84.6% | 100.0% | 0 | 2 | 0 | 0 | clear | false | unstable |  |  |
| D | incomplete | 11.0% | 4.2% | no | 12.5% | 100.0% | 0 | 7 | 0 | 0 | clear | false | unstable | "local" |  |
| D | misleading | 39.6% | 43.3% | no | 83.3% | 100.0% | 0 | 2 | 0 | 0 | clear | false | unstable |  |  |

Metrics: CER/WER on the code field vs ground truth (line endings, trailing spaces and blank-line runs normalised; indentation kept). A wrong line is *hallucinated* if its best similarity to every ground-truth line is below 0.6, otherwise *misread*. *Wrong lines shown as verified* = wrong lines neither flagged in `uncertain_lines` nor covered by `code_verified=false`; target 0.