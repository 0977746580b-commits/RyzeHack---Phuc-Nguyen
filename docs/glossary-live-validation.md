# Live validation: contextual lookup and vocabulary

**Status: prepared only. Do not run the live steps without explicit authorization.** The following sources are original synthetic teaching excerpts. Do not substitute real coursework or learner information. No deployment, provider change, model change, or benchmark run is required.

## Test inputs

Create a new local course for each case. Use English as the preferred language and the specified original language as the target language. Paste each block as one material with the indicated title, keeping blank lines between paragraphs. Leave **Generate translations, terms, and questions after saving** unchecked.

### L1 — Economics: opportunity cost and capital

Course: `Live validation — Economics`; subject: `Microeconomics`; target: `Japanese`; source title: `Bakery production choices`.

```text
パン屋は同じ時間帯にオーブンを一度だけ使えます。店はロールパンを焼くことにしました。次に有利な選択肢は食パンを焼くことで、その場合は追加費用を差し引いて四千円を得られます。ロールパンを選んだときの機会費用を考えます。

店はオーブンを購入し、毎朝その設備を使ってパンを焼きます。この授業では、生産に繰り返し使うオーブンを資本として扱います。レジにある現金はこの例の対象ではありません。
```

| Run | Select | Expected interpretation |
| --- | --- | --- |
| L1a | `機会費用`, paragraph 1 | **Opportunity cost**: value of the best alternative forgone. Here it is ¥4,000 net from baking the other bread, not the cost of the oven, the value of rolls, or the sum of all alternatives. |
| L1b | `資本`, paragraph 2 | **Capital** or **physical capital**: the oven is a productive asset used repeatedly. Do not substitute cash or a capital city. |

Save both entries only if they pass the criteria below. They are the inputs to V1.

### L2 — Finance: liquidity and leverage

Course: `Live validation — Finance`; subject: `Corporate finance`; target: `French`; source title: `Cash obligations and debt exposure`.

```text
Une entreprise doit verser ses salaires vendredi. Elle possède un terrain de grande valeur, mais ne peut pas le vendre à temps. Son compte bancaire contient toutefois assez d'argent pour payer les salaires. Le directeur examine la liquidité de l'entreprise à court terme.

Pour financer un nouveau magasin, l'entreprise emprunte une partie du prix au lieu de payer entièrement avec ses fonds propres. Les intérêts restent dus même si les ventes déçoivent. Le rapport explique comment cet effet de levier peut amplifier les gains ou les pertes des actionnaires.
```

| Run | Select | Expected interpretation |
| --- | --- | --- |
| L2a | `liquidité`, paragraph 1 | **Liquidity**: ability to meet near-term obligations with cash or resources available quickly. Cash can pay Friday's wages; valuable land does not help if it cannot be sold in time. Do not conflate liquidity with profitability, net worth, or long-term solvency. |
| L2b | `effet de levier`, paragraph 2 | **Financial leverage**: financing partly with debt can amplify both gains and losses for equity holders. Interest remains owed if sales disappoint. Do not promise higher returns or invent a leverage ratio. |

### L3 — Biology: cell differentiation

Course: `Live validation — Biology`; subject: `Developmental biology`; target: `Spanish`; source title: `Cell specialization in development`.

```text
Durante el desarrollo normal, algunas células precursoras se convierten en células musculares, y otras en células nerviosas. Aunque comparten esencialmente el mismo ADN, activan conjuntos distintos de genes y adquieren estructuras y funciones diferentes. Este proceso se llama diferenciación celular.
```

| Run | Select | Expected interpretation |
| --- | --- | --- |
| L3 | `diferenciación celular`, paragraph 1 | **Cell differentiation**: precursor cells acquire specialized features and functions; different gene expression can explain the muscle/nerve contrast even with essentially the same DNA. Do not confuse differentiation with cell division or require a change to the DNA sequence. |

## V1 — Vocabulary from saved glossary entries

Use the **Economics** glossary with exactly the two passing L1 entries. In **Academic Dictionary → Personal glossary**, choose that course. Select **Generate practice with AI**, review the consent, and select **Generate exercises** once.

- **Expected:** One or two cloze items. Two meanings are not enough for multiple choice (that needs one correct definition plus two distinct saved distractors). No new definitions, examples, or terms may be invented. Both supplied terms appear exactly once in their respective excerpts; if the model returns no valid exercise, flashcards should open, but record the generation as unsuccessful for this fixture.
- On each exercise, verify the displayed text before and after the blank matches the saved original exactly. Enter the exact original term in one item and, if a second is offered, enter the other term to check rejection. Confirm feedback reveals the saved meaning/excerpt; mark **Understood** or **Need practice** and check the review counter updates once for each graded item. Existing Learning Lab attempts/mastery must not change.
- If either L1 lookup fails quality review, skip V1 and record it as **blocked**, not as a failed generation or as an offline demo success.

## Pass criteria and recording

For every lookup, require all of the following:

1. **Usable delivery:** one successful `/api/study` response after consent, rendered as a definition. No request on selection or before consent. A rejected response must not appear as valid content. On a saved L1 occurrence, repeat the same lookup without consent once: it should show the saved definition with no additional request.
2. **Language and precision:** a correct English equivalent, concise meaning and academic explanation in English, with the selected term retained in its original language. The interpretation distinguishes the contextual sense from any relevant competing sense. These excerpts resolve the intended senses; unexplained or needless ambiguity fails the case. If evidence is genuinely insufficient for a particular claim, the explanation must not invent certainty.
3. **Grounding:** the displayed quotation must match the selected source paragraph exactly; if the result lists related terms, each must occur verbatim in that paragraph. The explanation must support the expected distinction with the evidence in the table, without invented facts, numbers, quotations, or citations. A valid JSON response alone is not enough. For saved L1 results, **Open original context** must return to the same source paragraph.

### What the offline English check can verify

Glossary lookup still checks script, output shape and verbatim source terms. For the three English-only fields (`equivalent`, `meaning`, and `explanation`), it can also reject clearly non-English prose using local grammatical markers for French, German, Spanish and Vietnamese. The check is independent of the source language; it never examines the original term or related terms for English. No dependency, API, or change to other study operations is needed.

The check abstains on fields under six word tokens. It looks for at least three distinct markers from one language, including two strong markers (or four markers including one strong marker), and at least 20% marker coverage. For paired quotations, it can recognize English grammar outside the quote or an English phrase such as `Cash coverage reflects` immediately before it. A fully quoted field is still checked as a whole, and a bare label such as `English:` is not enough to ignore markers inside a quotation.

- **False positives:** Short or unusual English framing around a long foreign expression can still be rejected, especially with unmatched, nested, or unrecognized quote marks. Related languages also share words and names.
- **False negatives:** A short foreign phrase such as `Der Wert`, prose with few recognizable markers, unaccented Vietnamese, or languages outside the marker lists can pass. Recognizable English framing can also mask longer foreign passages. Passing means only that the check found no clear mismatch, not that it established English fluency, translation accuracy, or factual grounding. The separate two-letter Latin check still applies to nonempty fields, so symbol-only equivalents remain a limitation.

Record the run ID, HTTP status/error code, approximate elapsed time, pass/fail/blocked, and a brief content-review note. Inspect only the local request and response if needed; do not export a HAR, copy headers or access codes, or include credentials in screenshots. Mark transport/configuration failures separately from schema failures and semantic failures. Passing these fixtures is not a measurement of overall model accuracy or real-world performance.

## Exact procedure after authorization

**Prerequisite:** The operator supplies a usable `AI_API_KEY` on the local server side (normal environment or the ignored local env file documented in the [README](../README.md#live-ai-optional-for-the-sample-demo)). For local development and hackathon testing, the primary configuration uses Groq (`AI_BASE_URL=https://api.groq.com/openai/v1` and `AI_STUDY_MODEL=openai/gpt-oss-120b` from `.env.example`); OpenAI (`https://api.openai.com/v1`, `gpt-4.1-mini`) remains an optional alternative with no automatic fallback. Do not paste the key into the app or share it. If configured, enter only the shared access code under **Settings → Live AI access**. Presence checks cannot establish that credentials, quota, or model permissions work. Keep `AI_STUDY_MODEL` fixed for the run once started.

1. In a terminal opened at the repository root, start Vite on a dedicated loopback origin:

   ```powershell
   npm run dev -- --host 127.0.0.1 --port 4178 --strictPort
   ```

2. Open `http://127.0.0.1:4178` in a fresh private browser window so the fixtures do not mix with existing courses. In DevTools → **Network**, enable **Preserve log** and filter to `/api/study`. Import the three fixtures as described above. Imports alone should generate **zero** study requests.
3. Run L1a, L1b, L2a, L2b, and L3 sequentially. Select exactly the listed term in the original paragraph or use **Look up term** and select the matching paragraph. Open the lookup dialog, verify consent is initially off, then approve and select **Look up in context** exactly once. Wait for the result and record it before moving on. Do not run the prepared example as a substitute for a live result.
4. Run V1 once if both L1 entries passed. Confirm the total is at most **six generation requests** (five lookups and one vocabulary request; combined server cap of **6,150 output tokens**, not measured usage; input billed separately). On a 401/403, quota error, 429, timeout, or unexpected cost, stop and record the result; do not retry or change providers. The app can map upstream credential/model errors to 503 with `provider_access`.
5. Stop only the local Vite process started for this run. Do not commit, push, deploy, or run the benchmark.
