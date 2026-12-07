import type { z } from 'zod';
import type { LLMClient, LLMTask, Logger } from '@quarry/shared';

export interface LlmDeps {
  llm: LLMClient;
  log: Logger;
  signal?: AbortSignal;
}

/** Tokens one call used, for the build report. */
export interface CallUsage {
  purpose: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
}

/** One structured LLM call, logged and measured. */
export async function callLlm<T>(
  deps: LlmDeps,
  purpose: string,
  req: { task: LLMTask; system: string; prompt: string; schema: z.ZodType<T> },
): Promise<{ data: T; usage: CallUsage }> {
  const res = await deps.llm.generate({ ...req, ...(deps.signal ? { signal: deps.signal } : {}) });
  const usage = { purpose, model: res.model, promptTokens: res.usage.promptTokens, completionTokens: res.usage.completionTokens };
  deps.log.info(usage, 'resume llm call');
  return { data: res.data, usage };
}
