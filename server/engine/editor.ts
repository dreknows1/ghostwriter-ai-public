// The line editor — one pass that swaps generic lines for lines from the user's story.
//
// SONGWRITING_ENGINE_PLAN.md §2 Step 5 warned that a free rewrite is "the photocopy
// machine with better branding". So this pass never touches the whole song: the model may
// only propose single-line swaps, and code decides which ones are allowed in. A swap must
// fit the same tune (syllables, and the rhyme where there was one), must not bring in a
// stock idea, and must not invent a name or a number. If the result is not at least as
// good on the code checks, the original song ships untouched.

import { parseDraft, estimateSyllables, rhymeKey } from "./checks";
import { bannedPhrasesIn, distinctIdeas, findStockLines, fold, foldedWords, stockIdeasIn, storyNames } from "./cliche";
import { parseFirstJson } from "./json";

export const MAX_SWAPS = 8;

export type EditorOptions = {
  story: string;
  /** what the song is about when there is no story (theme, purpose, brief) */
  about?: string;
  language?: string;
  bannedPhrases?: string[];
  sacred?: boolean;
  /** lines that must stay exactly as they are (the user's own words on edits and imports) */
  keep?: string[];
  generate: (prompt: string) => Promise<string>;
};

export type EditorResult = { draft: string; swapped: Array<{ from: string; to: string }> };

const lineKey = (s: string) => fold(s).replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
const adlibsOf = (s: string) => s.match(/\([^)]*\)/g) || [];
const withoutAdlibs = (s: string) => s.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();

type Candidate = { n: number; line: string; section: string; flag?: string };

/** The lines the editor may look at: sung lines, once each, minus the title hook and kept lines. */
export function editableLines(draft: string, opts: Pick<EditorOptions, "story" | "bannedPhrases" | "sacred" | "keep">): Candidate[] {
  const parsed = parseDraft(draft);
  const hook = lineKey(parsed.title || "");
  const keep = new Set((opts.keep || []).map(lineKey));
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const section of parsed.sections) {
    for (const line of section.lines) {
      const key = lineKey(line);
      if (!key || seen.has(key)) continue; // ad-lib-only lines have no key
      seen.add(key);
      if (keep.has(key)) continue;
      if (hook && (key === hook || ` ${key} `.includes(` ${hook} `))) continue;
      const stock = stockIdeasIn(line, opts.story, { sacred: opts.sacred });
      const banned = bannedPhrasesIn(line, opts.bannedPhrases || [], opts.story);
      const flag = stock[0]?.label || (banned.length ? `the stock phrase "${banned[0]}"` : undefined);
      out.push({ n: out.length + 1, line, section: section.tag, flag });
    }
  }
  return out;
}

export function editorPrompt(candidates: Candidate[], opts: EditorOptions): string {
  const lang = String(opts.language || "English").trim();
  const listing = candidates
    .map((c) => `${c.n}. (${c.section.split(/[—:,-]/)[0].trim()}) ${c.line}${c.flag ? `   <<< STOCK: ${c.flag}` : ""}`)
    .join("\n");
  const source = opts.story.trim()
    ? `THE STORY (the only source of facts):\n${opts.story.trim()}`
    : `There is no personal story. The song is about: ${opts.about || "the subject of the lines below"}. Use ordinary real things anyone could own or do. Never invent names, dates or places.`;
  return `You are a lyric line editor. Swap only the lines that any stranger could have sung about their own life.

${source}

THE LINES:
${listing}

Every line marked STOCK must be swapped. Then look for other generic lines: ones with no person, object, place, action or spoken words in them. At most ${MAX_SWAPS} swaps in total. Leave good lines alone, including plain honest ones that carry the feeling.

Each new line must:
- say something true from the story, using a detail the song has not used yet when there is one
- be singable to the same tune: about the same number of syllables, and the same end rhyme if the old line rhymed
- sound like a person talking, not like poetry${/^english$/i.test(lang) ? "" : `\n- be in natural ${lang}`}
- add no name, number, place or event that the story does not give you

Return ONLY a JSON array, for example [{"n":3,"line":"the new line"}]. Return [] if nothing needs changing.`;
}

/** Would this swap still fit the tune, stay true, and be an improvement? */
function allowed(oldLine: string, newLine: string, flagged: boolean, partnerKeys: string[], known: string, opts: EditorOptions): boolean {
  if (!newLine || newLine.length > 140 || /[\r\n[\]{}#<>]/.test(newLine)) return false;
  if (lineKey(newLine) === lineKey(oldLine) || !lineKey(newLine)) return false;
  if (stockIdeasIn(newLine, opts.story, { sacred: opts.sacred }).length) return false;
  if (bannedPhrasesIn(newLine, opts.bannedPhrases || [], opts.story).length) return false;
  const before = estimateSyllables(withoutAdlibs(oldLine));
  const after = estimateSyllables(withoutAdlibs(newLine));
  if (Math.abs(before - after) > 3) return false;
  // Nothing invented: every name and number must already be in the story or the song.
  const knownWords = new Set(foldedWords(known));
  // (The first word is skipped: every line starts with a capital.)
  if (storyNames(newLine).some((name) => !knownWords.has(fold(name)))) return false;
  if ((newLine.match(/\d+/g) || []).some((d) => !known.includes(d))) return false;
  // Keep the rhyme where there was one. A flagged cliché may break it: a true line beats a tidy one.
  const oldKey = rhymeKey(withoutAdlibs(oldLine));
  const rhymed = oldKey !== null && partnerKeys.includes(oldKey);
  if (rhymed && !flagged) {
    const newKey = rhymeKey(withoutAdlibs(newLine));
    const vowel = (k: string | null) => (k || "").match(/^[aeiouy]+/)?.[0] || "";
    if (!newKey || (newKey !== oldKey && vowel(newKey) !== vowel(oldKey))) return false;
  }
  return true;
}

export async function editGenericLines(draft: string, opts: EditorOptions): Promise<EditorResult> {
  const untouched: EditorResult = { draft, swapped: [] };
  const candidates = editableLines(draft, opts);
  if (!candidates.length) return untouched;

  let proposals: any;
  try {
    proposals = parseFirstJson(await opts.generate(editorPrompt(candidates, opts)));
  } catch {
    return untouched; // the editor is a bonus; losing it never costs the user their song
  }
  if (!Array.isArray(proposals)) return untouched;

  const parsed = parseDraft(draft);
  const known = `${opts.story}\n${opts.about || ""}\n${draft}`;
  const swaps = new Map<string, { from: string; to: string }>();
  for (const p of proposals) {
    if (swaps.size >= MAX_SWAPS) break;
    const target = candidates.find((c) => c.n === Number(p?.n));
    if (!target || swaps.has(lineKey(target.line))) continue;
    const to = String(p?.line || "").trim().replace(/^["“](.*)["”]$/, "$1").trim();
    const section = parsed.sections.find((s) => s.lines.includes(target.line));
    const at = section ? section.lines.indexOf(target.line) : -1;
    const partners = section
      ? section.lines.filter((_, i) => i !== at && Math.abs(i - at) <= 2).map((l) => rhymeKey(withoutAdlibs(l))).filter((k): k is string => !!k)
      : [];
    if (!allowed(target.line, to, !!target.flag, partners, known, opts)) continue;
    swaps.set(lineKey(target.line), { from: target.line, to });
  }
  if (!swaps.size) return untouched;

  // Swap every repeat of the line, so choruses stay identical. Ad-libs are kept.
  const lyricsAt = draft.search(/^###\s*lyrics\s*$/im);
  const body = draft
    .slice(lyricsAt)
    .split(/\r?\n/)
    .map((raw) => {
      if (/^\s*\[/.test(raw)) return raw;
      const swap = swaps.get(lineKey(raw));
      if (!swap) return raw;
      const adlibs = adlibsOf(raw);
      return adlibs.length && !adlibsOf(swap.to).length ? `${swap.to} ${adlibs.join(" ")}` : swap.to;
    })
    .join("\n");
  return { draft: draft.slice(0, lyricsAt) + body, swapped: [...swaps.values()] };
}

/** How many different stock ideas a finished song still carries. */
export function stockCount(draft: string, story: string, sacred = false): number {
  return distinctIdeas(findStockLines(parseDraft(draft).lyricLines, story, { sacred })).length;
}

/**
 * The editor for paths that have no full check suite (standard writing, edits, imports):
 * keep the edited song only if it is whole and carries no more stock ideas than before.
 */
export async function polishSong(draft: string, opts: EditorOptions & { timeoutMs?: number }): Promise<EditorResult> {
  if (!/^###\s*lyrics\s*$/im.test(draft)) return { draft, swapped: [] };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<EditorResult>((resolve) => {
    timer = setTimeout(() => resolve({ draft, swapped: [] }), opts.timeoutMs ?? 25000);
  });
  const result = await Promise.race([editGenericLines(draft, opts), late]).catch(() => ({ draft, swapped: [] }));
  clearTimeout(timer);
  const before = parseDraft(draft);
  const after = parseDraft(result.draft);
  const whole = after.title === before.title && after.sections.length === before.sections.length && after.lyricLines.length === before.lyricLines.length;
  return whole && stockCount(result.draft, opts.story, opts.sacred) <= stockCount(draft, opts.story, opts.sacred) ? result : { draft, swapped: [] };
}

/** Models sometimes leave their rhyme list at the end of a line: "(me / be / enough)".
 * The music generator would sing it, so it goes. Real ad-libs never use a spaced slash. */
export function dropWorkingNotes(draft: string): string {
  const start = draft.search(/^###\s*lyrics\s*$/im);
  if (start < 0) return draft;
  return draft.slice(0, start) + draft.slice(start).replace(/[ \t]*\([^()\n]* \/ [^()\n]*\)/g, "");
}
