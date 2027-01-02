// The words around a speech recogniser: which of the paper's words to listen for, and how to put them back where it
// wrote a near miss ("hypergadient", "Z Adam"). Offline: a dictionary and the paper, no agent, no audio.
import { distance } from "./spell-rules";
import { proseWords } from "./spell";

const key = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The paper's distinct words: its authors, then most used first; a hyphenated word (MO-ZAB) stays whole. */
export function paperWords(source: string): string[] {
  const n = new Map<string, number>(), words = proseWords(source);
  for (let i = 0; i < words.length; i++) {
    let j = i;
    while (words[j + 1]?.from === words[j].to + 1 && source[words[j].to] === "-") j++;
    const w = source.slice(words[i].from, words[j].to);
    n.set(w, (n.get(w) ?? 0) + 1);
    i = j;
  }
  // \author is not prose, so proseWords leaves it out. Up to the title's end or the next blank line; words a dictionary has drop out later.
  const authors = [...source.matchAll(/\\author\b[\s\S]*?(?=\\maketitle|\\begin\{|\n\s*\n|$)/g)].flatMap((m) => m[0].replace(/\\[A-Za-z@]+/g, " ").match(/\p{Lu}\p{Ll}{2,}/gu) ?? []);
  return [...new Set([...authors, ...[...n].sort((a, b) => b[1] - a[1]).map(([w]) => w)])];
}

/** Words a dictionary lacks or that are spelled like a name: ZAdam, bilevel, Quillfeather. */
const own = (words: string[], known: (w: string) => boolean) => words.filter((w) => key(w).length > 2 && (/\p{Lu}.*\p{Lu}/u.test(w) || !known(w)));

/** What to listen for. The recogniser takes 64 phrases at most: the author's own dictionary, then names and acronyms, then the rest. */
export function listenFor(paper: string[], dictionary: string[], known: (w: string) => boolean): string[] {
  const mine = own(paper, known), name = (w: string) => /^\p{Lu}/u.test(w);
  const seen = new Set<string>();
  return [...dictionary, ...mine.filter(name), ...mine.filter((w) => !name(w))].filter((w) => !seen.has(key(w)) && seen.add(key(w))).slice(0, 64);
}

/** A paper word in lower case keeps the capital of the word it replaces: the start of a sentence. */
const cased = (w: string, was: string) => (w === w.toLowerCase() && /^\p{Lu}/u.test(was) ? w[0].toUpperCase() + w.slice(1) : w);

/** `text` with the paper's words put back: only over a word nobody knows, or two words that together spell one of the paper's own. */
export function repair(text: string, paper: string[], known: (w: string) => boolean): string {
  const spelling = new Map<string, string>();
  for (const w of paper) if (!spelling.has(key(w))) spelling.set(key(w), w);
  const all = [...spelling].filter(([k]) => k.length > 4);
  const special = new Map(own([...spelling.values()], known).filter((w) => key(w).length > 3).map((w) => [key(w), w]));
  const near = (k: string, among: Iterable<[string, string]>, limit: number) => {
    let best: string | undefined, d = limit + 1;
    for (const [p, w] of among) if (Math.abs(p.length - k.length) < d) { const n = distance(k, p); if (n < d) { best = w; d = n; } }
    return best;
  };
  const isWord = (w: string) => w.split("-").every((p) => !key(p) || /^\d/.test(p) || spelling.has(key(p)) || known(p));
  const out: string[] = [], t = text.split(/\s+/).filter(Boolean);
  for (let i = 0; i < t.length; i++) {
    const a = key(t[i]), pair = i + 1 < t.length && !/[.,;:!?]$/.test(t[i]) ? a + key(t[i + 1]) : "";
    const joined = special.has(a) || special.has(key(t[i + 1] ?? "")) ? undefined : special.get(pair) ?? (pair.length > 5 ? near(pair, special, 1) : undefined);
    if (joined) { out.push(cased(joined, t[i]) + (/[.,;:!?]+$/.exec(t[i + 1])?.[0] ?? "")); i++; continue; }
    const [, before, word, after] = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u.exec(t[i])!;
    const better = special.get(a) ?? (a.length < 5 ? undefined : isWord(word) ? (word.includes("-") ? near(a, special, 1) : undefined) : near(a, all, Math.floor(a.length / 4)));
    out.push(before + (better ? cased(better, word) : word) + after);
  }
  return out.join(" ");
}
