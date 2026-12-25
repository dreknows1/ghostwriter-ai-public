// Per-song melody plan — pure code, no AI.
//
// Every song in a room used to get the same sound sentence and no melodic direction at
// all, so the renderer fell back to its own default tune. This gives each song its own
// shape: how the verse moves, how the chorus moves differently, the hook's rhythm, the
// rhyme pattern, the chord colour, how it opens and how the arrangement grows.
//
// Same seed → same plan (testable). A new seed, or the list of plans a writer already
// had, moves it somewhere else. The room's own writing rules always win over the plan.

import { fold } from "./cliche";

type Option = {
  id: string;
  /** for the lyric writer */
  write: string;
  /** a few plain music words for the sound prompt */
  sound: string;
};

const VERSE_SHAPES: Option[] = [
  { id: "talk", write: "verses sit low and move by small steps, close to speech", sound: "low, speech-like verse melody" },
  { id: "fall", write: "each verse line starts high and falls, so the weight lands on the last word", sound: "falling verse phrases" },
  { id: "climb", write: "verse lines climb a little higher each time, then drop back on the fourth", sound: "verse melody that climbs line by line" },
  { id: "answer", write: "verse lines come in pairs: a question left hanging, then a shorter answer", sound: "question-and-answer verse phrasing" },
  { id: "drone", write: "verses stay on one or two notes so the rhythm carries them", sound: "near one-note rhythmic verse" },
  { id: "arch", write: "each verse line rises to one stressed word in the middle and comes back down", sound: "arching verse phrases" },
];

type ChorusShape = Option & { density: "short" | "long" };

const CHORUS_SHAPES: ChorusShape[] = [
  { id: "leap", density: "short", write: "the chorus jumps up on the hook's key word and holds it; few words, long notes", sound: "chorus leaps up onto long held notes" },
  { id: "stairs", density: "short", write: "the chorus steps downward from its highest note, one short phrase at a time", sound: "descending stepwise chorus from a high first note" },
  { id: "tumble", density: "long", write: "the chorus tumbles out in quick syllables and lands hard on the hook", sound: "fast tumbling chorus phrases landing on the hook" },
  { id: "chant", density: "short", write: "the chorus is a short rhythmic chant a room could shout back", sound: "short chanted chorus with group response" },
  { id: "wave", density: "long", write: "the chorus rolls up and down in long connected lines with no gaps", sound: "long rolling legato chorus lines" },
  { id: "drop", density: "short", write: "the chorus goes lower and closer than the verse, so it draws people in", sound: "chorus drops lower and closer than the verse" },
];

const LIFTS: Option[] = [
  { id: "fifth", write: "sits about a fifth above the verse", sound: "about a fifth above the verse" },
  { id: "third", write: "sits about a third above the verse, a small lift that feels natural", sound: "a gentle third above the verse" },
  { id: "octave", write: "reaches an octave above the verse at its peak", sound: "peaking an octave above the verse" },
  { id: "late", write: "stays near the verse at first and only opens to its top note in the last chorus", sound: "saving the top note for the final chorus" },
];

const HOOK_RHYTHMS: Option[] = [
  { id: "pickup", write: "the hook starts before the beat, on a pickup", sound: "hook starts on a pickup before the beat" },
  { id: "offbeat", write: "the hook's stresses land between the beats", sound: "syncopated off-beat hook" },
  { id: "downbeat", write: "the hook lands squarely on beat one", sound: "hook lands on beat one" },
  { id: "gap", write: "the hook is split by a rest, so the silence is part of it", sound: "hook split by a sudden rest" },
  { id: "triplet", write: "the hook rolls in groups of three across the beat", sound: "rolling triplet hook" },
  { id: "stretch", write: "one word of the hook is stretched over several notes", sound: "one hook word stretched across several notes" },
];

const VERSE_RHYMES: Option[] = [
  { id: "abcb", write: "verses rhyme only lines two and four", sound: "" },
  { id: "abab", write: "verses rhyme every other line", sound: "" },
  { id: "aaba", write: "verses rhyme three lines and leave the third one open", sound: "" },
  { id: "inner", write: "verses rhyme lines two and four, with one more rhyme tucked inside a line", sound: "" },
  { id: "slant", write: "verses rhyme in pairs, using near-rhymes a listener still hears as rhymes", sound: "" },
];

type Harmony = Option & { mood: "any" | "bright" | "heavy" };

const HARMONIES: Harmony[] = [
  { id: "open", mood: "any", write: "", sound: "minor verse opening to major in the chorus" },
  { id: "borrow", mood: "bright", write: "", sound: "major key with one borrowed minor chord at the turn" },
  { id: "loop", mood: "any", write: "", sound: "two-chord loop with the bass line changing under the chorus" },
  { id: "unresolved", mood: "heavy", write: "", sound: "minor key that never fully resolves" },
  { id: "rising", mood: "any", write: "", sound: "bass line climbing step by step into the chorus" },
  { id: "pedal", mood: "any", write: "", sound: "chords shifting over one held bass note" },
  { id: "lifted", mood: "bright", write: "", sound: "bright major chords with a late key lift" },
];

const OPENINGS: Option[] = [
  { id: "cold-hook", write: "start cold on the chorus or hook, with no intro", sound: "opens cold on the hook" },
  { id: "riff", write: "open on a short instrumental riff that comes back later in the song", sound: "opens on a signature riff" },
  { id: "straight-in", write: "the voice and the full groove start together on the first word of verse one", sound: "voice and full groove from bar one" },
  { id: "spoken", write: "open with one spoken line, as if the tape caught the singer mid-sentence", sound: "opens on one spoken line" },
  { id: "bare-voice", write: "open with one line sung with no instruments, then the band enters", sound: "opens a cappella, then the band enters" },
  { id: "call", write: "open on an ad-lib or a call that the backing voices answer", sound: "opens on a vocal call and answer" },
  { id: "rhythm", write: "open on drums or a hand rhythm alone, then the voice", sound: "opens on rhythm alone" },
  { id: "close", write: "open quietly on verse one with a single instrument", sound: "opens on one voice and one instrument" },
];

const ARRANGEMENTS: Option[] = [
  { id: "layers", write: "add one layer every section", sound: "one new layer each section" },
  { id: "cutout", write: "stay full, then cut almost everything out just before the last chorus", sound: "full band that cuts out before the last chorus" },
  { id: "halves", write: "verses on one instrument, choruses with everyone", sound: "bare verses against full choruses" },
  { id: "half-time", write: "drop to half-time in the bridge", sound: "half-time bridge" },
  { id: "cold-end", write: "end suddenly on the last sung word", sound: "ends cold on the last word" },
  { id: "long-ride", write: "ride one groove and let the voices build on top", sound: "steady groove while voices stack up" },
];

export type MelodyPlan = {
  /** ids joined in a fixed order; the app remembers these so the next song differs */
  signature: string;
  verse: Option;
  chorus: ChorusShape;
  lift: Option;
  hookRhythm: Option;
  rhyme: Option;
  harmony: Harmony;
  opening: Option;
  arrangement: Option;
  /** room instruments pushed forward in this song */
  feature: string[];
  verseSyllables: [number, number];
  chorusSyllables: [number, number];
};

export type MelodyInputs = {
  seed: string;
  /** low / moderate / high — how densely words sit on this tempo */
  wordDensity?: string;
  /** rap verses keep their own flow rules; only the hook and the arrangement are steered */
  rap?: boolean;
  /** core emotion, theme and purpose, used only to rule out the wrong chord colour */
  mood?: string;
  /** the room's instrument palette */
  palette?: string[];
  /** the user picked instruments, so the plan does not push others */
  instrumentsLocked?: boolean;
  /** signatures of this writer's recent songs */
  recent?: string[];
};

/** Small seeded generator (xmur3 + mulberry32). */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SLOTS = ["verse", "chorus", "lift", "hook", "rhyme", "harmony", "opening", "arrangement"] as const;

/** ids used per slot in recent songs, newest first. */
function recentBySlot(recent: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const signature of recent) {
    const ids = String(signature).split(".");
    if (ids.length !== SLOTS.length) continue;
    SLOTS.forEach((slot, i) => (out[slot] ||= []).push(ids[i]));
  }
  return out;
}

/** Pick one option, leaving out what the last few songs used while enough choices remain. */
function pick<T extends Option>(options: T[], used: string[] = [], random: () => number): T {
  let pool = options;
  for (const id of used) {
    const next = pool.filter((o) => o.id !== id);
    if (next.length < 2) break;
    pool = next;
  }
  return pool[Math.floor(random() * pool.length)];
}

const HEAVY = /\b(grief|griev\w*|loss|lost|ache|aching|heartbreak|break-?up|miss\w*|mourn\w*|lonel\w*|regret\w*|goodbye|letting go|remember\w*|anger|betray\w*|duelo|tristeza|despecho|extran\w*|deuil|saudade)\b/;
const BRIGHT = /\b(celebrat\w*|party|joy\w*|gratitude|thank\w*|proud|pride|new love|dance|flirt\w*|wedding|birthday|fiesta|celebr\w*|festa|fete)\b/;

export function planMelody(inputs: MelodyInputs): MelodyPlan {
  const random = seededRandom(inputs.seed);
  const used = recentBySlot(inputs.recent || []);
  const mood = fold(inputs.mood || "");
  const heavy = HEAVY.test(mood);
  const bright = !heavy && BRIGHT.test(mood);

  const verse = pick(VERSE_SHAPES, used.verse, random);
  // Rap hooks are short by nature; a tumbling chorus would just be another verse.
  const chorus = pick(inputs.rap ? CHORUS_SHAPES.filter((c) => c.density === "short") : CHORUS_SHAPES, used.chorus, random);
  const lift = chorus.id === "drop"
    ? { id: "under", write: "stays below the verse until the last chorus", sound: "opening up only in the last chorus" }
    : pick(LIFTS, used.lift, random);
  const hookRhythm = pick(HOOK_RHYTHMS, used.hook, random);
  const rhyme = pick(VERSE_RHYMES, used.rhyme, random);
  const harmony = pick(
    HARMONIES.filter((h) => h.mood === "any" || (h.mood === "bright" && !heavy) || (h.mood === "heavy" && !bright)),
    used.harmony,
    random
  );
  const opening = pick(OPENINGS, used.opening, random);
  const arrangement = pick(ARRANGEMENTS, used.arrangement, random);

  const density = fold(inputs.wordDensity || "");
  const verseSyllables: [number, number] = /high|dense/.test(density) ? [10, 14] : /low/.test(density) ? [6, 8] : [8, 11];
  const shift = chorus.density === "short" ? -4 : 4;
  const chorusSyllables: [number, number] = [Math.max(3, verseSyllables[0] + shift), Math.max(5, verseSyllables[1] + shift)];

  const feature: string[] = [];
  if (!inputs.instrumentsLocked) {
    const palette = [...(inputs.palette || [])].filter(Boolean);
    while (palette.length && feature.length < 2) feature.push(palette.splice(Math.floor(random() * palette.length), 1)[0]);
  }

  return {
    signature: [verse, chorus, lift, hookRhythm, rhyme, harmony, opening, arrangement].map((o) => o.id).join("."),
    verse, chorus, lift, hookRhythm, rhyme, harmony, opening, arrangement, feature, verseSyllables, chorusSyllables,
  };
}

/** Spelled out because the 24 Dec 2026 blind test showed the writer telling a story in plain
 * sentences and calling it rap: facts recounted, few inside rhymes, words rhymed with themselves. */
const RAP_VERSES = `- Verses: rap them, in this style's own flow; never explain them.
  - Put us inside one moment, then the next: what is in the hand, on the wall, being said out loud. Say each fact once and move on. Never add up, recap or explain the story.
  - Each bar is one breath with four strong beats, usually 9-14 syllables. Break the flow at least once a verse: a run of short bars, a pause, a bar that spills into the next.
  - Rhyme on the last stressed sounds, two or more syllables when you can, near rhymes welcome. Carry one sound through several bars and drop extra rhymes inside the bars. Never rhyme a word with itself.
  - Get the wit from the story's own objects: a double meaning, a comparison, a punchline that closes a run of bars.
  - Plain things that would be in that place anyway may appear. New people, names, brands, dates and events may not.`;

/** The plan as the lyric writer reads it. */
export function melodyForWriter(plan: MelodyPlan, opts: { rap?: boolean } = {}): string {
  const lines = opts.rap
    ? [
        RAP_VERSES,
        `- Hook: ${plan.chorus.write}. ${sentence(plan.hookRhythm.write)}. ${lineLength(plan.chorusSyllables)}, clearly shorter than the bars.`,
      ]
    : [
        `- Verses: ${plan.verse.write.replace(/^verses /, "")}. ${lineLength(plan.verseSyllables)}; ${plan.rhyme.write.replace(/^verses /, "")}.`,
        `- Chorus: ${plan.chorus.write}. It ${plan.lift.write}. ${sentence(plan.hookRhythm.write)}. ${lineLength(plan.chorusSyllables)}, so it can never sound like the verse sung louder.`,
      ];
  lines.push(`- Opening: ${plan.opening.write}.`, `- Arrangement: ${plan.arrangement.write}.`);
  return lines.join("\n");
}

/** Writers count words far better than syllables, so the plan gives both. */
const lineLength = ([lo, hi]: [number, number]) =>
  `Every line is ${lo}-${hi} syllables (about ${Math.max(2, Math.round(lo * 0.75))}-${Math.round(hi * 0.8)} words)`;
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The plan as the music generator reads it: plain sound words, no instructions. */
export function melodyForSound(plan: MelodyPlan, opts: { rap?: boolean } = {}): string {
  const parts = [
    opts.rap ? "" : plan.verse.sound,
    `${plan.chorus.sound}, ${plan.lift.sound}`,
    plan.hookRhythm.sound,
    plan.harmony.sound,
    plan.opening.sound,
    plan.arrangement.sound,
  ].filter(Boolean);
  const feature = plan.feature.length ? ` ${sentence(plan.feature.join(" and "))} up front.` : "";
  return `Melody: ${parts.join("; ")}.${feature}`;
}

const SOUND_SECTION = /(^###\s*suno\s+prompt\s*$\r?\n)([\s\S]*?)(?=^###\s)/im;
const MAX_SOUND_WORDS = 118;

/** Guarantee the melody direction reaches the sound prompt, whatever the writer left out. */
export function addMelodyToSound(draft: string, plan: MelodyPlan, opts: { rap?: boolean } = {}): string {
  return draft.replace(SOUND_SECTION, (_all, head: string, body: string) => {
    const own = body.replace(/\s*Melody:[\s\S]*$/i, "").trim();
    if (!own) return _all; // an empty prompt is a broken draft; let the format check say so
    const melody = melodyForSound(plan, opts);
    const room = MAX_SOUND_WORDS - melody.split(/\s+/).length;
    const words = own.split(/\s+/);
    const kept = words.length <= room ? own : `${words.slice(0, room).join(" ").replace(/[,;:\s]+$/, "")}.`;
    return `${head}${kept}${/[.!?]$/.test(kept) ? "" : "."} ${melody}\n\n`;
  });
}
