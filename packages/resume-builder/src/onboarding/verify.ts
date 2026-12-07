import { inventedNumbers } from '../lint.js';
import type { Draft, Fact } from './draft.js';
import { OnboardingError } from './types.js';

/**
 * The no-invention check. The draft is the LLM's reading of the sources; nothing in it reaches a
 * resume unless the sources back it. Names, contact details, skills and URLs must appear in the
 * sources' text; every number in a feature must appear in the very source the feature cites.
 */

/** The text everything is checked against. */
export interface Evidence {
  /** Each source's text by its label. */
  sources: ReadonlyMap<string, string>;
  /** All sources, the user's own links and what they wrote about themselves. */
  all: string;
}

export interface Verified {
  draft: Draft;
  /** Everything left out, one line each. */
  dropped: string[];
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const mentions = (text: string, value: string) => squash(text).includes(squash(value));
const digitsOf = (s: string) => s.replace(/\D/g, '');
const bare = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

/** The items with no `reason` to leave them out; the others are noted in `dropped`. */
function keep<T>(items: T[], reason: (item: T) => string | undefined, show: (item: T) => string, owner: string, dropped: string[]): T[] {
  return items.filter((item) => {
    const why = reason(item);
    if (why) dropped.push(`${owner}: "${show(item)}" ${why}`);
    return !why;
  });
}

class Checker {
  readonly dropped: string[] = [];
  constructor(private readonly ev: Evidence) {}

  private readonly notInSources = (value: string) => (mentions(this.ev.all, value) ? undefined : 'is not in your sources');

  private factReason = (f: Fact): string | undefined => {
    const text = this.ev.sources.get(f.source);
    if (text === undefined) return `cites "${f.source}", which is not one of your sources`;
    const invented = inventedNumbers(f.text, text);
    return invented.length ? `has number ${invented.join(', ')} that ${f.source} does not contain` : undefined;
  };

  strings(owner: string, values: string[], reason = this.notInSources): string[] {
    return keep(values, reason, (v) => v, owner, this.dropped);
  }

  /** A value the sources must contain (an email, a URL): kept when `ok`, else '' and noted. */
  value(owner: string, value: string, ok: (v: string) => boolean): string {
    return value === '' || this.strings(owner, [value], (v) => (ok(v) ? undefined : 'is not in your sources')).length ? value : '';
  }

  /** True when the sources mention `subject` and contain every number of `header`; otherwise the entry is dropped and noted. */
  accepts(subject: string, header: string): boolean {
    const problem = mentions(this.ev.all, subject) ? this.numberProblem(header) : 'its name is not in your sources';
    if (problem) this.dropped.push(`${subject}: entry dropped, ${problem}`);
    return !problem;
  }

  /** Entries that are accepted and keep at least one feature backed by the source it cites. */
  entries<E extends { keywords: string[]; features: Fact[] }>(entries: E[], o: { subject: (e: E) => string; header: (e: E) => string }): E[] {
    return entries.flatMap((e) => {
      const owner = o.subject(e);
      if (!this.accepts(owner, o.header(e))) return [];
      const features = keep(e.features, this.factReason, (f) => f.text, owner, this.dropped);
      if (!features.length) {
        this.dropped.push(`${owner}: entry dropped, none of its features could be checked against a source`);
        return [];
      }
      return [{ ...e, features, keywords: this.strings(owner, e.keywords) }];
    });
  }

  private numberProblem(text: string): string | undefined {
    const invented = inventedNumbers(text, this.ev.all);
    return invented.length ? `number ${invented.join(', ')} is not in your sources` : undefined;
  }

  /** Text whose numbers the sources must contain; '' when they do not. */
  prose(owner: string, text: string): string {
    const problem = this.numberProblem(text);
    if (problem) this.dropped.push(`${owner}: dropped, ${problem}`);
    return problem ? '' : text;
  }
}

/** The draft with everything the sources do not back removed. Throws when the person's name is not in them. */
export function verifyDraft(draft: Draft, ev: Evidence): Verified {
  if (!draft.name.trim() || !mentions(ev.all, draft.name)) {
    throw new OnboardingError('Could not find your name in the resumes or the about text; add it to "about" so it is not guessed');
  }
  const c = new Checker(ev);
  const phone = (v: string) => digitsOf(v) !== '' && digitsOf(ev.all).includes(digitsOf(v));
  const inSources = (v: string) => mentions(ev.all, v);
  const verified: Draft = {
    name: draft.name.trim(),
    email: c.value('heading email', draft.email, inSources),
    phone: c.value('heading phone', draft.phone, phone),
    links: c.strings('heading link', draft.links, (l) => (inSources(bare(l)) ? undefined : 'is not in your sources')),
    summary: c.prose('summary', draft.summary),
    skills: draft.skills.map((g) => ({ ...g, items: c.strings(`skills ${g.label}`, g.items) })).filter((g) => g.items.length),
    education: draft.education.filter((e) => c.accepts(e.school, `${e.period} ${e.degree} ${e.detail}`)),
    experience: c.entries(draft.experience, { subject: (e) => e.organization, header: (e) => `${e.period} ${e.role} ${e.location}` }),
    projects: c
      .entries(draft.projects, { subject: (p) => p.name, header: (p) => p.tagline })
      .map((p) => ({ ...p, url: c.value(`${p.name} url`, p.url, (u) => inSources(bare(u))) })),
  };
  return { draft: verified, dropped: c.dropped };
}
