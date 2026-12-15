# AcadeLingo Groq benchmark — Recommendation

**Do not change production on this pilot alone.** The benchmark tests synthetic short sources and repeat probes, not production workloads. Qwen was not comparable across A–G because of the observed output cap. No provider or model substitution was made.

**Next full-workflow candidate: `openai/gpt-oss-120b`.** Among models with the same complete attempted task set, it returned the most app-valid responses (35.3% (6/17)). This is a reliability observation, not a production readiness or quality rank.

No primary response cleared the production-equivalent validation for: **A–C analysis, D diagnostic, F transfer**. A successful HTTP response is not an end-to-end pass.

Keep strict schema and grounding checks. For any later production decision, compare the same tasks and output budget, review bilingual responses against the references, and require enough working analysis and transfer examples to test the workflow. If Qwen’s cap remains in force, report feedback separately rather than inferring a full-workflow rank from it.

See [summary](benchmark-summary.md), [scorecard](benchmark-scorecard.md), and [raw results](benchmark-results.json).
