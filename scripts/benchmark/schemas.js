import { formats, studyFormat } from '../../server/study-contract.js';

// Translate the shared Responses API envelope to Groq's Chat Completions API.
export function groqFormat(operation, input) {
  const { type, ...json_schema } = (input ? studyFormat(input) : null) ?? formats[operation];
  return { type, json_schema };
}
