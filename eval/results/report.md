# Extraction eval report

> Historical report from the retired image-to-vision pipeline. These metrics do not measure the current Python PaddleOCR + text-only OpenRouter pipeline. Run `npm run eval` with the OCR service configured to generate current results.

Model: nvidia/nemotron-3.5-super-vl:free

## Strategies

- **A**: v1 prompt, temp 0.6 (old production)
- **B**: v1 prompt, temp 0.1 (temperature only) (only blur-slight, blur-moderate, blur-heavy)
- **C**: v2 prompt, temp 0.1, no probe
- **D**: v2 prompt, temp 0.1 + probe at 0.8 (always)

## Summary (mean over cases scored)

| Strategy | Cases | CER | WER | Code exact | Line recall | Indent acc. | Errors exact | Identifiers | Hallucinated lines | **Wrong lines shown as verified** | Wrong lines flagged | False flags | Forbidden hits |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A | 8 | 15.2% | 21.7% | 1/8 | 71.4% | 100.0% | 95.8% | 90.6% | 3 | **9** | 0/9 | 0 | 1 |
| B | 3 | 2.4% | 5.6% | 1/3 | 83.3% | 100.0% | 88.9% | 91.7% | 0 | **4** | 0/4 | 0 | 1 |
| C | 8 | 13.8% | 14.7% | 3/8 | 78.8% | 87.4% | 91.7% | 96.9% | 5 | **12** | 5/17 | 2 | 2 |
| D | 8 | 13.8% | 14.7% | 3/8 | 78.8% | 87.4% | 91.7% | 96.9% | 5 | **0** | 17/17 | 7 | 2 |

## Per case

| Strategy | Case | CER | WER | Exact | Line recall | Errors | Halluc. | Misread | Wrong unflagged | Unreadable-marked | Quality | Verified | Consistency | Forbidden | Hallucinated examples |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A | clear | 0.0% | 0.0% | yes | 100.0% | 100.0% | 0 | 0 | 0 | 0 | n/a | true | not_run |  |  |
| A | blur-slight | 6.4% | 10.0% | no | 87.5% | 100.0% | 0 | 0 | 0 | 0 | n/a | true | not_run |  |  |
| A | blur-moderate | 52.7% | 63.3% | no | 50.0% | 100.0% | 0 | 0 | 0 | 0 | n/a | true | not_run |  |  |
| A | blur-heavy | 8.5% | 20.0% | no | 62.5% | 66.7% | 1 | 2 | 3 | 0 | n/a | true | not_run |  | `# execution flow` |
| A | small-text | 19.1% | 11.1% | no | 50.0% | 100.0% | 0 | 0 | 0 | 0 | n/a | true | not_run |  |  |
| A | mixed | 0.2% | 0.0% | no | 100.0% | 100.0% | 0 | 0 | 0 | 0 | n/a | true | not_run |  |  |
| A | incomplete | 3.7% | 12.5% | no | 87.5% | 100.0% | 2 | 1 | 3 | 0 | n/a | true | not_run | "local" | `}`<br>`}` |
| A | misleading | 31.3% | 56.7% | no | 33.3% | 100.0% | 0 | 3 | 3 | 0 | n/a | true | not_run |  |  |
| B | blur-slight | 0.7% | 0.0% | no | 100.0% | 100.0% | 0 | 0 | 0 | 0 | n/a | true | not_run |  |  |
| B | blur-moderate | 0.0% | 0.0% | yes | 100.0% | 100.0% | 0 | 0 | 0 | 0 | n/a | true | not_run |  |  |
| B | blur-heavy | 6.4% | 16.7% | no | 50.0% | 66.7% | 0 | 4 | 4 | 0 | n/a | true | not_run | MyRPCLoader |  |
| C | clear | 0.0% | 0.0% | yes | 100.0% | 100.0% | 0 | 0 | 0 | 0 | clear | true | not_run |  |  |
| C | blur-slight | 0.0% | 0.0% | yes | 100.0% | 100.0% | 0 | 0 | 0 | 0 | clear | true | not_run |  |  |
| C | blur-moderate | 23.1% | 13.3% | no | 100.0% | 100.0% | 1 | 0 | 1 | 0 | clear | true | not_run |  | `from langchain_community.document_loaders import PyPDFLoader` |
| C | blur-heavy | 35.9% | 56.7% | no | 50.0% | 33.3% | 4 | 1 | 0 | 0 | blurry | false | not_run | __name__ | `import os`<br>`if __name__ == "__main__":`<br>`feedback = load_pdf("feedback.pdf")`<br>`print("Loaded", len(feedback), "documents")` |
| C | small-text | 0.0% | 0.0% | yes | 100.0% | 100.0% | 0 | 0 | 0 | 0 | clear | true | not_run |  |  |
| C | mixed | 0.8% | 0.0% | no | 84.6% | 100.0% | 0 | 2 | 2 | 0 | clear | true | not_run |  |  |
| C | incomplete | 11.0% | 4.2% | no | 12.5% | 100.0% | 0 | 7 | 7 | 0 | clear | true | not_run | "local" |  |
| C | misleading | 39.6% | 43.3% | no | 83.3% | 100.0% | 0 | 2 | 2 | 0 | clear | true | not_run |  |  |
| D | clear | 0.0% | 0.0% | yes | 100.0% | 100.0% | 0 | 0 | 0 | 0 | clear | true | stable |  |  |
| D | blur-slight | 0.0% | 0.0% | yes | 100.0% | 100.0% | 0 | 0 | 0 | 0 | clear | true | stable |  |  |
| D | blur-moderate | 23.1% | 13.3% | no | 100.0% | 100.0% | 1 | 0 | 0 | 0 | clear | false | unstable |  | `from langchain_community.document_loaders import PyPDFLoader` |
| D | blur-heavy | 35.9% | 56.7% | no | 50.0% | 33.3% | 4 | 1 | 0 | 0 | blurry | false | unstable | __name__ | `import os`<br>`if __name__ == "__main__":`<br>`feedback = load_pdf("feedback.pdf")`<br>`print("Loaded", len(feedback), "documents")` |
| D | small-text | 0.0% | 0.0% | yes | 100.0% | 100.0% | 0 | 0 | 0 | 0 | clear | true | stable |  |  |
| D | mixed | 0.8% | 0.0% | no | 84.6% | 100.0% | 0 | 2 | 0 | 0 | clear | false | unstable |  |  |
| D | incomplete | 11.0% | 4.2% | no | 12.5% | 100.0% | 0 | 7 | 0 | 0 | clear | false | unstable | "local" |  |
| D | misleading | 39.6% | 43.3% | no | 83.3% | 100.0% | 0 | 2 | 0 | 0 | clear | false | unstable |  |  |

Metrics: CER/WER on the code field vs ground truth (line endings, trailing spaces and blank-line runs normalised; indentation kept). A wrong line is *hallucinated* if its best similarity to every ground-truth line is below 0.6, otherwise *misread*. *Wrong lines shown as verified* = wrong lines neither flagged in `uncertain_lines` nor covered by `code_verified=false`; target 0.