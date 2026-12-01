// Picks the words for the lexicon out of a raw "word, how often" list.
//
// The raw list comes from the web, so it is full of things nobody wants to
// practise: names, abbreviations, typos. A word gets in only if a dictionary
// knows it (or knows the word it is an everyday ending of), or if it is on a
// hand-checked allow list. A hand-checked deny list has the last word.

export interface SelectOptions {
  /** How many words to keep. */
  size: number;
  /** Lower-case dictionary words. */
  dictionary: ReadonlySet<string>;
  /** Good words the dictionary lacks. The only way in for one- and two-letter words. */
  allow: ReadonlySet<string>;
  /** Words to leave out even though the dictionary has them. Exact words only. */
  deny: ReadonlySet<string>;
}

const MAX_LENGTH = 12;
const MIN_BASE = 3;

/** The words this one could be an everyday ending of: "carries" -> "carry", "stopped" -> "stop". */
export function baseForms(word: string): string[] {
  const out: string[] = [];
  const cut = (n: number, add = ''): void => {
    const base = word.slice(0, word.length - n) + add;
    if (base.length >= MIN_BASE) out.push(base);
  };
  const doubled = (n: number): boolean => word.length > n + 1 && word[word.length - n - 1] === word[word.length - n - 2];
  if (word.endsWith('ies')) cut(3, 'y');
  if (word.endsWith('es')) cut(2);
  if (word.endsWith('s') && !word.endsWith('ss')) cut(1);
  if (word.endsWith('ied')) cut(3, 'y');
  if (word.endsWith('ed')) {
    cut(2);
    cut(1);
    if (doubled(2)) cut(3);
  }
  if (word.endsWith('ing')) {
    cut(3);
    cut(3, 'e');
    if (doubled(3)) cut(4);
  }
  if (word.endsWith('ly')) cut(2);
  return out;
}

/** Keep the first `size` acceptable words, in the order given (most common first). */
export function selectWords(counts: Iterable<readonly [string, number]>, opts: SelectOptions): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  for (const [word, count] of counts) {
    if (out.length >= opts.size) break;
    if (!/^[a-z]+$/.test(word) || word.length > MAX_LENGTH) continue;
    const bases = baseForms(word);
    if (opts.deny.has(word)) continue;
    const known = opts.allow.has(word) || (word.length >= MIN_BASE && (opts.dictionary.has(word) || bases.some((b) => opts.dictionary.has(b))));
    if (known) out.push([word, count]);
  }
  return out;
}

/** Read lines of "word<tab>count", skipping anything else. */
export function parseCounts(text: string): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  for (const line of text.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab <= 0) continue;
    const count = Number(line.slice(tab + 1));
    if (Number.isFinite(count) && count > 0) out.push([line.slice(0, tab), count]);
  }
  return out;
}
