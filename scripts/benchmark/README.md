# AcadeLingo Groq benchmark

This CLI sends only the synthetic fixtures in `dataset.js`; it does not send learner data, access codes or real documents. It uses the production study prompt, JSON schema and output validator via `server/study-contract.js`. The provider envelope, reasoning settings and budget are **benchmark** settings, not production settings. Use the repository's Node 22.12+ and installed dependencies.

## Offline first

From the repo root:

```powershell
node scripts/benchmark/run.js plan --cohort=full
node scripts/benchmark/run.js plan --cohort=feedback
node scripts/benchmark/run.js replay-legacy
node --test scripts/benchmark/benchmark.test.js
```

`plan` (also `--dry-run`) does not read an API key, create a run or call the network. Its JSON lists exact model IDs, each planned cap and reasoning setting, incompatible jobs, and conservative token reservations. `replay-legacy` reads only the historical JSON and projects its retained evidence into the new outcome categories. It does not reconstruct rejected generations or revalidate them against the current production contract. The five historical `benchmark-*.json`/`benchmark-*.md` files in this folder are never written by the new runner or reviewer. For the historical main run, 12 of 38 calls were provider `json_validate_failed` (HTTP 400), and 14 more passed the provider and Zod but failed then-current grounding/structure checks. The artifacts do not establish that truncation caused the 400s. The Qwen 1,000-output-token/minute limit is a historical pilot observation, not a claim about every organization.

## Comparable workloads

- `full` defaults to the two GPT-OSS models: 15 primary jobs per model (five per fixture covering A–G) and two repeats. A–C shares one Analyze call. Full-generation caps are 5,600 (Analyze), 3,600 (Diagnostic/Transfer), 3,400 (Learn), and 1,000 (Feedback).
- `feedback` defaults to all three models: three primary Feedback jobs plus one repeat per model at 1,000 tokens. Qwen is not scheduled in a full cohort while the historical cap is in force; adding it to a full plan displays blockers and `start` rejects the **whole** plan rather than quietly running different jobs for different models. A shorter or decomposed task would need its own named protocol with the same instructions, size and budget for every model. No fallback or per-model cap reduction is used.
- The total completion budget includes reasoning where the provider counts it. The GPT-OSS models use low reasoning and Qwen uses none. Equal caps do not imply equal visible-output capacity or identical tokenization; the manifest records the difference. Feedback-only availability and quality do not establish an A–G rank.
- `--models=<exact,comma-separated,IDs>`, `--cases=1` (first fixture), `--skip-repeats`, and `--seed=1` are plan/start options. The seed rotates model order for a task; it does not promise deterministic provider text. Repeats use identical bodies. The run manifest stores payloads, request hashes, fixture/reference snapshots, model order, budget policy, runtime and source/lockfile hashes. Backend weights, serving conditions and sampling may still vary.

## Optional live run: Free project only

**Do not use a production or billed key.** `on_demand`, model catalog access and rate headers do not establish that a key is free. Check the Groq console manually for the exact dedicated **Free-plan** project and models; verify that the account cannot incur charges and the configured caps are at or below your current limits. Populate `GROQ_API_KEY` in the current shell without pasting it into commands, logs or repository files. The runner never loads `.env.local`. Inspect `free-policy.example.json` before using it and supply a reviewed lower-limit profile if necessary. Use the same Free project throughout a resumed run, on one machine, with no concurrent activity from other keys or processes on that project.

```powershell
node scripts/benchmark/run.js plan --cohort=full --policy=scripts/benchmark/free-policy.example.json
node scripts/benchmark/run.js start full-001 --cohort=full --policy=scripts/benchmark/free-policy.example.json --ack-free-plan --batch=5
node scripts/benchmark/run.js resume full-001 --ack-free-plan --batch=5
node scripts/benchmark/run.js report full-001
node scripts/benchmark/run.js replay full-001
```

For a different cohort, use a different ID (for example, `start feedback-001 --cohort=feedback --policy=scripts/benchmark/free-policy.example.json --ack-free-plan --batch=5`). A no-network plan does not imply permission to run live. `start` is the first network operation; it probes the fixed model catalog once, then `start`/`resume` each send up to `--batch` new chat requests (default 5). The protocol uses only the exact allowlisted models and tier, rejects redirects, and recognizes a different or unconfirmed model/tier as a failure. An early exit on halt uses code 2; inspect the checkpoint and report. Local quota waits up to about one minute are automatic; longer waits checkpoint a resume time. There are no automatic retries or paid/model fallbacks. A 429 halts all models, and an explicit resume is admitted only after the recorded wait. Hard quota, access, billing, changed serving identity, or an unexpectedly low hard cap fail closed.

A shared ignore-listed local ledger counts all catalog and generation attempts across runs, conservatively pooled across models: a rolling minute/day request and token reservation, a rolling output reservation, and the additional historical Qwen output bucket. Reserves are charged before dispatch and never refunded, including timeouts and crash-uncertain attempts. The 2,100-token input reserve is an estimate based on the historical fixture telemetry, not a provider token count or a guarantee. Reported usage above the reservation stops the run. Headers are additional signals and can be missing; local controls cannot account for activity outside this ledger, plan changes, or prove no billing. Do not delete the quota ledger to get past a wait. Full runs can take substantially longer than their sum of latencies because of conservative pacing.

## State and reports

`runs/<id>/manifest.json` is immutable; `state.json` is checkpointed atomically before and after each generation attempt. The runner never overwrites an existing ID via `start`; `resume` requires matching manifest/runtime/protocol fingerprints. If a process dies after checkpointing `in_flight`, resume marks that job `interrupted_unknown` and advances without automatically resending it. A killed process can leave `runs/.live-lock`; inspect `owner.json` and remove only the lock directory **after confirming no live process owns it**. Do not remove or edit the manifest, checkpoint or ledger. Keep old run directories; start a new ID for a changed protocol. `report` streams Markdown and `replay` revalidates retained completed response text with the **current** shared contract, without modifying the checkpoint. Only synthetic assistant content, fixed validation details and numeric telemetry are saved; raw error bodies and reasoning text are not stored.

Report primary coverage separately from repeats; distinguish provider validation from request/auth/rate/quota errors, timeout/transport, truncation/refusal, local JSON/Zod/production validation, and unobserved rows. Compare reliability or review only on matched task sets, and distinguish app-valid from prompt fulfillment and content quality. Latency summarizes valid primary calls and includes body read, not pacing. Telemetry uses only returned usage. Repeat agreement measures diagnostic shape or feedback verdict, not identical strings.

To attach an optional offline review, save a separate JSON file with the manifest hash, a reviewer method, and `rows` with `id` (the checkpoint entry ID), `outputHash`, nonempty `notes`, and `scores` containing `sourceFidelity`, `academicAccuracy`, `targetLanguageQuality`, `questionQuality`, `teachingUsefulness` (each 0–100; weighted 25/25/20/20/10). Rates and review must distinguish absent outputs from low-quality outputs. Review only app-valid primary results, consult the original-language fixtures and references, and ideally blind or double-review bilingual ratings. Do not compare unpaired score averages as head-to-head ranks. Store reports in the run folder under distinct filenames if desired:

```powershell
node scripts/benchmark/apply-review.js full-001 scripts/benchmark/runs/full-001/review.json
```
