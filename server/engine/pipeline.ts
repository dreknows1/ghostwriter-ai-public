// The curriculum engine (Phase 1 — R&B). SONGWRITING_ENGINE_PLAN.md §2 is the spec:
// story arrives whole → structured brief → room landing → hook candidates →
// melody plan → section jobs → one draft → line editor → code checks.
// The line editor (editor.ts) may only swap single generic lines, and only when code
// agrees the swap fits the tune and the story. It never rewrites the song.
// Fail-loud: if every draft fails checks after one retry, the user gets an honest
// "let's try again" — never a least-bad song.

import type { Brief, CompiledCurriculum, DraftReport, GenrePack, Landing, MusicalSpec, RoomCard } from "./types";
import { landRoom, describeLanding } from "./landing";
import { runChecks } from "./checks";
import { parseFirstJson } from "./json";
import { bannedPhrasesIn, fold, foldedWords, GENERIC_HOOK_WORDS, isStockImageWord, stockIdeasIn, storyMatchesLyricLanguage, storyNames } from "./cliche";
import { addMelodyToSound, melodyForWriter, planMelody, type MelodyPlan } from "./melody";
import { dropWorkingNotes, editGenericLines } from "./editor";
import { SONG_MODEL } from "../models";

export { parseFirstJson };

export const ENGINE_VERSION = "v3.3-story-melody";
// Pinned per plan §5 (drift protection). Changing this requires re-running the
// frozen regression batch and re-gating with the founder. Moved off GPT-4.1 (shut down
// 14 January 2027) on 2026-12-24; server/models.ts has the reason, settings and safety net.
export const ENGINE_MODEL = SONG_MODEL;

/** "plan" = low-temperature JSON planning; "write" = the creative draft chain;
 * "edit" = single-line swaps, returned as JSON. */
export type EngineGenerate = (prompt: string, kind: "plan" | "write" | "edit") => Promise<string>;
export type EngineStage = (label: string) => void;

export type EngineInputs = {
  genre: string;
  story: string;
  vocals?: string;
  subGenre?: string;
  // Song Builder picks — structured constraints the brief must honor (never prose)
  theme?: string;
  purpose?: string;
  audience?: string;
  /** a user-chosen title: becomes THE hook, no candidates generated */
  title?: string;
  /** Song Builder instrument picks (comma-joined), featured in the render */
  instrumentation?: string;
  /** lyric language (English default). Tags stay English; sung parens follow the language. */
  language?: string;
  /** melody-plan seed; a fresh one is made for every song when it is missing */
  seed?: string;
  /** melody signatures of this writer's recent songs, so the next one moves differently */
  recentMelodies?: string[];
  /** titles this writer already has, so hooks are not repeated */
  recentTitles?: string[];
};

export type EngineResult = {
  text: string;
  meta: {
    engineVersion: string;
    curriculumHash: string;
    landing: Landing;
    landingNote: string;
    hook: string;
    brief: Brief;
    draftsTried: number;
    winnerWarnings: number;
    /** remembered by the app and sent back as recentMelodies */
    melody: string;
    /** how many generic lines the editor replaced */
    linesSwapped: number;
  };
};

/** The genre isn't covered by the curriculum engine yet — caller falls back to interim. */
export class EngineNotAvailable extends Error {
  code = "engine_not_available";
}

/** Every draft failed code checks (plan Step 6): honest 422, never a least-bad song. */
export class EngineFailure extends Error {
  code = "engine_all_drafts_failed";
  status = 422;
  reasons: string[];
  constructor(reasons: string[]) {
    super("The writing didn't meet the bar this time. Let's try again — you were not charged.");
    this.reasons = reasons;
  }
}

/** Fold to a match key: strip accents/diacritics so "Reggaetón" == "reggaeton". */
function genreKey(s: string): string {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9&]/g, "");
}

export function resolveGenre(curriculum: CompiledCurriculum, genre: string): GenrePack | null {
  const norm = genreKey(genre);
  for (const pack of Object.values(curriculum.genres)) {
    const candidates = [pack.id, pack.name, ...pack.aliases].map(genreKey);
    if (candidates.includes(norm)) return pack;
  }
  return null;
}

export function voiceLine(vocals?: string): string {
  const v = String(vocals || "Female Solo");
  if (/duet|duo|group/i.test(v)) return "duet vocals";
  if (/male/i.test(v) && !/female/i.test(v)) return "male vocal";
  return "female vocal";
}

async function planJson(generate: EngineGenerate, prompt: string): Promise<any> {
  try {
    return parseFirstJson(await generate(prompt, "plan"));
  } catch {
    return parseFirstJson(await generate(`${prompt}\n\nReturn ONLY the JSON. No prose, no markdown fences.`, "plan"));
  }
}

const STOPWORDS = new Set(
  "the a an and or but so of to in on at for with from by is are was were be been am i you he she it we they me him her them my your his its our their this that these those as if then than when where what who how not no yes do does did done have has had will would could should can just really very about into over under again there here all any some one two also".split(" ")
);

/** Distinctive words from the user's story — the currency of story-fit scoring.
 * Names count whatever their length: "Rosa" says more than any long word. */
export function storyTokens(story: string): string[] {
  const seen = new Set<string>(storyNames(story).map(fold));
  for (const w of foldedWords(story)) {
    if (w.length > 4 && !STOPWORDS.has(w)) seen.add(w);
  }
  return [...seen];
}

/** Words that make a hook a statement rather than a pile of nouns. */
const SPEAKING_WORDS = new Set(
  ("i im ive ill you youre youll your he she they we me my us dont didnt cant wont never not aint still " +
    "yo tu me te no nunca je tu moi te ne pas eu voce nao").split(" ")
);

/** A sung-out final vowel; a silent final e ("love") does not count. */
const OPEN_VOWEL_END = /(?:[aiou]|[aeiou]y|[aeiou]e|ee|oh|ah|ow|igh)$/;

/** Code-scored hook selection (plan Step 2): the story's own details first, then
 * singable length. Generic love-song words and stock ideas lose points, so a hook only
 * this person could sing beats a familiar phrase with one keyword dropped in. */
export function scoreHook(hook: string, tokens: string[]): number {
  const words = foldedWords(hook);
  let score = 0;
  if (words.length >= 2 && words.length <= 6) score += 2;
  else if (words.length <= 8 && words.length > 6) score += 1;
  const stems = new Set(tokens.map((t) => t.slice(0, 5)));
  const fromStory = new Set(words.filter((w) => w.length > 2 && stems.has(w.slice(0, 5))));
  score += Math.min(3, fromStory.size) * 2;
  const generic = words.filter((w) => GENERIC_HOOK_WORDS.has(w) && !fromStory.has(w)).length;
  score -= generic;
  if (words.some((w) => SPEAKING_WORDS.has(w))) score += 1.5;
  if (stockIdeasIn(hook).length) score -= 3;
  if (OPEN_VOWEL_END.test(words[words.length - 1] || "")) score += 0.5;
  if (/["“”:;]/.test(hook)) score -= 1;
  return score;
}

// Words that describe or connect an image but aren't the thing itself — allowed
// alongside a real noun, but never enough to make an image concrete on their own.
const IMAGE_MODIFIERS = new Set(
  ("the a an my your his her our their this that of in on at with and or to for from by " +
    "between beneath beyond around through without within into onto over under us we you me it " +
    "old broken little big small warm cold soft hard bright dark faded fading last first final only " +
    "one two every long short sweet gentle quiet loud deep high low new young lost sweetest").split(" ")
);

const imageWords = (image: string) => foldedWords(image).filter((w) => w.length > 2 && !IMAGE_MODIFIERS.has(w));

/** The concrete-image law (BRAIN Layer 2): a central image must name at least one real
 * thing — a word that is not an abstraction, a mere modifier, or an image every
 * generated song reaches for. "orange enamel pot" passes (pot); "fading sunlight",
 * "guiding lighthouse" and "broken heart strings" do not. A stock image is fine when it
 * is really in the user's story. */
export function isConcreteImage(image: string, abstractionWords: string[], story = ""): boolean {
  const abstract = new Set(abstractionWords.map(fold));
  const own = new Set(foldedWords(story));
  return imageWords(image).some((w) => !abstract.has(w) && (!isStockImageWord(w) || own.has(w)));
}

/** Does the image come from the story? True when there is nothing to compare against. */
export function imageIsFromStory(image: string, story: string, language?: string): boolean {
  if (storyTokens(story).length < 2 || !storyMatchesLyricLanguage(story, language)) return true;
  const stems = new Set(foldedWords(story).filter((w) => w.length > 2).map((w) => w.slice(0, 5)));
  return imageWords(image).some((w) => stems.has(w.slice(0, 5)));
}

function picksBlock(inputs: EngineInputs): string {
  const picks: string[] = [];
  if (inputs.theme) picks.push(`Theme: ${inputs.theme}`);
  if (inputs.purpose) picks.push(`What the song should do: ${inputs.purpose}`);
  if (inputs.audience) picks.push(`Who it speaks to: ${inputs.audience}`);
  if (inputs.instrumentation) picks.push(`Featured instruments: ${inputs.instrumentation}`);
  if (!picks.length) return "";
  return `\nTHE USER'S CHOICES (honor these exactly — they are decisions, not suggestions):\n${picks.join("\n")}\n`;
}

function briefPrompt(story: string, card: RoomCard, inputs: EngineInputs, imageFeedback = ""): string {
  const storyBlock = story
    ? `THE STORY (the user's own words):\n${story}`
    : `No story details were given — build the brief from the choices alone. Keep it universal but concrete, and NEVER invent fake personal details (no invented names, streets, dates, or events pretending to be the user's).`;
  const lang = String(inputs.language || "English").trim();
  const langNote = /^english$/i.test(lang)
    ? ""
    : `\n\nLANGUAGE: this song's lyrics will be written in ${lang}. The "centralImage" field MUST be written in ${lang} — the exact plain word or short phrase a ${lang} lyric would sing for that real object (e.g. the ${lang} words for the mug, the jacket, the kitchen table), because the song returns to this image IN ${lang} and it is checked against the ${lang} lyrics. Keep it a concrete photographable thing, just named in ${lang}. Every other field stays in English.`;
  return `You are planning a song. Do not write any lyrics. Read the story and return ONLY a JSON object.

THE ROOM this song lives in: ${card.name} — ${card.oneLine}
Its tempo & groove: ${card.tempoGroove}
${picksBlock(inputs)}
${storyBlock}${imageFeedback ? `\n\nIMPORTANT — fix your central image: ${imageFeedback}` : ""}${langNote}

Return JSON with exactly these string fields:
{
  "coreEmotion": "the ONE specific feeling (not a category — 'the ache of hearing they moved on' not 'sadness')",
  "purpose": "what this song is FOR (dance, testify, feel seen, flirt, grieve...)",
  "pov": "who is speaking, to whom, and why now",
  "turn": "what changes inside this song — where it starts, where it turns, where it lands",
  "centralImage": "ONE real object or place you could photograph, named in 2-5 plain words. ${story ? "Take it straight from the story, in the story's own words: the thing someone held, wore, cooked, drove, fixed or kept. Choose the oddest true detail over the prettiest one." : "Something ordinary anyone could own, with a use and a wear mark — never a fake personal detail."} REJECTED: weather, light, colors, distance, memories, promises, lighthouses, angels, wings, stars — those are moods or stock pictures, not this person's things.",
  "spec": {
    "tempo": "a BPM range for THIS song, inside the room's range",
    "groove": "straight / swung / half-time — the feel for THIS song",
    "barsPerSection": "bars for verse / chorus / bridge, e.g. 'verse 8, chorus 8, bridge 4'",
    "wordDensity": "low / moderate / high — how densely words sit on this tempo"
  }
}`;
}

function validateBrief(raw: any, card: RoomCard, landing: Landing): Brief {
  const s = (v: any, fallback: string): string => {
    const t = typeof v === "string" ? v.trim() : "";
    return t || fallback;
  };
  const spec: MusicalSpec = {
    tempo: s(raw?.spec?.tempo, card.tempoGroove),
    groove: s(raw?.spec?.groove, "straight"),
    barsPerSection: s(raw?.spec?.barsPerSection, "verse 8, chorus 8, bridge 4"),
    wordDensity: s(raw?.spec?.wordDensity, "moderate"),
  };
  const brief: Brief = {
    coreEmotion: s(raw?.coreEmotion, ""),
    purpose: s(raw?.purpose, ""),
    pov: s(raw?.pov, ""),
    turn: s(raw?.turn, ""),
    centralImage: s(raw?.centralImage, ""),
    spec,
    landing,
  };
  if (!brief.coreEmotion || !brief.purpose || !brief.pov || !brief.turn || !brief.centralImage) {
    throw new Error("brief incomplete");
  }
  return brief;
}

function hooksPrompt(story: string, brief: Brief, card: RoomCard, inputs: EngineInputs): string {
  const source = story
    ? `built from something that happens, is said, or is named in THIS story — a stranger should not be able to guess the song it belongs to`
    : `built from the core emotion and the user's choices — concrete and singable, but NEVER inventing fake personal details`;
  const storyBlock = story ? `THE STORY:\n${story}\n\n` : "";
  const used = cleanList(inputs.recentTitles);
  return `You are naming a song, the way real writers sing twenty and keep one. Return ONLY a JSON array of 12 strings.

${storyBlock}Each string is a hook/title candidate: short (2-6 words), rhythmic, emotionally loaded, ${source}. In this room (${card.name}), a hook that means two things at once beats a sincere flat one — but it must land naturally, never announced.

Make the twelve genuinely different: some are things a person would say out loud, some an instruction, some a name or a place, some an action, some an ordinary phrase flipped. Do not drop a story word into a familiar love-song phrase. Avoid the words love, heart, forever, dream, soul, night and light.${used.length ? `\nThis writer already has these titles, so stay away from them and their patterns: ${used.join("; ")}.` : ""}

Core emotion: ${brief.coreEmotion}
The turn: ${brief.turn}
${picksBlock(inputs)}`;
}

/** Short list of short strings from the client; anything else is dropped. */
function cleanList(list: unknown, max = 8): string[] {
  return (Array.isArray(list) ? list : [])
    .map((x) => String(x || "").replace(/[\r\n]+/g, " ").trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, max);
}

function sectionsPrompt(brief: Brief, hook: string, card: RoomCard, melody: MelodyPlan, rap: boolean): string {
  return `Plan the sections for one song. No lyrics. Return ONLY a JSON array of 4-8 objects like {"tag":"[Verse]","job":"..."}.

Allowed tags: [Intro] [Verse] [Pre-Chorus] [Chorus] [Post-Chorus] [Hook] [Refrain] [Bridge] [Interlude] [Breakdown] [Build Up] [Drop] [Outro] (repeat [Verse]/[Chorus] as needed).
Every job is one sentence saying what THAT section must do for THIS song (what verse 1 establishes, what the bridge reveals), and how its rhythm and energy differ from the section before it. The chorus/hook builds around "${hook}".
The verses carry the story: as long as the chorus or longer (about 6-8 lines each), each adding something new and specific.

THIS SONG'S MELODY PLAN (follow it, unless a room rule below plainly forbids part of it — then take the nearest thing the room allows):
${melodyForWriter(melody, { rap })}

The room: ${card.name} — ${card.oneLine}
How this room writes (these rules win; if the room vamps, PLAN the vamp; not every song needs a pre-chorus, a bridge or a giant last chorus):
${card.writingDials.map((d) => `- ${d}`).join("\n")}
Bars: ${brief.spec.barsPerSection}. The song's turn: ${brief.turn}. The central image: ${brief.centralImage}`;
}

type SectionPlan = Array<{ tag: string; job: string }>;

function validateSections(raw: any): SectionPlan {
  if (!Array.isArray(raw) || raw.length < 4 || raw.length > 10) throw new Error("bad section plan");
  const plan: SectionPlan = raw.map((s: any) => ({
    tag: String(s?.tag || "").trim(),
    job: String(s?.job || "").trim(),
  }));
  const tags = plan.map((p) => p.tag);
  if (!tags.some((t) => t.startsWith("[Verse")) || !tags.some((t) => t.startsWith("[Chorus"))) {
    throw new Error("section plan missing verse or chorus");
  }
  if (plan.some((p) => !p.tag.startsWith("[") || !p.job)) throw new Error("malformed section");
  return plan;
}

function writerPrompt(args: {
  core: string;
  pack: GenrePack;
  card: RoomCard;
  brief: Brief;
  hook: string;
  sections: SectionPlan;
  story: string;
  vocals?: string;
  variant: "straight" | "hook-first";
  guidance?: string;
  bannedPhrases: string[];
  hookLocked: boolean;
  instrumentation?: string;
  language?: string;
  melody: MelodyPlan;
  rap: boolean;
}): string {
  const { core, pack, card, brief, hook, sections, story, vocals, variant, guidance, bannedPhrases, hookLocked, instrumentation, language, melody, rap } = args;
  const lang = String(language || "English").trim();
  const languageLine = /^english$/i.test(lang)
    ? ""
    : `\nLANGUAGE: write ALL lyrics in ${lang} — natural, native phrasing a native speaker would sing, in the REGIONAL VARIETY of ${lang} this genre comes from (never a flattened, neutral standard), never translated-sounding. Bracket [tags] and the SUNO Prompt stay in ENGLISH; sung words in (parentheses) follow the lyrics' language. The Title is in ${lang}.\n`;
  const sectionLines = sections.map((s) => `${s.tag} — ${s.job}`).join("\n");
  const approach =
    variant === "hook-first"
      ? "Approach: get the chorus singing first in your head, then build every verse toward it. Output in normal top-to-bottom order."
      : "Approach: write the song straight through, top to bottom, one voice, one sitting.";
  const banList = bannedPhrases.slice(0, 40).join("; ");
  return `You are writing one real song for one specific person.

${story ? `=== THE STORY (their own words, and the only source of facts) ===\n${story}\n\nBefore writing, find the five details only this person could have given you. Spread them across the song: names, places, what was said, what someone did with their hands. Never invent replacements for them.` : `=== NO STORY WAS GIVEN ===\nWrite from the brief alone. Keep it universal but concrete. NEVER invent fake personal details — no invented names, streets, dates, or events pretending to be the user's.`}

=== THE ONE RULE ABOVE ALL ===
If a stranger could have sung a line about their own life, it has failed: say the specific true thing instead. Concrete nouns over feeling-words. This covers the worn-out IDEAS however you reword them: time slipping away, storms and lighthouses, broken hearts, angels watching, tears like rain, guiding lights, learning to fly, fading memories, whispers and echoes, holding on forever.
BANNED phrases — even one fails the song: ${banList}.

=== THIS SONG ===
Core emotion: ${brief.coreEmotion}
Purpose: ${brief.purpose}
Point of view: ${brief.pov}
The turn: ${brief.turn}
Musical spec: tempo ${brief.spec.tempo}; groove ${brief.spec.groove}; ${brief.spec.barsPerSection}; word density ${brief.spec.wordDensity}.
The central image: ${brief.centralImage} — the song returns to it and it means more each time.
${hookLocked
  ? `The hook (and title) is FIXED: ${hook}. Use it exactly as the Title and lead the chorus with it, word-for-word.`
  : `Suggested hook: ${hook} — keep it, or sharpen it into a stronger, more specific hook straight from the story. Whatever you choose becomes BOTH the Title AND the line that leads the chorus, word-for-word. Title and chorus must use the SAME hook.`}
Section plan:
${sectionLines}

=== THIS SONG'S MELODY (write words that force this tune; the room's rules win where they disagree) ===
${melodyForWriter(melody, { rap })}
Verse and chorus are two different rhythmic ideas: different line length, different stresses, different shape.

=== THE CRAFT (applies to every song) ===
${core}

=== HOW A ${pack.name.toUpperCase()} WRITER THINKS ===
${pack.profileText}

=== THE ROOM: ${card.name} ===
${card.oneLine}
Tempo & groove: ${card.tempoGroove}
How the writing changes in this room:
${card.writingDials.map((d) => `- ${d}`).join("\n")}
What makes it a parody (avoid every one of these): ${card.parodyTraps}

=== THE PERFORMANCE ===
${card.performance.prose}
Include AT LEAST ${card.performance.minAdlibs} adlib/backing lines across the song (density: ${card.performance.adlibDensity}).
- Give each section a header on its own line that names the section AND how it is performed: who sings, what plays, how loud. Vary them. Do not open on "soft" or "intimate" unless the melody plan opens quietly.
- Parentheses are HEARD: sung answers and backing lines, or a short scene sound. Use them where a singer would answer or the room would react.
- Energy rises and falls the way this room does, never one fixed shape.

${approach}${guidance ? `\n\nOne more thing from the last attempt: ${guidance}` : ""}

Vocal: ${voiceLine(vocals)}.${languageLine}

=== ACCENT & DIALECT (overrides any "plain English" or "never an accent" note above) ===
In the SUNO Prompt, name the lead vocal's native accent: the accent of the people and region this genre comes from, never a default American or "neutral" one. The accent lives in the VOICE only. Never re-spell words to fake it, and never invent dialect, patois or pidgin in the lyric; only the user's own dialect, if they wrote it, may appear. Use the tradition's own natural idiom, not American slang the genre would not use.

Return exactly this format:
Title: ${hookLocked ? hook : "<your final hook>"}
### SUNO Prompt
One 40-60 word production prompt for this exact song: tempo, groove, instruments, vocal, and how the melody moves. Ground it in this room's sound (never name real artists — describe the sound instead)${instrumentation ? `, and FEATURE the writer's chosen instruments: ${instrumentation}` : ""}: ${card.rendering}
### Lyrics
The song, with section tags in brackets.

This is creative fiction for a music app. If you cannot write it, return ONLY the line "GENERATION_DECLINED".`;
}

/** For auto-hooks, the title should BE the line the chorus actually loops — the writer
 * sometimes titles the song something poetic that differs from its own chorus hook. Adopt
 * the dominant chorus line as the Title so the sung hook and the title always agree (and
 * the listener gets the memorable line as the title). Never touches a user-locked title. */
export function adoptChorusHookAsTitle(draft: string): string {
  const lyricsAt = draft.search(/^###\s*lyrics\s*$/im);
  if (lyricsAt === -1) return draft;
  const body = draft.slice(lyricsAt);
  const HOOK_TAG = /^\s*\[(chorus|hook|refrain|post-?chorus|vamp)/i;
  const ANY_TAG = /^\s*\[[^\]]+\]/;
  const lines = body.split(/\r?\n/);
  const counts = new Map<string, { display: string; n: number }>();
  let inHook = false;
  for (const raw of lines) {
    if (ANY_TAG.test(raw)) { inHook = HOOK_TAG.test(raw); continue; }
    if (!inHook) continue;
    const display = raw.replace(/\([^)]*\)/g, "").trim(); // drop adlibs
    const key = display.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
    const words = key.split(" ").filter(Boolean);
    if (words.length < 2 || words.length > 9) continue;
    const cur = counts.get(key) || { display, n: 0 };
    cur.n += 1;
    counts.set(key, cur);
  }
  // Prefer the most-repeated line; on ties, the shorter one (that's the hook, not a
  // longer chorus line that happened to repeat).
  let best: { display: string; n: number; words: number } | null = null;
  for (const v of counts.values()) {
    if (v.n < 2) continue;
    const words = v.display.split(/\s+/).length;
    if (!best || v.n > best.n || (v.n === best.n && words < best.words)) best = { ...v, words };
  }
  if (!best) return draft;
  const title = best.display.replace(/[—–-]+$/, "").trim();
  if (!title) return draft;
  // Replace the existing Title line (or insert one if somehow missing).
  if (/^\s*title\s*:/im.test(draft)) {
    return draft.replace(/^\s*title\s*:.*$/im, `Title: ${title}`);
  }
  return `Title: ${title}\n${draft}`;
}

/** Plain writer-voice guidance from failed check ids (plan: never paste raw checker strings). */
const GUIDANCE: Record<string, string> = {
  "story-fidelity": "use the real details from the story — name the actual places, objects, and moments the writer gave you",
  "hook-placement": "the chorus must be built around the hook — the hook line leads it",
  "chorus-consistency": "the chorus is the same words every time it returns",
  format: "keep the exact Title / SUNO Prompt / Lyrics format with bracketed section tags",
  "leaked-labels": "the lyrics must contain only the song itself — no notes, no labels, no planning talk",
  "banned-phrases": "some lines were stock phrases that belong to no one's story — say the specific true thing instead",
  "stock-ideas": "several lines used worn-out song ideas (storms, angels, tears like rain, time slipping away, broken hearts) — replace each with something that really happened in the story",
  "story-names": "sing at least one of the names or places from the story",
  "section-contrast": "verse and chorus lines were the same length — make the chorus lines clearly shorter or longer than the verse lines, as the melody plan says",
  "central-image": "keep coming back to the one real thing at the center of this song — put it in the listener's hands",
  "artist-names-in-suno": "describe the sound in the production prompt without naming any real artist",
  "adlibs-present": "add the room's adlibs in parentheses where a singer would answer or echo — this song sounds bare without them",
  "performance-tags": "fold this room's delivery into the section headers, like [Chorus: belted] or [Verse: soft]",
  "invalid-tags": "a colon is only valid after a section word ([Chorus: belted]); remove invented tags like [Energy: High]",
  "tags-own-line": "every square-bracket tag goes on its own line, never inside a lyric line",
  "verse-substance": "make the verses carry the story — as long as the chorus or longer, each adding new specific detail, never thin 4-line verses under a big hook",
  "empty-tags": "don't stack delivery tags on empty lines — fold them into the section header like [Chorus: belted]",
};

function guidanceFor(reports: DraftReport[]): string {
  const failed = new Set<string>();
  for (const r of reports) for (const c of r.checks) if (!c.ok && (c.severity === "fail" || c.retry)) failed.add(c.id);
  const lines = [...failed].map((id) => GUIDANCE[id]).filter(Boolean);
  return lines.join("; ");
}

const RAP = /\b(rap|drill|afro-?trap)\b/; // a room's own name; "trap soul" is sung
const RAP_PACKS = ["hiphop", "latintrap", "rapfr", "slam"];
const SACRED = /\b(gospel|worship|praise|hymn\w*|spirituals?)\b/;
const ONE_TUNE = /\b(aab|strophic)\b/;

/** What kind of writing this room does, read from its own page. */
export function roomTraits(pack: GenrePack, card: RoomCard): { rap: boolean; sacred: boolean; oneTune: boolean } {
  const name = fold(`${pack.name} ${pack.id} ${card.name}`);
  return {
    rap: RAP.test(name) || RAP_PACKS.includes(pack.id),
    sacred: SACRED.test(name),
    oneTune: ["blues", "fado"].includes(pack.id) || ONE_TUNE.test(fold(card.writingDials.join(" "))),
  };
}

type SongPlan = {
  pack: GenrePack;
  card: RoomCard;
  landing: Landing;
  landingNote: string;
  brief: Brief;
  story: string;
  /** hook candidates, best first (empty when the user brought their own title) */
  rankedHooks: string[];
};

/** The shared front half: landing → brief → hook candidates. Used by the full engine
 * run AND by the Song Builder's title-ideas step. */
async function planSong(
  curriculum: CompiledCurriculum,
  inputs: EngineInputs,
  generate: EngineGenerate,
  stage: EngineStage
): Promise<SongPlan> {
  const pack = resolveGenre(curriculum, inputs.genre);
  if (!pack) throw new EngineNotAvailable(`no curriculum for genre "${inputs.genre}"`);

  const story = String(inputs.story || "").trim();
  // The Song Builder makes the story optional: picks alone can carry a song.
  if (story.length < 10 && !inputs.theme) {
    throw Object.assign(new Error("Pick a theme or tell us the story first — a few sentences in your own words."), {
      status: 400,
      code: "story_required",
    });
  }

  stage("Reading your story...");
  const landing = landRoom(pack, story, inputs.subGenre);
  const card = pack.rooms.find((r) => r.id === landing.roomId);
  if (!card) throw new EngineNotAvailable(`room "${landing.roomId}" missing from pack`);
  const landingNote = describeLanding(landing, pack);
  stage(`Room: ${card.name} — ${landingNote}`);

  // Plan the brief, then enforce the concrete-image law: if the central image is pure
  // abstraction (sun, colors, distance...), re-plan with explicit feedback. Up to 3 tries,
  // then fail loud — a song with no real thing at its center is the greeting-card failure.
  let brief!: Brief;
  let imageFeedback = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    brief = validateBrief(await planJson(generate, briefPrompt(story, card, inputs, imageFeedback)), card, landing);
    const concrete = isConcreteImage(brief.centralImage, curriculum.abstractionWords, story);
    // The image should be the user's own. Two tries to find one, then a real thing is enough.
    if (concrete && (attempt === 2 || imageIsFromStory(brief.centralImage, story, inputs.language))) break;
    imageFeedback = concrete
      ? `Your last central image "${brief.centralImage}" is not in the story. Choose a real object or place the story actually mentions, in the story's own words.`
      : `Your last central image "${brief.centralImage}" was too abstract — it named a mood, not a thing. Give ONE real object or place you could photograph ${story ? "from the story" : "with a use and a wear mark"}, never a weather/light/feeling word or a stock picture (too abstract to hold).`;
    if (attempt === 2) {
      throw new EngineFailure(["could not anchor the song to a concrete image"]);
    }
  }

  const userTitle = String(inputs.title || "").trim();
  if (userTitle) {
    return { pack, card, landing, landingNote, brief, story, rankedHooks: [] };
  }

  stage("Writing hooks...");
  const hooksRaw = await planJson(generate, hooksPrompt(story, brief, card, inputs));
  const hooks: string[] = (Array.isArray(hooksRaw) ? hooksRaw : [])
    .map((h: any) => String(h || "").trim())
    .filter((h: string) => h.length > 0 && h.length < 60 && !bannedPhrasesIn(h, curriculum.bannedPhrases, story).length);
  if (hooks.length < 5) throw new EngineFailure(["hook step returned too few candidates"]);
  const tokens = storyTokens(story);
  const taken = new Set(cleanList(inputs.recentTitles).map((t) => foldedWords(t).join(" ")));
  const rankedHooks = hooks
    .filter((h) => !taken.has(foldedWords(h).join(" ")))
    .map((h, i) => ({ h, score: scoreHook(h, tokens), i }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.h);
  return { pack, card, landing, landingNote, brief, story, rankedHooks };
}

/** Song Builder title ideas: the engine's own hook candidates, best first. */
export async function runTitleIdeas(
  curriculum: CompiledCurriculum,
  inputs: EngineInputs,
  generate: EngineGenerate
): Promise<{ titles: string[]; roomName: string; landingNote: string }> {
  const plan = await planSong(curriculum, { ...inputs, title: undefined }, generate, () => {});
  return { titles: plan.rankedHooks.slice(0, 5), roomName: plan.card.name, landingNote: plan.landingNote };
}

export async function runEngine(
  curriculum: CompiledCurriculum,
  inputs: EngineInputs,
  generate: EngineGenerate,
  stage: EngineStage = () => {}
): Promise<EngineResult> {
  const plan = await planSong(curriculum, inputs, generate, stage);
  const { pack, card, landing, landingNote, brief, story } = plan;
  const userTitle = String(inputs.title || "").trim();
  const hookLocked = userTitle.length > 0;
  const hook = userTitle.slice(0, 80) || plan.rankedHooks[0];

  const traits = roomTraits(pack, card);
  const melody = planMelody({
    seed: String(inputs.seed || `${Date.now()}-${Math.random()}`),
    wordDensity: brief.spec.wordDensity,
    rap: traits.rap,
    mood: `${brief.coreEmotion} ${brief.purpose} ${inputs.theme || ""}`,
    palette: card.builder?.instruments,
    instrumentsLocked: !!inputs.instrumentation,
    recent: cleanList(inputs.recentMelodies),
  });

  stage("Planning the melody and sections...");
  const sections = validateSections(await planJson(generate, sectionsPrompt(brief, hook, card, melody, traits.rap)));

  type Attempt = { draft: string; report: DraftReport; swapped: number };
  const check = (draft: string) =>
    runChecks(draft, {
      story, card, spec: brief.spec, hook,
      centralImage: brief.centralImage,
      bannedPhrases: curriculum.bannedPhrases,
      validTags: curriculum.validTags,
      minAdlibs: card.performance.minAdlibs,
      hookLocked,
      language: inputs.language,
      sacred: traits.sacred,
      expectContrast: !traits.oneTune,
    });
  const failing = (r: DraftReport) => r.checks.filter((c) => !c.ok && c.severity === "fail").map((c) => c.id);
  /** Warnings worth one more write. */
  const soft = (r: DraftReport) => r.checks.filter((c) => !c.ok && c.severity === "warn" && c.retry).length;

  // ONE user input produces ONE song (founder order 2026-07-02). The engine writes the
  // song straight through; the checks GATE it. A failed check earns another write with
  // plain guidance — then fail-loud.
  const writeOne = async (variant: "straight" | "hook-first", guidance?: string): Promise<Attempt | null> => {
    const raw = await generate(
      writerPrompt({ core: curriculum.core, pack, card, brief, hook, sections, story, vocals: inputs.vocals, variant, guidance, bannedPhrases: curriculum.bannedPhrases, hookLocked, instrumentation: inputs.instrumentation, language: inputs.language, melody, rap: traits.rap }),
      "write"
    ).catch(() => "");
    if (!raw || raw.includes("GENERATION_DECLINED")) return null;
    // Auto-hooks: make the Title the song's actual chorus hook before checking.
    const clean = dropWorkingNotes(raw);
    const titled = hookLocked ? clean : adoptChorusHookAsTitle(clean);
    const draft = addMelodyToSound(titled, melody, { rap: traits.rap });
    return { draft, report: check(draft), swapped: 0 };
  };

  // The line editor only sees songs it can save: everything else already passes, or the
  // only failures are generic lines, which are exactly what it replaces.
  const EDITABLE = new Set(["stock-ideas", "banned-phrases"]);
  const edit = async (attempt: Attempt): Promise<Attempt> => {
    if (failing(attempt.report).some((id) => !EDITABLE.has(id))) return attempt;
    stage("Replacing any line that could be about anyone...");
    const { draft, swapped } = await editGenericLines(attempt.draft, {
      story,
      about: `${brief.coreEmotion}. ${brief.purpose}. ${inputs.theme || ""}`,
      language: inputs.language,
      bannedPhrases: curriculum.bannedPhrases,
      sacred: traits.sacred,
      generate: (prompt) => generate(prompt, "edit"),
    });
    if (!swapped.length) return attempt;
    const report = check(draft);
    const better = report.failCount <= attempt.report.failCount && soft(report) <= soft(attempt.report);
    return better ? { draft, report, swapped: swapped.length } : attempt;
  };

  // Up to 3 internal attempts to clear the checks, each with plain guidance from the last
  // failure. A song that passes but could be better (see `soft`) earns ONE more try, and
  // the better of the two ships.
  const variants: Array<"straight" | "hook-first"> = ["straight", "hook-first", "hook-first"];
  const attempted: Attempt[] = [];
  let winner: Attempt | null = null;
  for (let i = 0; i < variants.length; i++) {
    stage(i === 0 ? "Writing your song..." : "Not quite — refining the performance...");
    const guidance = guidanceFor(attempted.map((a) => a.report)) || undefined;
    const written = await writeOne(variants[i], guidance);
    if (written) {
      const attempt = await edit(written);
      attempted.push(attempt);
      if (attempt.report.failCount === 0 && (!winner || soft(attempt.report) < soft(winner.report))) winner = attempt;
    }
    if (winner && (soft(winner.report) === 0 || i >= 1)) break;
  }
  const draftsTried = attempted.length;
  if (!winner) {
    const reasons = [...new Set(attempted.flatMap((a) => failing(a.report)))];
    throw new EngineFailure(reasons.length ? reasons : ["the writer declined the request"]);
  }

  // The hook the listener actually gets is the winning draft's own Title (the writer
  // may have sharpened the suggested hook), so report that.
  const winnerTitle = (winner.draft.match(/^\s*title\s*:\s*(.+)$/im)?.[1] || hook).trim();

  return {
    text: winner.draft.trim(),
    meta: {
      engineVersion: ENGINE_VERSION,
      curriculumHash: curriculum.hash,
      landing,
      landingNote,
      hook: winnerTitle,
      brief,
      draftsTried,
      winnerWarnings: winner.report.warnCount,
      melody: melody.signature,
      linesSwapped: winner.swapped,
    },
  };
}
