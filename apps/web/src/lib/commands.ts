export interface Searchable {
  label: string;
  keywords?: string;
}

/** Commands whose label or keywords contain every word of the query (case-insensitive). All of them for an empty query. */
export function filterCommands<T extends Searchable>(commands: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...commands];
  return commands.filter((c) => {
    const haystack = `${c.label} ${c.keywords ?? ''}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}
