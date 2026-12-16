import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { reqSchema, studyFormat, studyInstructions, validateStudyOutput } from '../server/study-contract.js';
import { lookupProviderInput } from '../server/glossary-contract.js';
import { safeProviderErrorCode, safeValidationCode, sanitizeStudyFailure } from '../server/study-diagnostics.js';

const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';
const ALLOWED_BASE_URLS = new Set([DEFAULT_BASE_URL, 'https://api.openai.com/v1']);
const DEFAULT_MODEL = 'openai/gpt-oss-120b';
const LOOKUP_MAX_TOKENS = 1100;
const GROUNDING_RULE_IDS = new Set([
  'lookup_text_too_long', 'lookup_text_required', 'lookup_wrong_script',
  'lookup_latin_minimum', 'lookup_non_english_prose', 'lookup_related_count',
  'lookup_related_duplicate', 'lookup_related_too_long', 'lookup_related_required',
  'lookup_related_untrimmed', 'lookup_related_matches_term', 'lookup_related_not_in_context',
]);
const GROUNDING_CATEGORIES = new Set(['text', 'language', 'grounding']);

function extractResponsesText(provider) {
  const parts = Array.isArray(provider?.output)
    ? provider.output.flatMap(item => item?.type === 'message' && Array.isArray(item.content) ? item.content : [])
    : [];
  const textPart = parts.find(b => b?.type === 'output_text' && typeof b.text === 'string');
  const refused = parts.some(b => b?.type === 'refusal') || provider?.incomplete_details?.reason === 'content_filter';
  return {
    text: textPart?.text ?? null,
    refused,
    providerStatus: provider?.status,
    incompleteReason: provider?.incomplete_details?.reason,
  };
}

function extractChatCompletionsText(provider) {
  const choice = Array.isArray(provider?.choices) ? provider.choices[0] : null;
  const finishReason = choice?.finish_reason;
  const message = choice?.message;
  const refused = typeof message?.refusal === 'string' && message.refusal.length > 0 || finishReason === 'content_filter';
  const text = typeof message?.content === 'string' ? message.content : null;
  let providerStatus;
  let incompleteReason;
  if (finishReason === 'stop') providerStatus = 'completed';
  else if (finishReason === 'length') { providerStatus = 'incomplete'; incompleteReason = 'max_output_tokens'; }
  else if (finishReason === 'content_filter') { providerStatus = 'incomplete'; incompleteReason = 'content_filter'; }
  return { text, refused, providerStatus, incompleteReason };
}

export function validateProbeInput(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Exact failing lookup input JSON object is required.');
  }
  if (typeof raw.context !== 'string' || !raw.context.length) {
    throw new Error('Missing exact original excerpt (`context`). Provide the failing excerpt rather than a synthetic replacement.');
  }
  if (!Number.isInteger(raw.termOffset)) {
    throw new Error('Missing exact zero-based UTF-16 `termOffset`. Provide the original termOffset rather than a synthetic replacement.');
  }
  const candidate = {
    operation: 'lookup',
    consent: true,
    subject: typeof raw.subject === 'string' && raw.subject.trim() ? raw.subject : 'Physics',
    preferred: typeof raw.preferred === 'string' && raw.preferred.trim() ? raw.preferred : 'English',
    target: typeof raw.target === 'string' && raw.target.trim() ? raw.target : 'Vietnamese',
    term: typeof raw.term === 'string' && raw.term.trim() ? raw.term : 'va chạm',
    context: raw.context,
    termOffset: raw.termOffset,
    segmentId: typeof raw.segmentId === 'string' && raw.segmentId.trim() ? raw.segmentId : 'exact-probe:0',
    sourceTitle: typeof raw.sourceTitle === 'string' && raw.sourceTitle.trim() ? raw.sourceTitle : 'Exact Failing Source',
    sourceRef: typeof raw.sourceRef === 'string' && raw.sourceRef.trim() ? raw.sourceRef : 'Exact Failing Source · Excerpt',
  };
  const parsed = reqSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new Error('Lookup probe input failed reqSchema validation or exact context.slice(termOffset, termOffset + term.length) === term check.');
  }
  return parsed.data;
}

export function buildProbeVariants(validatedInput, { baseUrl = DEFAULT_BASE_URL, model = DEFAULT_MODEL } = {}) {
  const normalizedBase = String(baseUrl).trim().replace(/\/$/u, '');
  if (!ALLOWED_BASE_URLS.has(normalizedBase)) {
    throw new Error('Unsupported AI_BASE_URL for controlled lookup probe.');
  }
  const activeModel = String(model).trim() || DEFAULT_MODEL;
  const providerInput = lookupProviderInput(validatedInput);
  const instructions = studyInstructions(validatedInput);
  const fullFormat = studyFormat(validatedInput);
  const { strict: _omittedStrict, ...nonStrictFormat } = fullFormat;
  const serializedInput = JSON.stringify(providerInput);

  return [
    {
      variant: 'A',
      label: 'current_production',
      apiMode: 'responses',
      endpointPath: '/responses',
      url: `${normalizedBase}/responses`,
      requestShape: { maxTokens: LOOKUP_MAX_TOKENS, strict: false, reasoningEffort: 'provider_default' },
      body: {
        model: activeModel,
        max_output_tokens: LOOKUP_MAX_TOKENS,
        text: { format: nonStrictFormat },
        instructions,
        input: serializedInput,
      },
    },
    {
      variant: 'B',
      label: 'low_reasoning',
      apiMode: 'responses',
      endpointPath: '/responses',
      url: `${normalizedBase}/responses`,
      requestShape: { maxTokens: LOOKUP_MAX_TOKENS, strict: false, reasoningEffort: 'low' },
      body: {
        model: activeModel,
        reasoning: { effort: 'low' },
        max_output_tokens: LOOKUP_MAX_TOKENS,
        text: { format: nonStrictFormat },
        instructions,
        input: serializedInput,
      },
    },
    {
      variant: 'C',
      label: 'chat_completions_strict_low',
      apiMode: 'chat_completions',
      endpointPath: '/chat/completions',
      url: `${normalizedBase}/chat/completions`,
      requestShape: { maxTokens: LOOKUP_MAX_TOKENS, strict: true, reasoningEffort: 'low' },
      body: {
        model: activeModel,
        reasoning_effort: 'low',
        max_completion_tokens: LOOKUP_MAX_TOKENS,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: fullFormat.name,
            strict: true,
            schema: fullFormat.schema,
          },
        },
        messages: [
          { role: 'system', content: instructions },
          { role: 'user', content: serializedInput },
        ],
      },
    },
  ];
}

function sanitizeSchemaAndGrounding(validated, fallbackHttpStatus) {
  if (!validated) {
    return {
      schemaValidation: { ok: false, kind: 'provider_http', code: null, path: '' },
      academicGrounding: { ok: false, passedSchema: false, passedGrounding: false, httpStatus: fallbackHttpStatus },
    };
  }
  if (validated.ok) {
    return {
      schemaValidation: { ok: true, kind: 'ok', code: null, path: '' },
      academicGrounding: {
        ok: true,
        passedSchema: true,
        passedGrounding: true,
        sense: validated.data.sense,
        relatedCount: validated.data.relatedTerms.length,
      },
    };
  }
  const safeCode = safeValidationCode(validated.kind, validated.code) ?? null;
  const diag = sanitizeStudyFailure({
    operation: 'lookup',
    failureStage: validated.kind === 'json' ? 'output_json' : validated.kind === 'schema' ? 'output_schema' : 'output_validation',
    outputKind: validated.kind,
    validationCode: validated.code,
    validationPath: validated.path,
  });
  const ruleId = GROUNDING_RULE_IDS.has(validated.diagnostic?.ruleId) ? validated.diagnostic.ruleId : undefined;
  const category = GROUNDING_CATEGORIES.has(validated.diagnostic?.category) ? validated.diagnostic.category : undefined;
  return {
    schemaValidation: {
      ok: false,
      kind: diag.outputKind ?? validated.kind,
      code: safeCode,
      path: diag.validationPath ?? '',
    },
    academicGrounding: {
      ok: false,
      passedSchema: validated.kind === 'validation',
      passedGrounding: false,
      ...(ruleId ? { ruleId } : {}),
      ...(category ? { category } : {}),
    },
  };
}

export async function runLookupProbe(
  rawInput,
  {
    apiKey,
    baseUrl = DEFAULT_BASE_URL,
    model = DEFAULT_MODEL,
    fetchImpl = globalThis.fetch,
    now = () => performance.now(),
    timeoutMs = 30_000,
    dryRun = false,
  } = {},
) {
  const validatedInput = validateProbeInput(rawInput);
  const variants = buildProbeVariants(validatedInput, { baseUrl, model });
  const providerName = baseUrl.includes('openai.com') ? 'openai' : 'groq';

  if (dryRun) {
    return {
      dryRun: true,
      operation: 'lookup',
      provider: providerName,
      model: String(model).trim() || DEFAULT_MODEL,
      inputMetadata: {
        subject: validatedInput.subject,
        preferred: validatedInput.preferred,
        target: validatedInput.target,
        contextLength: validatedInput.context.length,
        termOffset: validatedInput.termOffset,
        termLength: validatedInput.term.length,
      },
      variants: variants.map(v => ({
        variant: v.variant,
        label: v.label,
        endpointPath: v.endpointPath,
        requestShape: v.requestShape,
      })),
    };
  }

  const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!trimmedKey) {
    throw new Error('AI_API_KEY is required for live probe execution.');
  }

  const results = [];
  for (const spec of variants) {
    const started = now();
    let res;
    let payload = null;
    let transportFailure = null;
    try {
      res = await fetchImpl(spec.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${trimmedKey}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
        body: JSON.stringify(spec.body),
      });
      payload = await res.json().catch(() => null);
    } catch (err) {
      transportFailure = err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'timeout' : 'network_error';
    }
    const latencyMs = Math.max(0, Math.round(now() - started));

    if (!res) {
      results.push({
        variant: spec.variant,
        label: spec.label,
        endpointPath: spec.endpointPath,
        requestShape: spec.requestShape,
        httpStatus: null,
        latencyMs,
        transportFailure,
        diagnostic: sanitizeStudyFailure({ operation: 'lookup', provider: providerName, model: spec.body.model }),
        schemaValidation: { ok: false, kind: 'transport', code: null, path: '' },
        academicGrounding: { ok: false, passedSchema: false, passedGrounding: false },
      });
      continue;
    }

    const extracted = spec.apiMode === 'responses'
      ? extractResponsesText(payload)
      : extractChatCompletionsText(payload);

    let failureStage;
    if (!res.ok) {
      failureStage = res.status === 429 ? 'provider_rate_limit' : 'provider_http';
    } else if (extracted.refused) {
      failureStage = 'provider_refusal';
    } else if (extracted.providerStatus === 'incomplete' && extracted.incompleteReason === 'max_output_tokens') {
      failureStage = 'provider_output_limit';
    } else if (extracted.providerStatus && extracted.providerStatus !== 'completed') {
      failureStage = 'provider_incomplete';
    }

    const validated = res.ok && !failureStage && typeof extracted.text === 'string'
      ? validateStudyOutput(extracted.text, validatedInput)
      : null;

    if (validated && !validated.ok) {
      failureStage = validated.kind === 'json' ? 'output_json' : validated.kind === 'schema' ? 'output_schema' : 'output_validation';
    }

    const diagnostic = sanitizeStudyFailure({
      operation: 'lookup',
      failureStage,
      outputKind: validated && !validated.ok ? validated.kind : undefined,
      validationCode: validated && !validated.ok ? validated.code : undefined,
      validationPath: validated && !validated.ok ? validated.path : undefined,
      provider: providerName,
      model: spec.body.model,
      providerHttpStatus: res.status,
      headers: res.headers,
      providerStatus: extracted.providerStatus,
      incompleteReason: extracted.incompleteReason,
      errorCode: payload?.error?.code,
      errorType: payload?.error?.type,
      usage: payload?.usage,
    });

    const { schemaValidation, academicGrounding } = sanitizeSchemaAndGrounding(validated, res.status);
    results.push({
      variant: spec.variant,
      label: spec.label,
      endpointPath: spec.endpointPath,
      requestShape: spec.requestShape,
      httpStatus: res.status,
      latencyMs,
      providerErrorCode: safeProviderErrorCode(payload?.error?.code) ?? null,
      diagnostic,
      schemaValidation,
      academicGrounding,
    });
  }

  return {
    dryRun: false,
    operation: 'lookup',
    provider: providerName,
    model: String(model).trim() || DEFAULT_MODEL,
    inputMetadata: {
      subject: validatedInput.subject,
      preferred: validatedInput.preferred,
      target: validatedInput.target,
      contextLength: validatedInput.context.length,
      termOffset: validatedInput.termOffset,
      termLength: validatedInput.term.length,
    },
    results,
  };
}

export function parseLookupProbeArgs(argv) {
  const args = { dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--dry-run') { args.dryRun = true; continue; }
    const next = argv[i + 1];
    if (next === undefined) throw new Error(`Missing value for ${flag}`);
    if (flag === '--input') { args.inputFile = next; i++; }
    else if (flag === '--context-file') { args.contextFile = next; i++; }
    else if (flag === '--term') { args.term = next; i++; }
    else if (flag === '--term-offset') { args.termOffset = Number(next); i++; }
    else if (flag === '--subject') { args.subject = next; i++; }
    else if (flag === '--preferred') { args.preferred = next; i++; }
    else if (flag === '--target') { args.target = next; i++; }
    else if (flag === '--source-title') { args.sourceTitle = next; i++; }
    else if (flag === '--out') { args.outFile = next; i++; }
    else if (flag === '--model') { args.model = next; i++; }
    else if (flag === '--base-url') { args.baseUrl = next; i++; }
    else throw new Error(`Unknown flag: ${flag}`);
  }
  return args;
}

function loadRawInputFromArgs(args) {
  if (args.inputFile) {
    return JSON.parse(fs.readFileSync(path.resolve(args.inputFile), 'utf8'));
  }
  if (!args.contextFile) {
    throw new Error('Provide --input <lookup-input.json> or --context-file <excerpt.txt> --term-offset <utf16-index>. Synthetic excerpts are not permitted.');
  }
  return {
    context: fs.readFileSync(path.resolve(args.contextFile), 'utf8'),
    term: args.term ?? 'va chạm',
    termOffset: args.termOffset,
    subject: args.subject,
    preferred: args.preferred,
    target: args.target,
    sourceTitle: args.sourceTitle,
  };
}

async function main() {
  const args = parseLookupProbeArgs(process.argv.slice(2));
  const rawInput = loadRawInputFromArgs(args);
  const report = await runLookupProbe(rawInput, {
    apiKey: process.env.AI_API_KEY,
    baseUrl: args.baseUrl ?? process.env.AI_BASE_URL ?? DEFAULT_BASE_URL,
    model: args.model ?? process.env.AI_STUDY_MODEL ?? DEFAULT_MODEL,
    dryRun: args.dryRun,
  });
  const json = JSON.stringify(report, null, 2);
  if (args.outFile) fs.writeFileSync(path.resolve(args.outFile), `${json}\n`, 'utf8');
  console.log(json);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
