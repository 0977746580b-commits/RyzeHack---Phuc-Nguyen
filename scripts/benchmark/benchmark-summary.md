# AcadeLingo Groq benchmark — Summary

- Run: 2026-12-14T16:28:08.985Z to 2026-12-14T16:34:33.579Z.
- Configured delay: 3500 ms; additional pacing uses Groq token reset headers. Requests are sequential; no automatic retry, model fallback, or billing changes.
- [Groq’s published Free-plan limits](https://console.groq.com/docs/rate-limits) list all three IDs (10 requests/minute, 100/day, 8,000 tokens/minute, 200,000/day each). The initial account probes returned matching 100/day and 8,000/minute headers. Plan-level limits are not a guarantee of every request shape; the separate Qwen output cap below came from an actual API rejection.
- Strict JSON schema for all requests. The main run sets reasoning to low for the two GPT-OSS models and none for Qwen, using explicit `on_demand` service.
- Pilot: Separate initial run with provider-default reasoning. Qwen returned analysis that failed production grounding, then HTTP 429 on diagnostic (3600 requested). Pilot metrics excluded from scored run.

## Reliability and telemetry

| Model | Attempted / planned | Provider HTTP 200 | Completed JSON | Zod schema | App-valid | API / 429 errors | Mean / P95 app-valid latency | Input / output tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `openai/gpt-oss-20b` | 17/17 | 58.8% (10/17) | 58.8% (10/17) | 58.8% (10/17) | 29.4% (5/17) | 7 / 0 | 1053 ms / 1416 ms | 11272 / 8002 (usage on 10/17) |
| `openai/gpt-oss-120b` | 17/17 | 88.2% (15/17) | 88.2% (15/17) | 88.2% (15/17) | 35.3% (6/17) | 2 / 0 | 1488 ms / 2141 ms | 18067 / 19794 (usage on 15/17) |
| `qwen/qwen3.8-27b` | 4/17 | 25.0% (1/4) | 25.0% (1/4) | 25.0% (1/4) | 25.0% (1/4) | 3 / 0 | 532 ms / 532 ms | 685 / 42 (usage on 1/4) |

Latency starts before the request and ends after body read, and is summarized only for app-valid responses (per-attempt latency, including failures, is in JSON). Usage totals omit requests with no returned usage; output counts include reasoning where reported. App-valid means HTTP success, a completed JSON response, Zod pass, and the production-equivalent `inspect()` pass.

## Scope and repeatability

| Model | Skipped: output cap | Halt | Feedback expected verdict | Repeat pairs | Both app-valid | Feedback verdict agreement | Diagnostic shape agreement |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `openai/gpt-oss-20b` | 0 | — | 75.0% (3/4) | 2 | 50% | 100% | — |
| `openai/gpt-oss-120b` | 0 | — | 100.0% (4/4) | 2 | 50% | 100% | — |
| `qwen/qwen3.8-27b` | 13 | — | 25.0% (1/4) | 1 | 0% | — | — |

Each repeat is the same synthetic request and configuration, not an exact-text reproducibility test. Failed or unavailable outputs do not demonstrate repeatability. See the [scorecard](benchmark-scorecard.md) for weighted quality and coverage.
