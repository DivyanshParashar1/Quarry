import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

/** Global settings the code enforces (profile/content/rules.yaml). Per-entry phrases live in the entry files. */
export const RulesSchema = z.object({
  /** Project keys that never appear on a resume. */
  bannedProjects: z.array(z.string()).default([]),
  /** When set, every summary ends with this sentence. */
  summaryEnding: z.string().optional(),
  /** Availability or relocation the summary may mention ("open to relocating to Hyderabad"). Empty: none. */
  logistics: z.string().default(''),
});
export type Rules = z.infer<typeof RulesSchema>;

export async function loadRules(path: string): Promise<Rules> {
  return RulesSchema.parse(parseYaml(await readFile(path, 'utf8')) ?? {});
}

/** The required closing sentence, if the rules set one. */
export const summaryEnding = (rules: Rules): string | undefined => rules.summaryEnding?.trim() || undefined;
