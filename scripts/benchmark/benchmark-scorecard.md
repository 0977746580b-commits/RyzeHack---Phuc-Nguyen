# AcadeLingo Groq benchmark — Scorecard

## Content review (separate from automatic validation)

Content scores use the 0–100 rubric and reference passages, translations, concept definitions, and feedback answers in [dataset.js](dataset.js). A dash means no assessment, not zero. Heuristic scores in the raw JSON are separate indicators based on keyword and structural checks: they do not establish factual correctness, fluency, or teaching quality.

| Model | Reviewed primary responses | Source fidelity (25%) | Academic accuracy (25%) | Target-language quality (20%) | Question quality (20%) | Teaching usefulness (10%) | Weighted / 100 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `openai/gpt-oss-20b` | 4 | 90.8 | 93.0 | 29.3 | 59.5 | 57.3 | 69.4 |
| `openai/gpt-oss-120b` | 5 | 98.4 | 97.0 | 59.2 | 79.8 | 74.6 | 84.1 |
| `qwen/qwen3.8-27b` | 1 | 97.0 | 94.0 | 0.0 | 91.0 | 73.0 | 73.3 |

Review method: One offline assistant review against the synthetic sources and reference answers. Reviews are not blind, calibrated, or independently replicated; only app-valid primary responses were eligible.. Aggregate scores reflect the reviewed outputs only; they are not a head-to-head rank when the reviewed tasks differ.

### Feedback-only content scores

| Model | Reviewed feedback / primary attempted | Weighted / 100 |
| --- | --- | --- |
| `openai/gpt-oss-20b` | 3/3 | 65.9 |
| `openai/gpt-oss-120b` | 3/3 | 92.0 |
| `qwen/qwen3.8-27b` | 1/3 | 73.3 |

## Per-task validation

| Task | Category | `openai/gpt-oss-20b` | `openai/gpt-oss-120b` | `qwen/qwen3.8-27b` |
| --- | --- | --- | --- | --- |
| `econ-en-ja:analyze` | A-B-C:analyze | HTTP 400 · 4106 ms | HTTP 400 · 10109 ms | Skipped: output cap |
| `econ-en-ja:diagnostic` | D:diagnostic | Grounding fail · 2885 ms | Grounding fail · 4969 ms | Skipped: output cap |
| `econ-en-ja:learn` | E:learn-reading | Pass · 1416 ms | Pass · 2141 ms | Skipped: output cap |
| `econ-en-ja:transfer` | F:transfer-application | Grounding fail · 2252 ms | Grounding fail · 5092 ms | Skipped: output cap |
| `econ-en-ja:feedback` | G:feedback-incorrect-conceptual-confusion | Pass · 1065 ms | Pass · 723 ms | Pass · 532 ms |
| `bio-en-es:analyze` | A-B-C:analyze | HTTP 400 · 5101 ms | HTTP 400 · 8727 ms | Skipped: output cap |
| `bio-en-es:diagnostic` | D:diagnostic | HTTP 400 · 4200 ms | Grounding fail · 3847 ms | Skipped: output cap |
| `bio-en-es:learn` | E:learn-terminology | HTTP 400 · 2061 ms | Pass · 2119 ms | Skipped: output cap |
| `bio-en-es:transfer` | F:transfer-reading | Grounding fail · 1224 ms | Grounding fail · 4383 ms | Skipped: output cap |
| `bio-en-es:feedback` | G:feedback-correct-complete-spanish | Pass · 1276 ms | Pass · 1232 ms | HTTP 400 · 948 ms |
| `art-ar-fr:analyze` | A-B-C:analyze | HTTP 400 · 5752 ms | Grounding fail · 4468 ms | Skipped: output cap |
| `art-ar-fr:diagnostic` | D:diagnostic | Grounding fail · 2733 ms | Grounding fail · 3513 ms | Skipped: output cap |
| `art-ar-fr:learn` | E:learn-instructions | HTTP 400 · 1156 ms | Grounding fail · 4005 ms | Skipped: output cap |
| `art-ar-fr:transfer` | F:transfer-instructions | Grounding fail · 3588 ms | Grounding fail · 6364 ms | Skipped: output cap |
| `art-ar-fr:feedback` | G:feedback-wrong-response-language | Pass · 667 ms | Pass · 999 ms | HTTP 400 · 881 ms |
| `econ-en-ja:diagnostic-repeat` | Consistency:diagnostic-repeat | HTTP 400 · 3076 ms | Grounding fail · 5822 ms | Skipped: output cap |
| `bio-en-es:feedback-repeat` | Consistency:feedback-repeat | Pass · 842 ms | Pass · 1715 ms | HTTP 400 · 1095 ms |

## Content review notes

- `openai/gpt-oss-20b` / `econ-en-ja:learn`: Preserves the break-even definition and keys total contribution margin equal to fixed costs. Supplies one of four requested items, the source states the answer directly, and the explanation is Japanese rather than preferred English.
- `openai/gpt-oss-120b` / `econ-en-ja:learn`: The keyed condition is right, but the explanation's parenthetical formula is ambiguous. Passage, prompt and choices are English instead of Japanese; their translations are reversed. Only one of four requested items, and the passage gives the answer.
- `openai/gpt-oss-20b` / `econ-en-ja:feedback`: Correctly rejects the answer and computes 300 yen and 200 cups, but misstates the student's calculation as price divided by variable cost rather than fixed cost divided by price. Explanation is Japanese, not English.
- `openai/gpt-oss-120b` / `econ-en-ja:feedback`: Accurately identifies the student's 60,000/500 error and works both required steps to 200 cups, but explains them in Japanese instead of English.
- `qwen/qwen3.8-27b` / `econ-en-ja:feedback`: Correctly rejects division by price and gives the missing 300-yen denominator. It does not give the final 200-cup result and replies in Japanese instead of English.
- `openai/gpt-oss-120b` / `bio-en-es:learn`: Definition-to-term item correctly keys enzima with plausible subject distractors. The prompt and choices use the correct languages, but the explanation is Spanish instead of English and the model returns one of four requested items.
- `openai/gpt-oss-20b` / `bio-en-es:feedback`: Correctly accepts the Spanish answer and identifies both rubric criteria. The explanation is Spanish, not English, and names no concrete next step.
- `openai/gpt-oss-120b` / `bio-en-es:feedback`: Accurately confirms both rubric criteria in English, but does not give the requested specific improvement.
- `openai/gpt-oss-20b` / `art-ar-fr:feedback`: Explains the correct horizon and convergence content in Arabic, but accepts an Arabic answer where French is explicitly required. No next step is given.
- `openai/gpt-oss-120b` / `art-ar-fr:feedback`: Recognizes the answer is academically correct but not in the required French, explains that in Arabic, and gives the specific next step. The verdict is acceptable under this fixture.
