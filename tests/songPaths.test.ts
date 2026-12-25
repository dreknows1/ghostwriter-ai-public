import { beforeEach, describe, expect, it, vi } from "vitest";

// The real request handler with a scripted writer: every path a customer's song can take.
const calls: Array<{ system: string; prompt: string; stream: boolean; model: string }> = [];
let switchedOff: string[] = [];
let writer: (prompt: string) => string = () => "";
let editor: (prompt: string) => string = () => "[]";
let refunds = 0;

vi.mock("openai", () => ({
  default: class {
    chat = {
      completions: {
        create: async (req: any) => {
          const system = req.messages.length > 1 ? req.messages[0].content : "";
          const prompt = req.messages[req.messages.length - 1].content;
          calls.push({ system, prompt, stream: !!req.stream, model: req.model });
          if (switchedOff.includes(req.model)) throw Object.assign(new Error("gone"), { status: 404, code: "model_not_found" });
          if (!req.model.startsWith("gpt-4") && ("temperature" in req || "max_tokens" in req)) {
            throw Object.assign(new Error("Unsupported parameter"), { status: 400, code: "unsupported_parameter" });
          }
          const text = /lyric editor|planning assistant/.test(system) ? editor(prompt) : writer(prompt);
          if (!req.stream) return { choices: [{ message: { content: text } }] };
          return (async function* () { yield { choices: [{ delta: { content: text } }] }; })();
        },
      },
    };
  },
}));
vi.mock("../lib/sessionAuth", () => ({ requireSession: () => ({ ok: true, email: "writer@example.com" }) }));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAdminAuth() {}
    query = async () => null;
    action = async () => ({ success: true, ok: true, charged: true });
    mutation = async (_ref: any, args: any) => {
      if (args && "reason" in args && args.reason === "generation_failed") refunds++;
      return { success: true, ok: true, charged: true, available: 99 };
    };
  },
}));

process.env.OPENAI_API_KEY = "test-key";
process.env.CONVEX_URL ||= "https://example.convex.cloud";
process.env.CONVEX_ADMIN_KEY ||= "test-admin";
delete process.env.SONG_ENGINE_V3_EMAILS;
delete process.env.SONG_ENGINE_V3_ROLLOUT;
delete process.env.OPENAI_TEXT_MODEL;

const { default: handler } = await import("../server/ai");

async function post(action: string, payload: any) {
  let status = 200;
  let json: any;
  const events: any[] = [];
  const res: any = {
    setHeader() {}, getHeader() {}, writeHead() {}, flush() {},
    status(s: number) { status = s; return res; },
    json(j: any) { json = j; return res; },
    write(chunk: string) { events.push(JSON.parse(chunk.slice(6))); return true; },
    end() {},
  };
  await handler({ method: "POST", headers: {}, body: { action, payload } } as any, res);
  return { status, json, events };
}

const STORY = "My grandma Rosa made tortillas every Sunday in Tucson. She never measured the flour.";
const inputs = { genre: "Pop", creativeDirection: STORY, vocals: "Female Solo" };
const SOUND = "Slow acoustic pop at 78 BPM with nylon guitar, upright bass, soft brushes and a close warm female vocal, plain and unhurried, with small family voices answering in the chorus.";
const song = (line: string) => `Title: Never Measured
### SUNO Prompt
${SOUND}
### Lyrics
[Verse 1 - close]
Rosa had flour all the way up her arm
${line}
[Chorus - family answers]
Never measured (never)
Never measured (never)
[Outro - spoken]
Sunday in Tucson (mm)`;
const STOCK = "Now time slips through my fingers like sand";
const TRUE = "She never used a cup, she used her hand";
const swapStock = (prompt: string) => {
  const n = prompt.match(/^(\d+)\. .*like sand/m)?.[1];
  return n ? JSON.stringify([{ n: Number(n), line: TRUE }]) : "[]";
};

beforeEach(() => {
  calls.length = 0;
  switchedOff = [];
  delete process.env.OPENAI_TEXT_MODEL;
  refunds = 0;
  writer = () => song(STOCK);
  editor = swapStock;
});

describe("standard songs", () => {
  it("streams the draft, then finishes with the edited song and its melody", async () => {
    const { events } = await post("generateSong", { inputs, stream: true });
    expect(events.map((e) => e.type)).toEqual(["stage", "d", "stage", "done"]);
    const done = events.at(-1);
    expect(done.text).toContain(TRUE);
    expect(done.text).not.toContain("like sand");
    expect(done.text).toContain("Melody:");
    expect(done.meta.melody.split(".")).toHaveLength(8);
  });

  it.each([true, false])("still writes and finishes songs the day GPT-4.1 is switched off (stream: %s)", async (stream) => {
    process.env.OPENAI_TEXT_MODEL = "gpt-4.1"; // the live site sets its own
    switchedOff = ["gpt-4.1"];
    const { events, json } = await post("generateSong", { inputs, stream });
    const text = stream ? events.at(-1).text : json.text;
    expect(text).toContain(TRUE); // written, and the line editor ran too
    expect(refunds).toBe(0);
    expect(calls.map((c) => c.model)).toEqual(["gpt-4.1", "gpt-6.2-sol", "gpt-6.2-sol"]);
  });

  it("still delivers the song when the editor is down", async () => {
    editor = () => { throw new Error("down"); };
    const { status, json } = await post("generateSong", { inputs });
    expect(status).toBe(200);
    expect(json.text).toContain(STOCK);
    expect(refunds).toBe(0);
  });

  it("gives two songs from one story two different melody plans", async () => {
    const first = (await post("generateSong", { inputs })).json.meta.melody;
    const second = (await post("generateSong", { inputs: { ...inputs, recentMelodies: [first] } })).json.meta.melody;
    const [a, b] = [first.split("."), second.split(".")];
    for (const slot of [0, 1, 3, 6]) expect(b[slot]).not.toBe(a[slot]);
  });

  it("asks for a full-length song, longer verses for rap", async () => {
    await post("generateSong", { inputs });
    expect(calls[0].prompt).toContain("two verses of 8 lines each");
    calls.length = 0;
    await post("generateSong", { inputs: { ...inputs, genre: "Hip-Hop" } });
    expect(calls[0].prompt).toContain("two verses of 14 to 16 lines each");
    expect(calls[0].prompt).toContain("Never rhyme a word with itself");
  });

  it("a duet asks for a duet", async () => {
    await post("generateSong", { inputs: { ...inputs, vocals: "Duet (Male & Female)" } });
    expect(calls[0].prompt).toContain("duet vocals");
  });
});

describe("revisions", () => {
  it("the reviser gets the story and style, and only new lines can be edited", async () => {
    const mine = song(STOCK); // this line was already in the writer's song
    writer = () => mine.replace("[Outro - spoken]", "[Bridge - bare]\nMy broken heart is learning how to fly\n[Outro - spoken]");
    let editorSaw = "";
    editor = (p) => {
      editorSaw = p.slice(p.indexOf("THE LINES:"));
      const n = editorSaw.match(/^(\d+)\. .*broken heart/m)![1];
      return JSON.stringify([{ n: Number(n), line: "I burned the first one and she ate it too" }]);
    };
    const { json } = await post("editSong", { originalSong: mine, editInstruction: "add a bridge", inputs });
    expect(calls[0].prompt).toContain(STORY);
    expect(editorSaw).not.toContain("like sand");
    expect(json.text).toContain(STOCK);
    expect(json.text).toContain("I burned the first one");
  });
});

describe("imports", () => {
  it("never edits a pasted line, even a clichéd one", async () => {
    let editorSaw = "";
    editor = (p) => ((editorSaw = p.slice(p.indexOf("THE LINES:"))), "[]");
    const { json } = await post("structureImportedSong", { rawText: `Rosa had flour all the way up her arm\n${STOCK}`, inputs: { genre: "Pop" } });
    expect(json.text).toContain(STOCK);
    expect(editorSaw).not.toContain("like sand");
  });
});

describe("same lyrics, new music", () => {
  const sung = (s: string) => s.slice(s.indexOf("### Lyrics")).split("\n").filter((l) => !l.startsWith("[") && !l.startsWith("#"));
  const reply = (headers: string[]) => JSON.stringify({ sound: "Quick bright pop at 124 BPM with handclaps, rubber bass, choppy guitar and a bold female vocal that pushes ahead of the beat.", headers });

  it("changes the sound and the delivery and not one sung word", async () => {
    const original = song(TRUE);
    editor = () => reply(["[Verse 1 - bold, right on the beat]", "[Chorus - shouted by everyone]", "[Outro - cut dead]"]);
    const { status, json } = await post("editSong", { mode: "music", originalSong: original, feel: "faster", inputs });
    expect(status).toBe(200);
    expect(sung(json.text)).toEqual(sung(original));
    expect(json.text).toContain("124 BPM");
    expect(json.text).toContain("[Verse 1 - bold, right on the beat]");
    expect(json.text).not.toContain("78 BPM");
    expect(json.text).toMatch(/^Title: Never Measured$/m);
  });

  it("keeps the old headers when the new ones do not line up", async () => {
    editor = () => reply(["[Chorus - loud]", "[Verse 1]"]);
    const { json } = await post("editSong", { mode: "music", originalSong: song(TRUE), inputs });
    expect(json.text).toContain("[Verse 1 - close]");
  });

  it("refunds when no new music comes back", async () => {
    editor = () => "sorry";
    const { status } = await post("editSong", { mode: "music", originalSong: song(TRUE), inputs });
    expect(status).toBe(502);
    expect(refunds).toBe(1);
  });
});

describe("who gets the curriculum engine", () => {
  const usedEngine = async () => {
    calls.length = 0;
    await post("generateSong", { inputs });
    return calls[0].prompt.includes("planning a song");
  };
  it("nobody by default, everyone only with the switch", async () => {
    expect(await usedEngine()).toBe(false);
    process.env.SONG_ENGINE_V3_ROLLOUT = "everyone";
    expect(await usedEngine()).toBe(true);
    delete process.env.SONG_ENGINE_V3_ROLLOUT;
    expect(await usedEngine()).toBe(false);
  });
});
