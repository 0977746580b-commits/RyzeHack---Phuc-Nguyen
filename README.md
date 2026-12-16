# acadelingo

**Learn beyond language barriers.** Learn the subject. Bridge the language. Study independently. acadelingo is an accessible education MVP for studying academic material in a new language without assuming that a language barrier is a knowledge gap.

## Core MVP features

- **Complete offline sample courses**: two original courses (*Economics of Everyday Choices*, English → Japanese; *Psychology of Learning and Memory*, English → French) that run with zero API key or network calls.
- **Dual Mastery & Adaptive Fading**: tracks Concept Mastery (preferred language) separately from Language Mastery (target language), fading inline term glosses only after unassisted target-language evidence.
- **Diagnose, Learn & Transfer**: structured three-stage **Learning Lab** workflow separating conceptual gaps from language barriers and checking independent transfer.
- **Academic Dictionary**: personal glossary with offline flashcards, search and filters, links back to exact source paragraphs, and optional vocabulary practice.
- **Contextual AI lookup**: consent-gated word or phrase explanation anchored to the selected paragraph in the Course reader.
- **Experimental AI-generated learning aids (Beta)**: consent-gated translation, concept, glossary, and fresh question generation from uploaded `.txt`, text-based `.pdf`, or pasted notes, with partial-stage preservation and retry/recovery options.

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
2. **Stage 1 — Dual Mastery assessment:** In **Learning Lab → 1. Diagnose**, assess **Opportunity cost** in two rounds. For a deliberate Language Gap walkthrough, answer the English application questions correctly and miss the unassisted Japanese questions in both rounds. Try **Show key terms** on a separate target-language question; that answer stays assisted. The result remains **Insufficient Evidence** until `n ≥ 2` distinct answers span multiple rounds.
3. **Stage 2 — Provisional Language Gap & Stage 3 — Personalized Language Bridge:** Continue to **2. Learn** (**Language Bridge**). Review the Japanese terms in context, then use the practice button for fresh target-language work.
4. **Stage 4 — Progressive Language Fading:** Open **Adaptive** in the **Course reader**. Once a specific directly assessed term (`assessedTermIds`) has enough unassisted, correct target-language answers across rounds, its inline gloss fades while unrelated contextual terms retain help. If you miss a relevant new question or request translation, support can return. You can switch back to **Full bilingual**, **Terminology**, or **On demand** at any point.
5. **Stage 5 — Independent Transfer Test:** Open **3. Transfer → Concept application** (or **Academic reading** / **Academic instructions**). Answer the fresh Japanese scenarios without help. The report shows independent and assisted outcomes separately and compares same-difficulty application items when there is a matched baseline. Check **Progress** (including the **Dual Mastery Map**) and refresh to confirm evidence persists in `localStorage`.
6. Try **Psychology of Learning and Memory** for a second original reading and a different target language. For pairs without English, create a course with two independently selected languages; all navigation, controls, and status labels remain English.

<details>
<summary>Presenter walkthrough: answer positions for a fresh Economics sample</summary>

1. In **1. Diagnose**, assess **Opportunity cost**. Pick **2, 3, 1, 2, 1**. On question 4, use **Show key terms**, then **Translate question**, before answering. Round 1 ends with **Insufficient Evidence**.
2. Assess again. Pick **1, 2, 2, 2, 1** without help. This is a deliberate mismatch: four correct preferred-language answers and repeated target-language difficulty. The app recommends **Language Bridge**.
3. Continue through **2. Learn (Language Bridge) → Start recommended practice**. Pick **2, 3, 1** without help. Continue to **3. Transfer**, choose a fresh **Concept application** task, and pick **2, 3, 1** without help. The report shows independent application and both tracks demonstrated.
4. Return to **Course reader** (**Adaptive**). The automatic gloss for `機会費用` is gone. Then try **Academic reading** and deliberately miss the question to see that support can return.

These choices are only a presenter script. The sample itself starts empty and never fills in a response for the learner.
</details>

## Live AI (optional for the sample demo)

Live AI needs a developer API key for the selected provider and available quota; a chat subscription does not supply an API key. For local development and hackathon testing, **Groq** (`openai/gpt-oss-120b`) is the intended primary provider, while **OpenAI** (`gpt-4.1-mini`, the existing Responses API default when `AI_BASE_URL` is unset) remains an optional alternative. Copy [`.env.example`](.env.example) to `.env.local`, set `AI_API_KEY`, and restart Vite. Do not paste the key into the app or commit it to Git. Learners do not need a provider account or key, and the Guided Demo and local source reading work without live AI.

| Server environment variable | Purpose |
| --- | --- |
| `AI_API_KEY` | Required for live generation. Use a key issued by the selected provider (Groq for the primary local/hackathon setup, or OpenAI if switching); never use a `VITE_` prefix. |
| `AI_BASE_URL` | Primary local/hackathon setup in [`.env.example`](.env.example): `https://api.groq.com/openai/v1`. For OpenAI instead, set `https://api.openai.com/v1` (unset or blank keeps the existing OpenAI Responses API default). Use the base, not the full `/responses` URL. Only these two HTTPS bases are accepted. |
| `AI_STUDY_MODEL` | Initial candidate model on Groq: `openai/gpt-oss-120b` (also used if `AI_BASE_URL` is Groq and `AI_STUDY_MODEL` is unset). For OpenAI, leave blank to use `gpt-4.1-mini` or set another OpenAI model with strict JSON Schema support. |

**Primary local/hackathon setup (Groq):** keep `AI_BASE_URL=https://api.groq.com/openai/v1` and `AI_STUDY_MODEL=openai/gpt-oss-120b` from [`.env.example`](.env.example) and set `AI_API_KEY` to a Groq API key. **Switch to OpenAI (alternative):** set `AI_BASE_URL=https://api.openai.com/v1` (or omit it), remove or replace `AI_STUDY_MODEL` with an OpenAI model (blank defaults to `gpt-4.1-mini`), and set `AI_API_KEY` to an [OpenAI API key](https://platform.openai.com/api-keys). **No automatic fallback:** if Groq fails (rate limit, timeout, schema, or HTTP error), acadelingo returns an explicit error and never falls back to OpenAI automatically. Hosted production deployments keep their existing environment variables unless an operator chooses to configure them.

The app confirms consent for each live operation before sending relevant excerpts and request context to `/api/study`. Both routes send the same operation-specific JSON Schema and enforce the same local schema, source, and study-rule checks. OpenAI additionally receives `store: false` and `text.format.strict: true`. Groq's [Responses beta guide](https://console.groq.com/docs/responses-api) does not document `strict` in this format and lists `store` as unsupported, so neither is sent to Groq. Its [strict Structured Outputs guide](https://console.groq.com/docs/structured-outputs) covers Chat Completions, not Responses. Both Groq and OpenAI Responses routes are tested with mocks, not live: nested schema support and available output budget on Groq can depend on the model (`openai/gpt-oss-120b` is the initial candidate), and omitting `store` is not a retention guarantee.

Errors distinguish provider failures, unreadable JSON, schema violations and study-rule violations. A conservative script check rejects clear script swaps on supported language pairs, but does not establish fluency, semantic translation accuracy, or teaching quality. The built-in per-instance request limit is best-effort and not globally coordinated across serverless instances; public deployments should also configure Vercel Firewall / rate limits and a provider spend cap.

### Local Groq error diagnostics (opt-in)

Add `AI_GROQ_DEV_DIAGNOSTICS=1` to your ignored `.env.local` and restart `npm run dev` to enable diagnostics. To disable them, remove the flag or set it to `0` and restart Vite. If you set it in the shell instead, unset it there as well; shell values take precedence. Do not use a `VITE_` prefix. Diagnostics are off by default and are not used by Vite preview, production builds, or the hosted API.

An unsuccessful Groq HTTP response can produce one line in the Vite terminal, for example:

```text
[study:groq] {"upstreamStatus":429,"errorCode":"rate_limit_exceeded","errorType":"rate_limit_error","requestId":"req_01arz3ndektsv4rrffq69g5fav","rateLimit":{"x-ratelimit-remaining-requests":0,"x-ratelimit-reset-requests":"2s","retry-after":2}}
```

Unknown codes/types, missing or invalid request IDs, and unrecognized or malformed header values are omitted. Only `Retry-After` and request/token limit, remaining, and reset headers can appear. No raw provider message, request or response body, credentials, prompts, or source text is logged. Enabling the flag does not make or retry any requests, and does not change the browser response.

### Local lookup validation diagnostics (opt-in)

Set `AI_LOOKUP_DEV_DIAGNOSTICS=1` in the ignored `.env.local` and restart Vite in development mode. Remove it or set it to `0` and restart to disable it; unset any shell override too. This server-only flag is independent of `AI_GROQ_DEV_DIAGNOSTICS`, off by default, and not used in preview or the hosted API.

A rejected lookup can print a line such as:

```text
[study:lookup] {"ruleId":"lookup_related_not_in_context","field":"relatedTerms","category":"grounding"}
```

Only the first failed rule, its field name, and its category are logged. No source text, model output, credentials, or request/response bodies are logged. Browser-side source checks retain their reason in the error's `cause` for debugging without logging it or changing the error shown to the learner. These diagnostics cannot recover a previous rejection and do not send or retry requests.

To use two custom languages, create a course and type/select both language names. You may append a language tag to a custom name, e.g. `Dari (fa-AF)`, for browser pronunciation and language tagging. Paste notes or add a `.txt` or text-based `.pdf`. You can save and read the original locally without invoking AI. Generate learning aids later from the reader when ready. The text cap is 18,000 characters per import (10 MB file, 24 PDF pages). Larger accepted texts are processed in batches and successfully validated batches are cached for a retry if a later batch fails. The original extracted text and source labels remain separate. No OCR is included.

## Contextual academic dictionary

1. **Reader:** Select a word or phrase in one original paragraph, then choose **Look up selection**. Or use **Look up term**, type a word from the reading, and select its paragraph. The original reading and every language-support mode stay available.
2. **Lookup:** Approve the data transfer and select **Look up in context**. The app uses the configured study provider to explain the general or disciplinary sense in English, including uncertainty when the passage does not resolve the meaning. The original excerpt is shown separately from the AI interpretation. Selecting text alone never sends a request.
3. **Personal glossary:** Save the result, search or filter by course in **Academic Dictionary**, then choose **Open original context** to return to the exact reading. Different occurrences can be saved separately. The glossary is browser-local, belongs to the course, and is included in v2 JSON backups.
4. **Vocabulary practice:** Review saved terms with flashcards without AI. With consent and sufficient material, **Generate practice with AI** selects multiple-choice exercises from real saved definitions or masks one exact term in an original excerpt. If no reliable exercise is returned, use flashcards. **Need practice** and **Understood** are personal review statuses, not mastery evidence. **Continue to Learning Lab** returns to the existing course workflow.

A lookup sends one excerpt (at most 2,200 UTF-16 code units), the term and its offset, title, subject and language settings; the source reference and segment ID are not forwarded to the provider. Practice sends up to eight eligible saved term/meaning records with short excerpts (up to 900 units each) and temporary IDs. Successful validated results are reused in the tab; saved occurrences can also be reopened after a reload without AI. The server uses its existing rate limit and provider configuration. The new operations have a 30-second provider timeout, capped responses (1,100 tokens for lookup, 650 for exercises) and no automatic retries. The app operator configures the key; learners never need their own AI account or key.

For an entirely offline walkthrough, use **Academic Dictionary → Try prepared example**. Its original teaching content is visibly labeled, never substitutes for live AI, and never writes personal progress. See the [90-second demo guide](docs/glossary-demo.md) for both routes and the data flow.

## Deploy to Vercel

1. Push the project to a GitHub repository you control and import that repository into Vercel. Select **Vite** and **Node.js 22.x**. The build command is `npm run build`, output directory `dist`. The platform runs `api/study.js` as the Node function; no separate backend service is needed. See [Web Standard Node.js handlers](https://vercel.com/changelog/node-js-vercel-functions-now-support-fetch-web-handlers).
2. For live AI, add the server variables above (`AI_API_KEY`, `AI_BASE_URL`, `AI_STUDY_MODEL`) in **Settings → Environment Variables**, and configure Vercel Firewall rate limits plus a provider spend cap. Leave `AI_API_KEY` unset if you only want offline sample courses. Public users never need an API key or shared passcode.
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
- [`server/study-contract.js`](server/study-contract.js) — shared prompts, strict schema and study-rule validation used by production and the isolated benchmark.
- [`scripts/benchmark/`](scripts/benchmark/README.md) — offline replay and opt-in Groq evaluation; it does not change the production provider or model.
- [`tests/`](tests/) — automated mastery, diagnostics, metrics, chunking, demo, backup and mocked AI contract tests.

## Verification

- `npm test` runs cleanly on Node.js `>=22.12.0` with no extra flags (verified at 208 tests across `tests/*.test.js` and `scripts/benchmark/benchmark.test.js`) and covers metric separation, `n < 2` insufficiency, `assessedTermIds` vs. contextual `termIds`, legacy data migration, provisional routing (A–D, I), assistance and fading (E–G), transfer evidence and comparable baselines (H), persistence (J), stage resilience, lookup/glossary grounding, and mocked AI provider contracts (K–L).
- `npm run build` produces the self-contained Vite bundle with bundled variable fonts (`DM Sans` and `Fraunces` under OFL-1.1) and Lucide icons.
- Offline and mocked-API browser checks cover the Guided Demo entry flow, the Economics and Psychology sample workflows, Diagnose / Learn / Transfer stages, Academic Dictionary and Contextual AI lookup, consent and retry/recovery states, reload persistence, and desktop / mobile (`375px`) layouts with zero console errors.
- Both the primary Groq route (`openai/gpt-oss-120b`) and the OpenAI Responses route (`gpt-4.1-mini`) are covered by mocked tests. In controlled live Groq (`openai/gpt-oss-120b`) testing, contextual lookup succeeded (`200 OK` with grounded definitions and verbatim `relatedTerms`), while strict output validators fail closed when model output does not adhere to language or mirrored-field constraints.

## Limits and privacy

### Known MVP limitations

- Experimental AI-generated learning aids and fresh AI question generation are labeled **Beta** and may occasionally be incomplete or fail strict validation.
- In live testing with Groq `openai/gpt-oss-120b`, `analyze_core` can fail closed (`wrong_translation_language`) if the model returns source-language text in a translation field, and fresh `transfer` question generation can fail closed (`preferred_fields_not_mirrored`) when preferred-language fields are not mirrored correctly.
- When `analyze_core` succeeds and downstream diagnostic or practice stages fail validation, valid partial learning aids (translations, concepts, glossary terms, and any completed stage) remain saved and accessible; original source material stays intact and missing stages or failed runs can be retried, while offline sample courses remain available without AI.

LocalStorage is subject to browser quotas; keep a backup for important work. Clearing browser data clears the workspace. Files are not stored as binary; only extracted text and learning records are kept. PDF extraction follows the order provided by PDF.js: multi-column layout, tables and math notation may need pasted notes to be readable. Source material is untrusted and may have imperfect AI translations or questions, despite grounding checks. This is not a certified accessibility audit. Speech depends on available device voices. The MVP does not implement OCR, accounts, cross-device sync, the Academic Survival Simulator, cross-language resource discovery, or non-Responses AI provider adapters. Outline icons are from [Lucide](https://lucide.dev/) under the included [license](src/icons/LICENSE).
