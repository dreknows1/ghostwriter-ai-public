// Stock-idea detection — pure code, no AI.
//
// The house-style ban list (BRAIN Layer 3) blocks exact phrases, so "time slips through
// my fingers just like sand" walked straight past it. This file recognises the IDEA
// behind the stock line, in the four languages the app writes in, however it is worded.
//
// One rule keeps it fair: the user's own story always wins. If they really danced in the
// rain, that is their life and not a stock line.

/** Lowercase, straight apostrophes, no accents: "Corazón" → "corazon", "cœur" → "coeur". */
export function fold(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Accent-safe word list; apostrophes collapse ("don't" → "dont"). */
export function foldedWords(text: string): string[] {
  return (fold(text).match(/[a-z']+/g) || []).map((w) => w.replace(/'/g, "")).filter(Boolean);
}

type StockIdea = {
  id: string;
  /** plain name for the editor's notes */
  label: string;
  /** ordinary devotional language in sacred music, so not stock there */
  sacredOk?: boolean;
  /** run against folded text */
  patterns: RegExp[];
};

const STOCK_IDEAS: StockIdea[] = [
  {
    id: "time-slipping",
    label: "time slipping away or standing still",
    patterns: [
      /\btime\b.{0,24}\b(slip(s|ped|ping)?|sand|hourglass|flies|flew|stands? still|stood still|stops?)\b/,
      /\blike sand\b/,
      /\btiempo\b.{0,30}\b(arena|vuela|se detiene|se detuvo|se escapa|dedos)\b/,
      /\btemps\b.{0,30}(\bsable\b|s'envole|s'arrete|\bfile\b|\bdoigts\b)/,
      /\btempo\b.{0,30}\b(areia|voa|parou|para de|escapa|escorre|dedos)\b/,
    ],
  },
  {
    id: "storm-shelter",
    label: "a lighthouse, anchor or shelter in a storm",
    sacredOk: true,
    patterns: [
      /\b(lighthouse|anchor|shelter|harbou?r|beacon|rock)\b.{0,24}\b(storm|sea|dark|night|rain)\b/,
      /\b(storm|sea|dark)\b.{0,24}\b(lighthouse|anchor|beacon|shelter)\b/,
      /\b(weather|calm|through|after|in) (the|this|every|any|my|your) storm\b/,
      /\b(faro|ancla|refugio)\b.{0,30}\b(tormenta|mar|noche|oscuridad)\b/,
      /\b(phare|ancre|abri|refuge)\b.{0,30}\b(tempete|mer|nuit|orage)\b/,
      /\b(farol|ancora|abrigo|porto seguro)\b.{0,30}\b(tempestade|mar|noite|escuridao)\b/,
    ],
  },
  {
    id: "broken-heart",
    label: "a broken, racing or burning heart",
    patterns: [
      /\b(broken|shattered|aching|bleeding|heavy|beating) hearts?\b/,
      /\bhearts? (is |was |are |keeps? |starts? )?(breaking|broken|shattered|torn|racing|pounding|aching|bleeding|on fire|skips?|skipped|in pieces)\b/,
      /\b(broke|break|stole|steal|mend|heal) (my|your|this) heart\b/,
      /\bheart ?strings?\b/,
      /\bcorazon (roto|partido|herido|en llamas|en pedazos)\b/,
      /\b(rompiste|partiste|robaste) (mi|el) corazon\b/,
      /\bcoeur (brise|en miettes|en mille|en morceaux|lourd|battant)\b/,
      /\bcoracao (partido|quebrado|ferido|em pedacos|em chamas)\b/,
    ],
  },
  {
    id: "tears-weather",
    label: "tears falling like rain or a river",
    patterns: [
      /\b(tears?|teardrops?)\b.{0,20}\b(rain|river|ocean|sea|fall|falls|falling|fell|roll|rolling|flow|flowing)\b/,
      /\b(cried|cry|crying) (me )?(a|an|you a) (river|ocean)\b/,
      /\blagrimas?\b.{0,24}\b(lluvia|mar|rio|caen|cayendo|caer|chuva|caem|caindo)\b/,
      /\blarmes?\b.{0,24}\b(pluie|riviere|ocean|coulent|tombent)\b/,
    ],
  },
  {
    id: "angel-above",
    label: "an angel, or someone watching from above",
    sacredOk: true,
    patterns: [
      /\bangels?\b.{0,28}\b(watch\w*|sky|above|heaven|wings|guard\w*)\b/,
      /\b(guardian angel|heaven sent|angel in disguise)\b/,
      /\b(watching|looking|smiling) (down|over) (on |at |from )?(me|us|you|above|heaven)\b/,
      /\bwatching (me |us )?from (above|heaven|the sky)\b/,
      /\bangel\b.{0,28}\b(cielo|guarda|alas)\b/,
      /\b(me|nos) (miras?|cuidas?|ves) desde el cielo\b/,
      /\banges?\b.{0,28}\b(ciel|gardien|ailes)\b/,
      /\banjos?\b.{0,28}\b(ceu|guarda|asas)\b/,
    ],
  },
  {
    id: "learning-to-fly",
    label: "learning to fly or spreading wings",
    patterns: [
      /\blearn(s|ed|ing|t)?( how)? to fly\b/,
      /\b(spread|spreading|gave me|give me|found my|broken) (my |your |our |their )?wings\b/,
      /\bwings to fly\b/,
      /\b(aprend\w+ a volar|abrir (mis|las) alas|abrir as asas|aprend\w+ a voar)\b/,
      /\b(appris a voler|apprendre a voler|deployer mes ailes)\b/,
    ],
  },
  {
    id: "guiding-light",
    label: "a guiding light or shining star",
    sacredOk: true,
    patterns: [
      /\b(guiding|shining) (light|star)s?\b/,
      /\b(north|brightest) star\b/,
      /\blight (in|of|through) (the|my|your) (dark\w*|life|night|tunnel)\b/,
      /\blight at the end\b/,
      /\b(guid|lead|light)(e|es|ed|ing|s)? (me|us|you|my way) (back )?home\b/,
      /\bluz (en|de) (la|mi) (oscuridad|vida|noche)\b/,
      /\bluz (na|da|em) (minha )?(escuridao|vida|noite)\b/,
      /\blumiere (dans|de) (la|ma|le) (nuit|vie|noir)\b/,
      /\b(estrella que me guia|estrela que me guia|etoile qui me guide)\b/,
    ],
  },
  {
    id: "darkest-night",
    label: "the darkest night",
    sacredOk: true,
    patterns: [
      /\b(darkest|longest|coldest) (nights?|hours?|days?)\b/,
      /\b(noche mas oscura|noite mais escura|nuit la plus (noire|sombre))\b/,
    ],
  },
  {
    id: "undying-memory",
    label: "memories that never fade",
    patterns: [
      /\bmemor(y|ies)\b.{0,24}\b(fade|fades|last|lasts|linger|lingers|remain|alive|we made)\b/,
      /\b(never|wont|won't) fade( away)?\b/,
      /\brecuerdos?\b.{0,24}\b(no se borran|nunca mueren|viven)\b/,
      /\bsouvenirs?\b.{0,24}\b(ne s'effacent|jamais|restent)\b/,
      /\bmemorias?\b.{0,24}\b(nao se apagam|nunca morrem|ficam)\b/,
    ],
  },
  {
    id: "hold-me",
    label: "hold me close / never let go",
    patterns: [
      /\bhold(ing)? (me|you) (close|closer|tight|tighter|near)\b/,
      /\bnever (let|letting) (you |me |it |us |this )?go\b/,
      /\b(abrazame fuerte|no me sueltes|me abraca forte|serre-moi fort)\b/,
    ],
  },
  {
    id: "side-by-side",
    label: "by your side / hand in hand",
    sacredOk: true,
    patterns: [
      /\b(hand in hand|side by side|through thick and thin|every step of the way)\b/,
      /\b(always|forever|stay|be|stand|standing|right|here) (here |right |there )?by (my|your) side\b/,
    ],
  },
  {
    id: "never-alone",
    label: "you'll never be alone",
    sacredOk: true,
    patterns: [
      /\bnever (be |walk |feel |stand )?alone\b/,
      /\bnunca (estaras|estare) sol[oa]\b/,
      /\bjamais seule?\b/,
    ],
  },
  {
    id: "whispering-wind",
    label: "whispers in the wind, echoes in the hall",
    patterns: [
      /\bwhispers?\b.{0,18}\b(wind|night|breeze|dark|walls?|trees)\b/,
      /\b(wind|breeze|night) whispers?\b/,
      /\becho(es|ed|ing)?\b.{0,22}\b(halls?|rooms?|night|empty|mind|heart|walls?)\b/,
      /\b(laughter|voice)\b.{0,16}\b(halls?|in the wind)\b/,
      /\b(susurr\w+ (del|al|en el) viento|sussurr\w+ (do|ao|no) vento|murmures? du vent)\b/,
    ],
  },
  {
    id: "dancing-weather",
    label: "dancing in the rain or under the stars",
    patterns: [
      /\bdanc(e|es|ed|ing|in') (in|under|through|beneath) (the )?(rain|moonlight|moon|stars|sunshine|starlight|dark)\b/,
      /\b(under|beneath) (the|a) (stars|moon|moonlight|starry|starlit)\b/,
      /\b(bajo|a la luz de) (la|las) (luna|estrellas)\b/,
      /\bbailando (en|bajo) la lluvia\b/,
      /\b(sous les etoiles|sous la lune|clair de lune|danser sous la pluie)\b/,
      /\b(sob as estrelas|a luz do luar|dancando na chuva)\b/,
    ],
  },
  {
    id: "ashes",
    label: "rising from the ashes",
    patterns: [/\b(rise|rises|rising|rose) (up )?(from|above|out of) (the |these )?(ashes|flames)\b/, /\bphoenix\b/, /\b(renacer|resurgir) de las cenizas\b/],
  },
  {
    id: "forever-vow",
    label: "forever and always vows",
    patterns: [
      /\bforever (and|be|in my|mine|yours|young|true)\b/,
      /\b(always|forever) (be )?(there|here|mine|yours) (for|with)\b/,
      /\b(always|forever) in my heart\b/,
      /\buntil the end of time\b/,
      /\b(por|para) siempre (en mi|juntos|tuy[oa]|mi[oa])\b/,
      /\bamor eterno\b/,
      /\bpour toujours (dans|a toi|ensemble)\b/,
      /\bpara sempre (no meu|juntos|teu|seu|minh)\w*/,
    ],
  },
  {
    id: "my-everything",
    label: "you're my everything / nothing without you",
    patterns: [
      /\b(you're|youre|you are|you were) my (everything|world|whole world|reason|one and only)\b/,
      /\b(nothing|lost|incomplete|empty) without you\b/,
      /\bcant (live|breathe) without you\b|\bcan't (live|breathe) without you\b/,
      /\beres mi (todo|vida entera|razon)\b/,
      /\bsin ti (no puedo|me muero|no soy nada)\b/,
      /\bsans toi je (ne|n'|suis (rien|perdu))/,
      /\bsem voce (eu )?nao (vivo|sou)\b/,
    ],
  },
  {
    id: "soul-deep",
    label: "deep in my soul",
    sacredOk: true,
    patterns: [
      /\b(deep|down|touch\w*|written|burn\w*) (in|into|inside )?(my|your) soul\b/,
      /\b(soulmates?|two souls|kindred souls)\b/,
      /\b(dos almas|alma gemela|deux ames|ames soeurs?|duas almas)\b/,
    ],
  },
  {
    id: "ease-the-pain",
    label: "easing the pain, healing the scars",
    patterns: [
      /\b(eas(e|es|ing)|tak(e|es|ing)|wash(es|ing)?|heal(s|ed|ing)?|numb(s|ing)?) (away )?(all )?(the|my|this|your) (pain|scars?|wounds?|hurt)\b/,
      /\bsana\w* (mis|las) heridas\b/,
    ],
  },
  {
    id: "chasing-dreams",
    label: "chasing dreams, reaching for the stars",
    patterns: [
      /\b(chas(e|es|ed|ing)|follow(ing)?) (my |our |the |your |those |these )?(dreams?|stars?|sun|horizon)\b/,
      /\breach(es|ed|ing)? for the (stars|sky)\b/,
      /\bdreams? (come|came|coming) true\b/,
      /\b(persigu\w+|alcanzar) (mis|los|las) (suenos|estrellas)\b/,
    ],
  },
  {
    id: "world-stops",
    label: "the world stops or fades away",
    patterns: [
      /\bworld (stops?|stopped|fades?( away)?|disappears?|melts? away|stands still|slips away)\b/,
      /\b(el mundo se detiene|le monde s'arrete|o mundo para)\b/,
    ],
  },
  {
    id: "fire-inside",
    label: "a fire burning inside",
    patterns: [
      /\bfire (inside|within|in (my|your|her|his) (heart|soul|eyes|bones))\b/,
      /\b(flame|fire)s? (still |keeps? )?burn(s|ing)?\b/,
      /\bburning (desire|inside|up inside)\b/,
    ],
  },
  {
    id: "lost-in-eyes",
    label: "lost in your eyes",
    patterns: [
      /\b(drown|lost|swim|fall)(s|ed|ing|ning|ming)? (deep )?(in|into) (your|those|her|his) eyes\b/,
      /\b(perdid[oa]|perderme|me pierdo) en tus ojos\b/,
      /\bperdue? dans tes yeux\b/,
    ],
  },
  {
    id: "brighter-days",
    label: "the sun will rise, brighter days ahead",
    sacredOk: true,
    patterns: [
      /\bsun (will|always|gonna|is gonna|'ll) (rise|shine|come)\b/,
      /\b(brighter|better) (days?|tomorrow)\b/,
      /\b(silver lining|brand new dawn|new dawn)\b/,
    ],
  },
  {
    id: "distance-vow",
    label: "no matter how far, across the miles",
    patterns: [/\bno matter (how far|where (you|i) go|the distance|what (comes|they say))\b/, /\bmiles apart\b/],
  },
];

export type StockHit = {
  /** the lyric line exactly as written */
  line: string;
  id: string;
  label: string;
};

/** True when the words that made the match are the user's own. */
function storyOwns(match: string, pattern: RegExp, foldedStory: string, storyStems: Set<string>): boolean {
  if (!foldedStory) return false;
  if (pattern.test(foldedStory)) return true;
  const content = (match.match(/[a-z]+/g) || []).filter((w) => w.length > 3);
  return content.length > 0 && content.every((w) => storyStems.has(w.slice(0, 5)));
}

/** The stock ideas in one line that the user's own story does not account for. */
export function stockIdeasIn(line: string, story = "", opts: { sacred?: boolean } = {}): StockHit[] {
  const text = fold(line);
  const foldedStory = fold(story);
  const storyStems = new Set((foldedStory.match(/[a-z]+/g) || []).map((w) => w.slice(0, 5)));
  const hits: StockHit[] = [];
  for (const idea of STOCK_IDEAS) {
    if (opts.sacred && idea.sacredOk) continue;
    for (const pattern of idea.patterns) {
      const m = text.match(pattern);
      if (!m) continue;
      if (storyOwns(m[0], pattern, foldedStory, storyStems)) continue;
      hits.push({ line: line.trim(), id: idea.id, label: idea.label });
      break;
    }
  }
  return hits;
}

/** Every stock hit across a set of lyric lines. */
export function findStockLines(lines: string[], story = "", opts: { sacred?: boolean } = {}): StockHit[] {
  return lines.flatMap((line) => stockIdeasIn(line, story, opts));
}

export function distinctIdeas(hits: StockHit[]): string[] {
  return [...new Set(hits.map((h) => h.id))];
}

// ---------------------------------------------------------------------------
// House ban list, matched fairly
// ---------------------------------------------------------------------------

/** Everyday uses of a banned phrase that are not the stock line. */
const ORDINARY_USES: Record<string, RegExp> = {
  "my best": /^ (friend|friends|man|mate|shirt|dress|suit|shoes|jacket|coat)\b/,
};

/** Banned phrases in the text, on word boundaries, unless the user's story said it first. */
export function bannedPhrasesIn(text: string, bannedPhrases: string[], story = ""): string[] {
  const body = fold(text);
  const own = fold(story);
  return bannedPhrases.filter((phrase) => {
    const needle = fold(phrase).trim();
    if (!needle || own.includes(needle)) return false;
    const re = new RegExp(`(^|[^a-z])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(body))) {
      const after = body.slice(m.index + m[0].length);
      if (!ORDINARY_USES[needle]?.test(after)) return true;
    }
    return false;
  });
}

// ---------------------------------------------------------------------------
// Stock images and generic words (central image + hook scoring)
// ---------------------------------------------------------------------------

/** Things you could photograph in theory, but that every generated song reaches for. */
const STOCK_IMAGE_WORDS = new Set(
  ("lighthouse beacon anchor compass angel angels wing wings feather feathers heartstrings strings hearts souls " +
    "ember embers ashes phoenix breeze wind winds whispers whispered whispering promise promises promised shooting guiding " +
    "tear tears teardrop teardrops smile smiles eyes kiss kisses embrace arms touch summer winter autumn spring " +
    "sunset sunrise moonlight starlight daylight rainbow rainbows rose roses petals butterfly butterflies " +
    "paradise heaven storms raindrops river mountain mountains fingertips laughter tomorrow yesterday night nights").split(" ")
);

export function isStockImageWord(word: string): boolean {
  return STOCK_IMAGE_WORDS.has(fold(word));
}

/** Words that make a hook sound like any song ever written. */
export const GENERIC_HOOK_WORDS = new Set(
  ("love heart hearts forever always dream dreams dreaming soul souls baby tonight night eyes fire light shine shining " +
    "stars star sky angel heaven memories memory feeling feelings magic world amor corazon siempre alma noche vida sueno suenos " +
    "coeur toujours amour nuit coracao sempre noite sonho").split(" ")
);

// ---------------------------------------------------------------------------
// What language is the story in? (so English facts are never demanded of a Spanish lyric)
// ---------------------------------------------------------------------------

const MARKERS: Record<string, Set<string>> = {
  english: new Set("the and was with my her his she they that when we were our from have had this for you".split(" ")),
  spanish: new Set("el los las una con mi su que cuando era fue nos para por ella pero como muy del en".split(" ")),
  french: new Set("le les des une avec mon ma sa son que quand etait nous pour elle mais dans je tu est et du".split(" ")),
  portuguese: new Set("o os as uma com meu minha seu sua que quando era foi nos para ela mas como do da em nao".split(" ")),
};

export function guessLanguage(text: string): string | null {
  const words = foldedWords(text);
  if (words.length < 4) return null;
  let best: string | null = null;
  let bestScore = 0;
  let second = 0;
  for (const [lang, set] of Object.entries(MARKERS)) {
    const score = words.filter((w) => set.has(w)).length;
    if (score > bestScore) {
      second = bestScore;
      bestScore = score;
      best = lang;
    } else if (score > second) second = score;
  }
  return bestScore >= 2 && bestScore > second ? best : null;
}

/** True unless we are fairly sure the story and the lyrics are in different languages. */
export function storyMatchesLyricLanguage(story: string, language?: string): boolean {
  const target = fold(String(language || "English")).trim();
  if (!(target in MARKERS)) return false; // a language we cannot compare word for word
  const from = guessLanguage(story);
  return from === null || from === target;
}

// ---------------------------------------------------------------------------
// Names and places the user gave us
// ---------------------------------------------------------------------------

const NOT_NAMES = new Set(
  ("i im ive id ill my our we he she they it the a an and but so when then this that these those there here his her their you your " +
    "monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october " +
    "november december every last one after before because now today god lord mom dad mama papa names place moment what where who").split(" ")
);

/** Proper names in the story: "Rosa", "Tucson", "Fulton". Sentence openers count only when repeated mid-sentence. */
export function storyNames(story: string): string[] {
  const names = new Map<string, string>();
  const re = /(^|[.!?:"“”\n]\s*|\s|[-–—(,'"“])(\p{Lu}[\p{L}\p{M}]+)/gu;
  let m: RegExpExecArray | null;
  const text = String(story || "");
  while ((m = re.exec(text))) {
    re.lastIndex = m.index + m[0].length;
    const opener = m.index === 0 || /[.!?:\n]\s*$/.test(text.slice(0, m.index + m[1].length));
    if (opener) continue;
    const key = fold(m[2]);
    if (key.length < 3 || NOT_NAMES.has(key)) continue;
    names.set(key, m[2]);
  }
  return [...names.values()];
}
