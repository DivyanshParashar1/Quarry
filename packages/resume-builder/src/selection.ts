import type { Content } from './content.js';
import type { Entry } from './content-schema.js';
import { entryRefs, type EntryRef, type ResumeSpec } from './spec.js';

export const lookup = (content: Content, ref: Pick<EntryRef, 'section' | 'key'>): Entry | undefined =>
  (ref.section === 'projects' ? content.projects : content.experience).get(ref.key);

/** The spec's entries that exist in the content, in page order. */
export function selectedEntries(spec: ResumeSpec, content: Content): { ref: EntryRef; entry: Entry }[] {
  return entryRefs(spec).flatMap((ref) => {
    const entry = lookup(content, ref);
    return entry ? [{ ref, entry }] : [];
  });
}

/** The entries that print on the page: those with at least one bullet. */
export const visibleEntries = (spec: ResumeSpec, content: Content): { ref: EntryRef; entry: Entry }[] =>
  selectedEntries(spec, content).filter(({ ref }) => ref.bullets.length > 0);
