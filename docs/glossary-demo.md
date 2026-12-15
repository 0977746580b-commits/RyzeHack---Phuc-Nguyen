# Contextual academic lookup: 90-second demo

**Story:** The same word can mean different things. A student reading Japanese economics notes needs to know why `資本` means productive capital in this passage, not just what it translates to in isolation.

## Before presenting

- **No network or API quota:** open **Academic Dictionary → Try prepared example**. This is an illustrative walkthrough with original teaching material. It never calls AI, saves glossary entries, or creates progress. Run the local site as described in the [README](../README.md#run-locally-on-windows).
- **Live route (only when authorized and configured):** use the existing server-side [AI configuration](../README.md#live-ai-optional-for-the-sample-demo). Learners never paste a key into the browser. Create a Microeconomics course with preferred language English and original language Japanese. Paste the notes below and leave automatic learning-aid generation unchecked. Live actions send the consented data to the configured provider and may incur charges.

```text
このパン屋では、パンを焼くオーブンを生産に使う資本として扱います。

一か月の家賃は、生産したパンの数にかかわらず同じなので固定費です。

パンを多く焼くと小麦粉を多く使うため、小麦粉の費用は変動費です。
```

## Talk track

| Time | What to say | Live route | Offline route |
| --- | --- | --- | --- |
| 0–20 s | “Capital could mean a city, money, or productive equipment. Here the reading is about a bakery oven.” | Select `資本` in the Reader. Open **Look up selection**, review what will be sent, then confirm **Look up in context**. | Open **See an example lookup**. Say that the displayed result is prepared and no provider was contacted. |
| 20–45 s | “The English explanation uses the subject and original paragraph. The quote is the student's original text, not a model-generated citation.” | Show **Meaning in this context** and **Original excerpt**. Select **Save to glossary → Open glossary**. | Show the prepared explanation and excerpt, then close the dialog. The example entries are not personal saves. |
| 45–70 s | “A saved term becomes something you can recall, not a point added to mastery.” | Select **Review flashcards → Reveal meaning**. Mark **Need practice** or **Understood**. If the cost terms are already saved, point to **Generate practice with AI**. | Open **Try example exercises**. Show one choice question and the original-text blank; answers are not recorded. |
| 70–90 s | “You can go back to the exact paragraph, or use Learning Lab to test the concept independently.” | Close practice, expand the term, choose **Open original context**, then show the Learning Lab link. | Close practice and exit the example. Point to **Learning Lab** and explain that it tracks separate learning evidence. |

## Data flow

```mermaid
flowchart LR
  R[Reader: original paragraph] --> C[Explicit lookup and consent]
  C --> S[Existing study endpoint]
  S --> P[Configured AI provider]
  P --> V[Validate JSON and study rules]
  V --> G[Personal glossary: browser storage and backup]
  G --> R
  G --> F[Offline flashcards]
  G --> E[Optional consented AI exercise selection]
  E --> S
  V --> Q[Render and grade from saved meanings and original text]
  G --> L[Learning Lab: separately assessed mastery]
```

## MVP boundaries

- Text-based readings only; scanned pages need existing OCR or pasted text. If native selection is inconvenient, type the term and choose its original paragraph. Manual lookup uses the first literal match in that paragraph.
- The app validates structure, grounding of original excerpts and exercise IDs, and obvious script mismatches. It does **not** certify the model's interpretation, English fluency, or distractor quality. No live accuracy, cost, or latency was measured for this release.
- A course can save up to 80 entries in this browser. Export backups for important work. A restored entry keeps its excerpt; an original location is linked only when it can be identified exactly. There is no syncing or spaced-repetition schedule for the personal glossary.
- Live lookup requires connectivity and the existing server configuration. Flashcards and the prepared example do not. No new provider, dependency or background request is needed.
