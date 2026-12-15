import { formats } from '../../server/study-contract.js';

// Translate the shared Responses API envelope to Groq's Chat Completions API.
export function groqFormat(operation) {
  const { type, ...json_schema } = formats[operation];
  return { type, json_schema };
}
