# AcadeLingo

**Learn beyond language barriers.** Learn the subject. Bridge the language. Study independently. AcadeLingo is an Accessible Education hackathon MVP for studying academic material in a new language without assuming that a language barrier is a knowledge gap.

## Run locally on Windows

Requires Node.js 22.12 or later (22.x LTS recommended) and npm. No account or key is needed for the two sample courses.

```powershell
npm ci
```

```powershell
npm run dev
```

Open the localhost URL printed by Vite. To check the app before submission:

```powershell
npm test
```

```powershell
npm run build
```

```powershell
npm run preview
```

## Try the Guided Demo

1. Click **Try the Guided Demo** from the Overview hero (or **Sample courses → Try the Guided Demo**). It opens the original **Economics of Everyday Choices** sample (English → Japanese) with zero fabricated progress or prefilled answers, alongside a 5-stage guide and a separate collapsible **Illustrative walkthrough** example.
2. **Stage 1 — Dual Mastery assessment:** In **Diagnostic Lab**, assess **Opportunity cost** in two rounds. For a deliberate Language Gap walkthrough, answer the English application questions correctly and miss the unassisted Japanese questions in both rounds. Try **Show key terms** on a separate target-language question; that answer stays assisted. The result remains **Insufficient Evidence** until `n ≥ 2` distinct answers span multiple rounds.
3. **Stage 2 — Provisional Language Gap & Stage 3 — Personalized Language Bridge:** Open **Learning Path** or follow **Language Bridge**. Review the Japanese terms in context, then use the practice button for fresh target-language work.
4. **Stage 4 — Progressive Language Fading:** Open **Adaptive** in the reader. Once a specific directly assessed term (`assessedTermIds`) has enough unassisted, correct target-language answers across rounds, its inline gloss fades while unrelated contextual terms retain help. If you miss a relevant new question or request translation, support can return. You can switch back to **Full bilingual**, **Terminology**, or **On demand** at any point.
5. **Stage 5 — Independent Transfer Test:** Open **Cross-Language Transfer Test → Concept application** (or **Academic reading** / **Academic instructions**). Answer the fresh Japanese scenarios without help. The report shows independent and assisted outcomes separately and compares same-difficulty application items when there is a matched baseline. Check **Progress** and refresh to confirm evidence persists in `localStorage`.
6. Try **Psychology of Learning and Memory** for a second original reading and a different target language. For pairs without English, create a course with two independently selected languages; all navigation, controls, and status labels remain English.

<details>
<summary>Presenter walkthrough: answer positions for a fresh Economics sample</summary>

1. Assess **Opportunity cost**. Pick **2, 3, 1, 2, 1**. On question 4, use **Show key terms**, then **Translate question**, before answering. Round 1 ends with **Insufficient Evidence**.
2. Assess again. Pick **1, 2, 2, 2, 1** without help. This is a deliberate mismatch: four correct preferred-language answers and repeated target-language difficulty. The app recommends **Language Bridge**.
3. Continue through **Language Bridge → Practice target-language terms**. Pick **2, 3, 1** without help. Return to the reader, choose a fresh **Concept application** transfer task, and pick **2, 3, 1** without help. The report shows independent application and both tracks demonstrated.
4. Return to **Adaptive**. The automatic gloss for `機会費用` is gone. Then try **Academic reading** and deliberately miss the question to see that support can return.

These choices are only a presenter script. The sample itself starts empty and never fills in a response for the learner.
</details>

## Live AI (optional for the sample demo)

Live AI uses the [developer API](https://platform.openai.com/api-keys), not a free or paid chat subscription. The API needs its own key and available quota; usage is billed separately. For local development, copy `.env.example` to `.env.local`, set `AI_API_KEY`, and restart the dev server. Do not paste the key into the app or commit it to Git. The bundled Guided Demo and local source reading do not need a key.

| Server environment variable | Purpose |
| --- | --- |
| `AI_API_KEY` | Required for live generation. Set it on the server; never use a `VITE_` prefix. |
| `AI_STUDY_MODEL` | Optional override for the default mini model in [`.env.example`](.env.example). Use a model with strict structured output support. |
| `AI_ACCESS_CODE` | Optional shared passcode to protect a public preview from unsolicited model calls. Enter it in **Settings → Live AI access**. The browser only keeps the code for the current tab. |

The app confirms consent for each live operation, then sends relevant source excerpts and request context to `/api/study`. The server requests strict JSON, opts out of API response storage (`store: false`), and checks model outputs against schema, IDs, and source references before returning them. The built-in per-instance request limit is best-effort, not a substitute for a shared code, platform rate limits, or a provider spend cap.

To use two custom languages, create a course and type/select both language names. You may append a language tag to a custom name, e.g. `Dari (fa-AF)`, for browser pronunciation and language tagging. Paste notes or add a `.txt` or text-based `.pdf`. You can save and read the original locally without invoking AI. Generate learning aids later from the reader when ready. The text cap is 18,000 characters per import (10 MB file, 24 PDF pages). Larger accepted texts are processed in batches and successfully validated batches are cached for a retry if a later batch fails. The original extracted text and source labels remain separate. No OCR is included.

## Deploy to Vercel

1. Push the project to a GitHub repository you control and import that repository into Vercel. Select **Vite** and **Node.js 22.x**. The build command is `npm run build`, output directory `dist`. The platform runs `api/study.js` as the Node function; no separate backend service is needed. See [Web Standard Node.js handlers](https://vercel.com/changelog/node-js-vercel-functions-now-support-fetch-web-handlers).
2. For live AI, add the server variables above in **Settings → Environment Variables**. Use `AI_ACCESS_CODE` for a public live demo, or leave the key unset to provide only offline sample courses.
3. Deploy. Smoke-test a sample course on the deployment, then test one short non-sensitive source with live AI if enabled. LocalStorage is scoped to the site origin; local progress does not appear on the hosted site unless you import a JSON backup.

## How evidence changes support

- **Concept Mastery** uses preferred-language concept application. **Language Mastery** uses target-language terminology, comprehension, application, and transfer. Recognition alone does not demonstrate target-language application. Both tracks count distinct, graded, unassisted first responses only; older practice attempts remain in history without being retroactively classified.
- Default thresholds in [`src/mastery.js`](src/mastery.js): fewer than two distinct eligible responses is **Not assessed**. Two misses across at least two rounds within the last six eligible answers can mean **Needs support**. A streak of two correct responses moves the status back to **Developing** unless demonstration requirements are met. Three consecutive eligible correct responses across at least two rounds can mean **Demonstrated**; the language track requires an application item among them. Other evidence is **Developing**. Adjust the thresholds in **Settings → Mastery evidence thresholds**. They are not AI scores.
- The app uses those tracks to recommend **Language Bridge**, **Concept Repair**, **Dual Foundation**, **Independent Challenge**, or **Further Assessment**. A provisional Knowledge Gap can be supported by demonstrated target-language literacy alongside repeated conceptual difficulty; language recognition never substitutes for understanding. A gap label is a study recommendation, not a diagnosis.
- Adaptive support is per term and distinguishes directly assessed terms (`assessedTermIds`) from contextual glossary mentions (`termIds`). New and struggling terms show contextual glosses. Two distinct independent correct answers on directly assessed items normally move a term to on-demand help; three across at least two rounds demonstrate term independence. Contextual mentions and preferred-language concept checks never advance or fade target-language term mastery, and saved v1/early-v2 data is migrated safely on load or backup import. Incorrect target-language answers, recent dependence on help, and requests can restore assistance. **Full bilingual**, **Terminology**, **On demand**, and **Independent** remain available as overrides.
- A transfer round starts without automatic translations and uses a fresh target-language scenario about the same concept. A correct assisted response stays assisted. Multiple choice uses a fixed key. Short responses can match a known rubric answer locally or, with consent and when configured, use rubric-based feedback. An uncertain outcome is recorded but never counted as mastery evidence.
- **Academic Readiness** and **Progress** separate **Target independent accuracy** (unassisted graded target-language first attempts), **Preferred concept accuracy** (unassisted graded preferred-language concept checks), **Target translation reliance** (assisted vs. unassisted eligible target-language first attempts), **Independent transfer**, and **Repeated practice**. Percentages display `Insufficient` / `Insufficient evidence` when `0 < n < 2` and `—` when `n = 0`; session trend charts omit points with `n < 2` while retaining all counts in the accessible data table. Report comparisons require the same concept, language, difficulty, response format, and application skill. Immediate performance does not establish long-term retention. No combined score or certificate is issued.

## Repository map

- [`src/app.js`](src/app.js), [`src/view.js`](src/view.js), [`src/styles.css`](src/styles.css) — responsive workspace, reader, assessment and accessible data views.
- [`src/mastery.js`](src/mastery.js), [`src/engine.js`](src/engine.js), [`src/store.js`](src/store.js) — deterministic mastery rules, scheduling, metrics, backup and LocalStorage.
- [`src/material.js`](src/material.js), [`src/live.js`](src/live.js) — browser-side PDF/text import, preserved source references, and structured AI workflows.
- [`src/demo.js`](src/demo.js), [`src/demo-transition.js`](src/demo-transition.js) — original sample courses; no fabricated user history.
- [`server/study.js`](server/study.js), [`api/study.js`](api/study.js), [`vite.config.js`](vite.config.js) — shared request handler, Vercel route and local API middleware.
- [`tests/`](tests/) — automated mastery, diagnostics, metrics, chunking, demo, backup and mocked AI contract tests.

## Verification

- `npm test` runs cleanly on Node.js `>=22.12.0` with no extra flags (verified on Node `v26.5.0`) and covers metric separation, `n < 2` insufficiency, `assessedTermIds` vs. contextual `termIds`, legacy data migration, provisional routing (A–D, I), assistance and fading (E–G), transfer evidence and comparable baselines (H), persistence (J), and mocked AI provider contracts (K–L).
- Browser checks cover the Guided Demo entry flow, the Economics walkthrough, all three transfer modes, an uncertain written response, the French Psychology course, reload persistence, and desktop (`1366px`) / mobile (`375px`) layouts with sample courses working without an API key.
- The current live adapter is covered by mocked requests and responses. A real provider call requires `AI_API_KEY` and available API quota; live generation has not been verified on Vercel.

## Limits and privacy

LocalStorage is subject to browser quotas; keep a backup for important work. Clearing browser data clears the workspace. Files are not stored as binary; only extracted text and learning records are kept. PDF extraction follows the order provided by PDF.js: multi-column layout, tables and math notation may need pasted notes to be readable. Source material is untrusted and may have imperfect AI translations or questions, despite grounding checks. This is not a certified accessibility audit. Speech depends on available device voices. The MVP does not implement OCR, accounts, cross-device sync, the Academic Survival Simulator, cross-language resource discovery, or alternate AI provider adapters. Outline icons are from [Lucide](https://lucide.dev/) under the included [license](src/icons/LICENSE).
