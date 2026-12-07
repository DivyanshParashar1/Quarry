// Phase 26: which legal entities are one company (user decision, 2026-11-16: "group by name + parent").
//
//   tok:<word>   entities whose first brand word is <word> ("PHONEPE LENDING", "PHONEPE FINANCE" → tok:phonepe)
//                when that word is distinctive (shared by at most MAX_SHARED registered names), or when the
//                entity's own *foreign* parent starts with the same word ("AMAZON DEVELOPMENT CENTRE", parent
//                "Amazon.com, Inc." → tok:amazon, even though many unrelated names start with "Amazon").
//   name:<name>  everything else: one company per distinct cleaned legal name.
//
// A parent alone never groups: Flipkart's ultimate parent is Walmart, and Flipkart stays Flipkart.
// An Indian parent never confirms: Tata Sons owns TCS, Tata 1mg and Tata AIG, which are separate employers.

import { cleanName, displayName, leadingToken, matchKey } from './names.js';

export const MAX_SHARED = 10;

export interface GroupableEntity {
  name: string;
  /** Direct and ultimate parents, when known. */
  parents: { name: string | null | undefined; country: string | null | undefined }[];
}

/** How many entities start with each brand word. */
export function tokenFrequencies(names: Iterable<string>): Map<string, number> {
  const freq = new Map<string, number>();
  for (const n of names) {
    const t = leadingToken(n);
    if (t) freq.set(t, (freq.get(t) ?? 0) + 1);
  }
  return freq;
}

export function groupKeyFor(e: GroupableEntity, freq: Map<string, number>, maxShared = MAX_SHARED): string {
  const t = leadingToken(e.name);
  if (t) {
    if (e.parents.some((p) => p.name && p.country && p.country !== 'IN' && leadingToken(p.name) === t)) return `tok:${t}`;
    if ((freq.get(t) ?? 0) <= maxShared) return `tok:${t}`;
  }
  return `name:${cleanName(e.name)}`;
}

/** The company name for a group of legal names: the entity that *is* the brand, else the brand word. */
export function groupDisplayName(groupKey: string, names: string[]): string {
  if (names.length === 1 || groupKey.startsWith('name:')) return displayName(names[0]!);
  const token = groupKey.slice(4);
  const exact = names.find((n) => cleanName(n) === token);
  return displayName((exact ?? token).toUpperCase());
}

/**
 * Group keys a brand from a list could belong to, most specific first. A one-word brand
 * ("Razorpay") joins `tok:razorpay`; a longer one ("Sorting Hat") joins `name:sorting hat`,
 * or the `tok:` group when one of that group's entities has the same brand key.
 */
export function brandCandidateKeys(brand: string): { exact: string; token: string | null; tokenNeedsEntityMatch: boolean } {
  const t = leadingToken(brand);
  return { exact: `name:${cleanName(brand)}`, token: t ? `tok:${t}` : null, tokenNeedsEntityMatch: t !== matchKey(brand) };
}
