# acadelingo

**Is it the concept or the language?**

Imagine studying economics abroad. You can explain opportunity cost in English, but when you see 機会費用 on a Japanese exam, you get stuck.

acadelingo checks subject knowledge and language skills separately. It uses your answers to decide which terms still need a translation and when you're ready to apply the idea on your own.

[Try acadelingo](#try-the-guided-demo) · [Run locally](#run-locally) · [Technical reference](#technical-reference)

## Try the guided demo

Open **Sample courses → Try the Guided Demo**. You'll start with *Opportunity cost* in *Economics of Everyday Choices*. The sample works offline once loaded, without an account or API key.

1. **Diagnose.** Complete two rounds in the Learning Lab. Answer questions about trade-offs in English, then identify and apply the same concept in Japanese.
2. **Learn.** Follow the recommended practice, then return to the Course reader in **Adaptive** mode.
3. **Transfer.** Choose **Concept application** and try a new scenario in Japanese. Open **Progress → Dual Mastery Map** to compare your concept and language results.

### Watch one translation disappear

If you understand the economics but struggle with the Japanese, the app may recommend **Language Bridge**. With **Adaptive Fading**, each hint disappears only after you show you can use that term without help.

| Before practice | After practicing 機会費用 without help |
| --- | --- |
| 機会費用 · Opportunity cost | 機会費用 |
| 次善の選択肢 · Next-best alternative | 次善の選択肢 · Next-best alternative |

This is one possible result. The demo uses your actual answers and tracks assisted work separately.

## Study your own material

Create a course, choose your preferred and target languages, then select **Add material**. Paste notes or upload a `.txt` or text-based `.pdf`. You can read the original and review saved flashcards without AI.

With your consent, AI can explain a selected phrase in context or generate translations, a glossary and practice questions. Save a lookup to **Academic Dictionary** to revisit the exact passage later.

AI generation is in beta. Check generated material against the original. If a later stage fails validation, you can keep the verified parts and use **Retry missing stages**. If the initial analysis fails, the original text remains available.

Progress is saved in this browser. Use **Settings → Export JSON** before clearing browser data or switching devices. Importing a backup replaces the destination workspace.

## Run locally

From the repository root, use Node.js 22.12+ and npm.

```bash
npm ci
npm run dev
```

Open the URL printed by Vite. Both bundled courses work without configuration. For a second language pair, try *Psychology of Learning and Memory* (English → French).

```bash
npm test
npm run build
npm run preview
```

The test suite uses mocked AI responses. The preview serves the built frontend. Use the development server to test the local AI endpoint.

## Technical reference

<details>
<summary><strong>How mastery and adaptive hints work</strong></summary>

The app counts distinct, graded, unassisted first responses. Concept mastery uses preferred-language application questions. Language mastery uses target-language terminology, comprehension, application and transfer.

Under the default settings, fewer than two eligible responses leave a track unassessed. Two misses across at least two rounds in the last six eligible responses can indicate a need for support. Three consecutive correct responses across at least two rounds can demonstrate mastery. The language track also requires an application item in that streak.

Only questions that directly assess a term (`assessedTermIds`) advance its independence. Two distinct correct answers without help normally move the hint to on-demand. Three across at least two rounds can establish independence. Mistakes or requests for help can bring support back. A term mentioned only for context (`termIds`) keeps its existing status.

You can adjust thresholds in **Settings → Mastery evidence thresholds**. The recommendations reflect recent practice. They do not certify proficiency or long-term retention.

</details>

<details>
<summary><strong>Import limits, storage and consent</strong></summary>

- Imports support up to 18,000 characters, 10 MB per file and 24 pages per PDF. Scans require OCR before import. Check the reading order of columns, formulas and tables.
- The browser stores extracted text and learning records in `localStorage`, scoped to the site origin. It does not keep the original binary file. Local and hosted workspaces are separate.
- Selecting text alone sends nothing. After consent, `POST /api/study` sends the relevant excerpt and operation details to the configured provider. These can include the document title, subject, language settings, selected term and position, or a submitted answer.
- To explore the dictionary offline, open **Academic Dictionary → Try prepared example**. The example leaves your progress unchanged.

</details>

<details>
<summary><strong>Optional AI setup for developers</strong></summary>

Copy `.env.example` to `.env.local`, configure one provider and restart Vite. Keep the key on the server. Never commit it or prefix it with `VITE_`.

| Variable | Groq | OpenAI |
| --- | --- | --- |
| `AI_API_KEY` | Groq API key | OpenAI API key |
| `AI_BASE_URL` | `https://api.groq.com/openai/v1` | `https://api.openai.com/v1` |
| `AI_STUDY_MODEL` | `openai/gpt-oss-120b` | `gpt-4.1-mini` |

The example configuration uses Groq. A blank base URL selects OpenAI. A blank model selects the default for that provider. The server appends `/responses` and never switches providers automatically.

Both routes validate output against the source and study rules. These checks can catch missing translations or unsupported terms, but cannot guarantee accuracy.

</details>

<details>
<summary><strong>Troubleshooting AI output</strong></summary>

For a failed request, inspect the `x-study-validation-code` response header when present. For example, `wrong_translation_language` can indicate source-language text in a translation. A fresh Transfer question can fail with `preferred_fields_not_mirrored` if its paired fields disagree.

To inspect future failures locally, set a flag to `1` in `.env.local` and restart `npm run dev`.

| Development flag | What it reports |
| --- | --- |
| `AI_STUDY_DEV_DIAGNOSTICS` | Operation, failure stage, validation code and field path |
| `AI_GROQ_DEV_DIAGNOSTICS` | Selected Groq HTTP errors and rate-limit metadata |
| `AI_LOOKUP_DEV_DIAGNOSTICS` | First rejected lookup rule, field and category |

These flags are off by default. They omit source text, raw model output and API keys. Remove the flag or set it to `0` and restart Vite to disable it. Shell variables take precedence.

</details>

<details>
<summary><strong>Deploy to Vercel</strong></summary>

Import the repository as a Vite project using Node.js 22.x. Set the build command to `npm run build` and the output directory to `dist`. Vercel runs `api/study.js` as a server function.

For live AI, set the server variables in **Settings → Environment Variables**. Configure firewall rate limits and a provider spending cap. The built-in limiter applies per instance. Leave the key unset for a deployment without live AI.

</details>

<details>
<summary><strong>Repository map and credits</strong></summary>

| Area | Files |
| --- | --- |
| Interface and reading | `src/app.js`, `src/view.js`, `src/styles.css` |
| Mastery, scheduling and storage | `src/mastery.js`, `src/engine.js`, `src/store.js` |
| Import and AI workflows | `src/material.js`, `src/live.js` |
| Sample courses | `src/demo.js`, `src/demo-transition.js` |
| Request handling | `server/study.js`, `api/study.js`, `vite.config.js` |
| Prompts and validation | `server/study-contract.js`, `server/glossary-contract.js` |
| Tests and evaluation | `tests/`, `scripts/benchmark/` |

The app uses PDF.js for text extraction, Lucide for icons, and locally bundled DM Sans and Fraunces fonts under the SIL Open Font License.

</details>
