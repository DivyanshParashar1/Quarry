import type { LLMClient, LLMRequest } from '@quarry/shared';

/** A scripted LLM for tests: `answer` picks the reply for each request; every request is recorded. */
export function fakeLlm(answer: (req: LLMRequest<unknown>, call: number) => unknown) {
  const requests: LLMRequest<unknown>[] = [];
  const llm: LLMClient = {
    async generate<T>(req: LLMRequest<T>) {
      requests.push(req);
      const data = req.schema.parse(answer(req, requests.length - 1));
      return { data, usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 }, provider: 'fake', model: 'fake-1' };
    },
  };
  return { llm, requests };
}

export const silentLog = { info: () => {} } as never;
