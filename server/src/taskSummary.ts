import {
  SUBAGENT_RESULT_SUMMARY_MAX_LENGTH,
  TASK_BRIEFING_SUMMARY_MAX_LENGTH,
} from './constants.js';

export function summarizeTaskPrompt(prompt: unknown): string | undefined {
  return summarizeText(prompt, TASK_BRIEFING_SUMMARY_MAX_LENGTH);
}

export function summarizeSubagentResult(result: unknown): string | undefined {
  return summarizeText(extractTextFromPromptContent(result), SUBAGENT_RESULT_SUMMARY_MAX_LENGTH);
}

export function summarizeAgentAnswer(answer: unknown): string | undefined {
  return summarizeText(extractTextFromPromptContent(answer), SUBAGENT_RESULT_SUMMARY_MAX_LENGTH);
}

function summarizeText(text: unknown, maxLength: number): string | undefined {
  if (typeof text !== 'string') return undefined;
  const compact = text.replace(/\s+/g, ' ').trim();
  if (!compact) return undefined;
  if (compact.length <= maxLength) return compact;
  return `${compact.slice(0, maxLength - 1).trimEnd()}…`;
}

export function extractTextFromPromptContent(content: unknown): string | undefined {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;
  const chunks: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    const obj = block as Record<string, unknown>;
    if (obj.type === 'text' && typeof obj.text === 'string') {
      chunks.push(obj.text);
    } else if (typeof obj.content === 'string') {
      chunks.push(obj.content);
    }
  }
  return chunks.join(' ');
}
