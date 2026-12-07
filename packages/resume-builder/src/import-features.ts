import { z } from 'zod';
import { Conflict, type Feature } from './content-schema.js';
import { inventedNumbers } from './lint.js';
import { callLlm, type CallUsage, type LlmDeps } from './llm-call.js';

/** Text the entry's facts may come from, labeled so each feature can cite its source. */
export interface Source {
  label: string;
  text: string;
}

const Draft = z.object({
  features: z.array(z.object({ text: z.string().min(1), source: z.string().min(1) })),
  conflicts: z.array(Conflict),
});

const SYSTEM = `You extract the FEATURES of one project or job from the sources given, for a resume writer who may state nothing else.
- A feature is one atomic, positive, factual statement: what it does, how it is built, a number. Self-contained (name the tool or system it is about), one sentence, plain text.
- Never invent. Use only what the sources say. Copy numbers exactly.
- Drop anything negative: failures, bugs, drawbacks, limitations, "not yet", rejected ideas, "the LLM still wins". A research result may be a feature only as a finding stated without the negative framing, and only when that stays true (e.g. "matched the 8B model on win-probability loss at 1.6 vs 6.1 GPU-hours").
- The source labeled "honesty notes" lists corrections; use it to decide what is true, but never turn a caveat into a feature.
- The sources are stale in places and newer resume bullets hold better facts. When sources disagree on a fact (e.g. a test count of 95, 97 and 100), do NOT put it in features; list it in conflicts with every value and the source label of each.
- "source": the label(s) of the source(s) the feature came from, comma separated.
- Aim for 8 to 20 features, most important first.`;

const NEGATIVE = /\b(bugs?|buggy|fail(?:s|ed|ure|ures)?|drawbacks?|limitations?|unable|not yet|still beats?|worse|rejected|disproved|flaw|broken)\b/i;

export interface Drafted {
  features: Feature[];
  conflicts: Conflict[];
  /** Features dropped because a number is in none of the sources. */
  dropped: string[];
  /** Features that still read negatively; kept, for the user's review. */
  flagged: string[];
  usage: CallUsage;
}

/** One LLM call for an entry's features; ids are assigned here. */
export async function draftFeatures(key: string, label: string, sources: Source[], deps: LlmDeps): Promise<Drafted> {
  const prompt = `Entry: ${label}\n\n${sources.map((s) => `### Source: ${s.label}\n${s.text}`).join('\n\n')}`;
  const { data, usage } = await callLlm(deps, `features:${key}`, { task: 'extract', system: SYSTEM, prompt, schema: Draft });
  const evidence = sources.map((s) => s.text).join('\n');
  const kept = data.features.filter((f) => inventedNumbers(f.text, evidence).length === 0);
  const features = kept.map((f, i) => ({ id: `${key}.f${i + 1}`, ...f }));
  return {
    features,
    conflicts: data.conflicts,
    dropped: data.features.filter((f) => !kept.includes(f)).map((f) => f.text),
    flagged: features.filter((f) => NEGATIVE.test(f.text)).map((f) => f.text),
    usage,
  };
}
