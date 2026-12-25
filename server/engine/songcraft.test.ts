import { describe, expect, it } from "vitest";
import { runChecks, parseDraft } from "./checks";
import { bannedPhrasesIn, findStockLines, distinctIdeas, guessLanguage, stockIdeasIn, storyMatchesLyricLanguage, storyNames } from "./cliche";
import { dropWorkingNotes, editGenericLines, polishSong } from "./editor";
import { addMelodyToSound, melodyForSound, planMelody } from "./melody";
import { imageIsFromStory, isConcreteImage, roomTraits, runEngine, scoreHook, storyTokens, type EngineGenerate } from "./pipeline";
import { CURRICULUM } from "./curriculum.generated";

const ROSA =
  "My grandma Rosa taught me to make tortillas every Sunday in her kitchen in Tucson. She never measured the flour. She used to say use your hands, not the spoon. I bought her a wooden stool when her knees got bad.";

const SOUND =
  "Warm acoustic ballad with soft piano, gentle strings, brushed drums and an intimate female lead vocal, building to stacked harmonies in the final chorus, timeless and tender throughout the song.";

// The song that passed every check before this change.
const CLICHE_SONG = `Title: Porch Light
### SUNO Prompt
${SOUND}
### Lyrics
[Verse 1 - soft, intimate]
You kept the porch light on for me each night
Holding me close and making it alright
Grandma, your love's a lighthouse in the storm
In your kitchen every Sunday I was warm
I still can hear your laughter in the hall
Your photographs like whispers on the wall
[Chorus - full harmonies]
Porch light, guiding me home (guiding me home)
Porch light, I'm never alone (never alone)
Through the darkest night you're my shining star
Porch light, no matter how far
[Verse 2 - building]
Now time slips through my fingers just like sand
I'm reaching through the years to hold your hand
The memories we made will never fade
You're dancing in the sunshine and the shade
My broken heart is learning how to fly
There's an angel watching from the sky
[Chorus - full harmonies]
Porch light, guiding me home (guiding me home)
Porch light, I'm never alone (never alone)
Through the darkest night you're my shining star
Porch light, no matter how far
[Bridge - whisper]
When the tears fall down like rain (oh)
Your love will ease the pain (mmm)`;

// A plain, true song about the same story.
const TRUE_SONG = `Title: Use Your Hands
### SUNO Prompt
${SOUND}
### Lyrics
[Verse 1 - close, one guitar]
Rosa never measured, she just knew by the feel
Flour up to her elbows and the radio low
I was nine in Tucson with a chair for a heel
Asking her how much, and she would say you'll know
Seven o'clock Sunday, the comal already hot
She'd slap out twenty before I'd finished one
Mine came out like Texas and she ate the lot
Told the whole table it was the best one done
[Chorus - whole family answers]
Use your hands (use your hands)
Not the spoon (not the spoon)
Use your hands (mija)
You'll know soon
[Verse 2 - bass walks in]
I bought a wooden stool the year her knees got bad
She called it a throne and she would not sit down
Said the dough can tell when somebody's sad
So we sang until it came around
[Chorus - whole family answers]
Use your hands (use your hands)
Not the spoon (not the spoon)
Use your hands (mija)
You'll know soon`;

const pop = CURRICULUM.genres.pop;
const card = pop.rooms.find((r) => r.id === pop.defaultRoomId)!;
const grade = (draft: string, hook: string, extra: object = {}) =>
  runChecks(draft, {
    story: ROSA, card, spec: { tempo: "70", groove: "straight", wordDensity: "moderate" }, hook,
    bannedPhrases: CURRICULUM.bannedPhrases, validTags: CURRICULUM.validTags,
    minAdlibs: 4, hookLocked: false, expectContrast: true, ...extra,
  });
const checkOf = (r: ReturnType<typeof grade>, id: string) => r.checks.find((c) => c.id === id)!;

describe("cliché ideas", () => {
  it("blocks the song that used to pass every check", () => {
    const report = grade(CLICHE_SONG, "Porch Light");
    expect(checkOf(report, "stock-ideas")).toMatchObject({ ok: false, severity: "fail" });
    expect(report.failCount).toBeGreaterThan(0);
  });

  it("leaves a plain true song alone", () => {
    const report = grade(TRUE_SONG, "Use Your Hands");
    expect(checkOf(report, "stock-ideas").ok).toBe(true);
    expect(report.failCount).toBe(0);
  });

  it("knows the same ideas in Spanish, French and Portuguese", () => {
    for (const line of [
      "Mi corazón roto no sabe olvidar", "El tiempo se escapa entre mis dedos", "Mis lágrimas caen como la lluvia",
      "Mon cœur brisé t'attend encore", "Danser sous la pluie avec toi", "Meu coração partido chora", "Um anjo do céu me guarda",
    ]) expect(stockIdeasIn(line), line).not.toHaveLength(0);
  });

  it("lets the user keep their own life, even when it sounds like a cliché", () => {
    const line = "We were dancing in the rain on Third Street";
    expect(stockIdeasIn(line)).toHaveLength(1);
    expect(stockIdeasIn(line, "We met dancing in the rain outside the Third Street bar.")).toHaveLength(0);
  });

  it("does not flag ordinary lines that share a word", () => {
    const lines = [
      "Dad ran the light on Fulton and blamed the rain", "She waited an hour at the bus stop in the cold",
      "The storm door never shut right", "You sold your ring to fix the van", "He burned the rice and laughed about it",
      "I still have your number under Work", "Time and a half on Sundays", "The angel on the tree lost a wing in the move",
    ];
    expect(findStockLines(lines)).toEqual([]);
  });

  it("gospel keeps its own language", () => {
    const line = "He's a shelter in the storm and I am never alone";
    expect(distinctIdeas(findStockLines([line]))).toHaveLength(2);
    expect(findStockLines([line], "", { sacred: true })).toHaveLength(0);
  });

  it("ban list: whole phrases, not the user's facts or 'my best friend'", () => {
    const ban = CURRICULUM.bannedPhrases;
    expect(bannedPhrasesIn("You were my best friend since the third grade", ban)).toEqual([]);
    expect(bannedPhrasesIn("Living my best life", ban)).toEqual(["my best"]);
    expect(bannedPhrasesIn("The neon says open", ban)).toEqual(["neon"]);
    expect(bannedPhrasesIn("The neon says open", ban, "We met under the neon sign at Lou's")).toEqual([]);
  });
});

describe("story, image and hook", () => {
  it("finds names and reads the story's language", () => {
    expect(storyNames(ROSA)).toEqual(expect.arrayContaining(["Rosa", "Tucson"]));
    expect(storyNames("She left. Then we moved. Every day hurts.")).toEqual([]);
    expect(guessLanguage(ROSA)).toBe("english");
    expect(guessLanguage("Mi abuela me enseñó a hacer tortillas en la cocina cuando era niño")).toBe("spanish");
    expect(storyMatchesLyricLanguage(ROSA, "Spanish")).toBe(false);
  });

  it("an English story no longer fails a Spanish song for not using English words", () => {
    const spanish = TRUE_SONG.replace(/\[Verse 1[\s\S]*/, "[Verse 1]\nRosa nunca midió la harina\nMe decía usa las manos (sí)\n[Chorus]\nUsa las manos (sí)\nUsa las manos (ay)");
    const report = grade(spanish, "Usa las manos", { language: "Spanish" });
    expect(checkOf(report, "story-fidelity").ok).toBe(true);
    expect(checkOf(report, "story-names").ok).toBe(true);
  });

  it("asks a longer story for more details, and for a name", () => {
    const vague = CLICHE_SONG.replace("In your kitchen every Sunday", "In all the years we had then");
    const report = grade(vague, "Use Your Hands");
    expect(checkOf(report, "story-fidelity").ok).toBe(false);
    expect(checkOf(report, "story-names")).toMatchObject({ ok: false, severity: "warn", retry: true });
  });

  it("a possessive still counts as singing the name", () => {
    const report = grade(TRUE_SONG.replace("Rosa never measured", "Rosa's cup was empty").replace("in Tucson", "back then"), "Use Your Hands");
    expect(checkOf(report, "story-names").ok).toBe(true);
  });

  it("answers in parentheses do not count against the chorus rhythm", () => {
    const report = grade(TRUE_SONG.replace(/Not the spoon \(not the spoon\)/g, "Not the spoon\n(not the spoon, not the spoon, mija)"), "Use Your Hands");
    expect(checkOf(report, "metric-parallel").ok).toBe(true);
  });

  it("stock pictures are not real things unless the story has them", () => {
    const words = CURRICULUM.abstractionWords;
    for (const image of ["broken heart strings", "guiding lighthouse", "angel wings", "summer breeze", "whispered promise"])
      expect(isConcreteImage(image, words), image).toBe(false);
    expect(isConcreteImage("the lighthouse", words, "Grandpa kept the lighthouse at Nauset")).toBe(true);
    expect(isConcreteImage("la taza de café", words)).toBe(true);
    expect(imageIsFromStory("her wooden stool", ROSA)).toBe(true);
    expect(imageIsFromStory("a chipped coffee mug", ROSA)).toBe(false);
  });

  it("prefers hooks only this person could sing", () => {
    const tokens = storyTokens(ROSA);
    const s = (h: string) => scoreHook(h, tokens);
    expect(tokens).toContain("rosa");
    expect(s("Rosa Never Measured")).toBeGreaterThan(s("Sunday Kitchen Love"));
    expect(s("Use Your Hands, Not the Spoon")).toBeGreaterThan(s("Sunday Kitchen Love"));
    expect(s("Forever In My Heart")).toBeLessThan(s("Not the Spoon"));
  });
});

describe("performance tags on their own line", () => {
  it("keep a part's lines in that part", () => {
    const tagged = TRUE_SONG.replace(/\[Chorus - whole family answers\]/g, "[Chorus]\n[Belted]\n[Whole family answers]")
      .replace("Seven o'clock", "[Harmonies]\nSeven o'clock");
    const parts = parseDraft(tagged).sections;
    expect(parts.map((p) => p.tag)).toEqual(["verse 1 - close, one guitar", "chorus", "verse 2 - bass walks in", "chorus"]);
    expect(parts.map((p) => p.lines.length)).toEqual([8, 4, 4, 4]);
    expect(grade(tagged, "Use Your Hands").checks.map((c) => [c.id, c.ok])).toEqual(grade(TRUE_SONG, "Use Your Hands").checks.map((c) => [c.id, c.ok]));
  });

  it("still starts a new part for real sections in any language", () => {
    const names = ["Verso 1", "Pré-refrão", "Refrão", "Estribillo", "Couplet 2", "Refrain", "Puente", "Final Chorus", "Montuno", "Guitar Break", "Outro Vamp"];
    const draft = `Title: x\n### Lyrics\n${names.map((n) => `[${n}]\nuna línea`).join("\n")}`;
    expect(parseDraft(draft).sections).toHaveLength(names.length);
  });
});

describe("the line editor", () => {
  const lineNumber = (prompt: string, text: string) => Number(prompt.match(new RegExp(`^(\\d+)\\. .*${text}`, "m"))![1]);
  const editor = (swaps: Array<[string, string]>) => async (prompt: string) =>
    JSON.stringify(swaps.map(([find, line]) => ({ n: lineNumber(prompt, find), line })));

  it("swaps a stock line for a true one and changes nothing else", async () => {
    const { draft, swapped } = await editGenericLines(CLICHE_SONG, {
      story: ROSA, generate: editor([["time slips", "You never measured flour, you used your hand"]]),
    });
    expect(swapped).toHaveLength(1);
    expect(draft).toBe(CLICHE_SONG.replace("Now time slips through my fingers just like sand", "You never measured flour, you used your hand"));
  });

  it("changes every repeat of a chorus line and keeps its ad-lib", async () => {
    const { draft } = await editGenericLines(CLICHE_SONG, {
      story: ROSA, generate: editor([["Through the darkest night", "Flour on the radio, flour in the car"]]),
    });
    expect(draft.match(/Flour on the radio/g)).toHaveLength(2);
    expect(draft.match(/\(guiding me home\)/g)).toHaveLength(2);
  });

  it("refuses invented names and numbers, new clichés, and lines that do not fit the tune", async () => {
    const bad: Array<[string, string]> = [
      ["time slips", "You drove to Dallas with your brother Sam"],
      ["reaching through", "It was 1987 when you took my hand"],
      ["broken heart", "Like tears in the rain we learned to say goodbye"],
      ["an angel", "Stool"],
    ];
    const { draft, swapped } = await editGenericLines(CLICHE_SONG, { story: ROSA, generate: editor(bad) });
    expect(swapped).toEqual([]);
    expect(draft).toBe(CLICHE_SONG);
  });

  it("never offers the writer's own lines or the title hook for editing", async () => {
    let seen = "";
    await editGenericLines(CLICHE_SONG, {
      story: ROSA, keep: ["My broken heart is learning how to fly"], generate: async (p) => ((seen = p), "[]"),
    });
    expect(seen).not.toContain("learning how to fly");
    expect(seen).not.toContain("Porch light, no matter how far");
    expect(seen).toContain("time slips through my fingers");
  });

  it("rhyme notes never reach the singer, and real ad-libs stay", () => {
    const noted = TRUE_SONG.replace("Mine came out like Texas and she ate the lot", "Mine came out like Texas and she ate the lot (hot / ... lot)");
    expect(dropWorkingNotes(noted)).toBe(TRUE_SONG);
    expect(dropWorkingNotes(TRUE_SONG)).toBe(TRUE_SONG);
  });

  it("a broken, slow or failing editor never costs the user their song", async () => {
    for (const generate of [
      async () => "sorry, no", async () => { throw new Error("down"); }, () => new Promise<string>(() => {}),
    ]) expect((await polishSong(CLICHE_SONG, { story: ROSA, generate, timeoutMs: 20 })).draft).toBe(CLICHE_SONG);
  });
});

describe("melody plans", () => {
  const plan = (seed: string, extra = {}) => planMelody({ seed, wordDensity: "moderate", ...extra });

  it("is repeatable for one seed and varied across seeds", () => {
    expect(plan("a")).toEqual(plan("a"));
    const sigs = Array.from({ length: 200 }, (_, i) => plan(`s${i}`).signature);
    expect(new Set(sigs).size).toBeGreaterThan(190);
    const openings = sigs.map((s) => s.split(".")[6]);
    const quiet = openings.filter((o) => o === "close").length / openings.length;
    expect(quiet).toBeLessThan(0.25);
  });

  it("moves away from the writer's last songs in the parts people notice", () => {
    let recent: string[] = [];
    for (let i = 0; i < 40; i++) {
      const next = plan(`n${i}`, { recent }).signature.split(".");
      const last = recent[0]?.split(".");
      if (last) for (const slot of [0, 1, 3, 6]) expect(next[slot]).not.toBe(last[slot]);
      recent = [next.join("."), ...recent].slice(0, 5);
    }
  });

  it("always gives verse and chorus different line lengths", () => {
    for (let i = 0; i < 100; i++) for (const wordDensity of ["low", "moderate", "high"]) {
      const p = plan(`d${i}`, { wordDensity });
      expect(Math.abs(p.verseSyllables[0] - p.chorusSyllables[0])).toBeGreaterThanOrEqual(3);
    }
  });

  it("does not put bright major chords under grief", () => {
    for (let i = 0; i < 100; i++) expect(plan(`g${i}`, { mood: "grief for my father" }).harmony.mood).not.toBe("bright");
  });

  it("puts the melody in the sound prompt, inside the length limit, and only once", () => {
    for (let i = 0; i < 60; i++) {
      const p = plan(`x${i}`, { palette: ["clean electric guitar loop", "808 sub-bass", "half-time drums"] });
      const once = addMelodyToSound(TRUE_SONG, p);
      const sound = parseDraft(once).sunoPrompt!;
      expect(sound).toContain(melodyForSound(p));
      expect(sound.split(/\s+/).length).toBeLessThanOrEqual(120);
      expect(addMelodyToSound(once, p)).toBe(once);
      expect(once.slice(once.indexOf("### Lyrics"))).toBe(TRUE_SONG.slice(TRUE_SONG.indexOf("### Lyrics")));
    }
  });

  it("flags a verse and chorus that share one rhythm", () => {
    const flat = `Title: Same\n### SUNO Prompt\n${SOUND}\n### Lyrics\n[Verse]\nRosa never measured the flour\nTucson on a Sunday hour\n[Chorus]\nUse your hands and not the spoon\nUse your hands and you'll know soon`;
    expect(checkOf(grade(flat, "Same"), "section-contrast")).toMatchObject({ ok: false, retry: true });
    expect(checkOf(grade(TRUE_SONG, "Use Your Hands"), "section-contrast").ok).toBe(true);
  });
});

describe("the whole engine on the real curriculum", () => {
  const model = (songs: string[], swaps = "[]") => {
    const prompts: Record<string, string[]> = { write: [], edit: [], plan: [] };
    const generate: EngineGenerate = async (prompt, kind) => {
      prompts[kind].push(prompt);
      if (kind === "edit") return swaps;
      if (kind === "write") return songs[Math.min(prompts.write.length, songs.length) - 1];
      if (prompt.includes("planning a song")) return JSON.stringify({
        coreEmotion: "gratitude", purpose: "thank her", pov: "me to Rosa", turn: "from learning to teaching", centralImage: "the wooden stool",
        spec: { tempo: "90 BPM", groove: "straight", barsPerSection: "verse 8", wordDensity: "moderate" } });
      if (prompt.includes("naming a song")) return JSON.stringify(["Use Your Hands", "Forever Love", "Not the Spoon", "Rosa Never Measured", "Kitchen Light", "Sunday Heart"]);
      return JSON.stringify(["[Verse]", "[Chorus]", "[Verse]", "[Chorus]"].map((tag) => ({ tag, job: "do the job" })));
    };
    return { generate, prompts };
  };
  const inputs = { genre: "Pop", story: ROSA, seed: "fixed" };
  const withStool = TRUE_SONG
    .replace("Said the dough can tell when somebody's sad", "Said that wooden stool can tell when you're sad (it can)")
    .replace("she ate the lot", "she ate the lot (every bite)");

  it("ships a true song in one write, story first, with its melody in the sound prompt", async () => {
    const { generate, prompts } = model([withStool]);
    const result = await runEngine(CURRICULUM, inputs, generate);
    expect(prompts.write).toHaveLength(1);
    expect(prompts.write[0].indexOf(ROSA)).toBeLessThan(200);
    expect(result.text).toContain("Melody:");
    expect(result.meta.melody.split(".")).toHaveLength(8);
  });

  it("refuses the clichéd song and tells the writer why", async () => {
    const { generate, prompts } = model([CLICHE_SONG]);
    await expect(runEngine(CURRICULUM, inputs, generate)).rejects.toMatchObject({ code: "engine_all_drafts_failed" });
    expect(prompts.write).toHaveLength(3);
    expect(prompts.write[1]).toContain("worn-out song ideas");
  });

  it("a song that passes but could be better gets one more try, never a failure", async () => {
    const oneCliche = withStool.replace("So we sang until it came around", "Now time slips through like sand on the ground");
    const second = model([oneCliche, withStool]);
    expect((await runEngine(CURRICULUM, inputs, second.generate)).text).not.toContain("like sand");
    const never = model([oneCliche]);
    const kept = await runEngine(CURRICULUM, inputs, never.generate);
    expect(kept.text).toContain("like sand");
    expect(never.prompts.write).toHaveLength(2);
  });

  it("reads every one of the rooms without breaking, and knows rap and gospel", () => {
    const all = Object.values(CURRICULUM.genres).flatMap((p) => p.rooms.map((r) => ({ p, r, t: roomTraits(p, r) })));
    expect(all.length).toBeGreaterThan(150);
    expect(all.filter((x) => x.p.id === "hiphop").every((x) => x.t.rap)).toBe(true);
    expect(all.filter((x) => x.p.id === "gospel").every((x) => x.t.sacred)).toBe(true);
    expect(all.filter((x) => x.p.id === "country").some((x) => x.t.rap)).toBe(false);
  });
});
