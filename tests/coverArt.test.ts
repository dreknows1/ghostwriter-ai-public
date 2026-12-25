import { beforeEach, describe, expect, it, vi } from "vitest";
import { mintSessionToken } from "../lib/authToken";
import { createFakeConvex, makeRes } from "./helpers/fakeConvex";

const SECRET = "test-secret-please-ignore-0123456789abcdef";
const h = vi.hoisted(() => ({ convex: null as any, writerUp: true, writerSaw: [] as string[], imageCalls: [] as any[], imageErrors: [] as any[], geminiCalls: 0 }));

vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAdminAuth() {}
    query(ref: any, args: any) { return h.convex.run(ref, args); }
    mutation(ref: any, args: any) { return h.convex.run(ref, args); }
  },
}));
const SCENE = "Story: She stops asking.\nScene: She sets his keys on the kitchen counter\nDetails: keys, cold coffee\nMood: grey morning";
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: async ({ messages }: any) => {
      if (!h.writerUp) throw new Error("model down");
      h.writerSaw.push(messages.map((m: any) => m.content).join("\n"));
      return { choices: [{ message: { content: SCENE } }] };
    } } };
    private draw = async (kind: string, body: any) => {
      h.imageCalls.push({ kind, ...body });
      const error = h.imageErrors.shift();
      if (error) throw error;
      return { data: [{ b64_json: "aGk=" }] };
    };
    images = { generate: (b: any) => this.draw("generate", b), edit: (b: any) => this.draw("edit", b) };
  },
}));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: async () => { h.geminiCalls += 1; throw new Error("model down"); } };
  },
}));

import { getFunctionName } from "convex/server";
import { ART_STYLES } from "../components/ProfileView";
import aiHandler from "../server/ai";
import { COVER_LOOKS, coverImagePrompt, readCoverArtist, readCoverSong } from "../server/coverArt";

const EMAIL = "writer@example.com";
const SONG = {
  songTitle: "No More Sorrys",
  sunoPrompt: "trap-soul, 808 sub, studio clean",
  creativeDirection: "a woman tired of apologies",
  lyrics: "[Verse 1]\n[808 Drop]\nYour keys are on the counter\nthe coffee went cold",
};
const makeCover = async (payload: any) => {
  const res = makeRes();
  const headers = { authorization: `Bearer ${mintSessionToken({ email: EMAIL, secret: SECRET })}` };
  await aiHandler({ method: "POST", headers, body: { action: "generateAlbumArt", payload } } as any, res);
  return res;
};
const imagePrompt = () => h.imageCalls[0].prompt as string;

beforeEach(() => {
  h.convex = createFakeConvex();
  h.convex.addUser(EMAIL, { credits: 25 });
  h.writerUp = true;
  h.writerSaw.length = h.imageCalls.length = h.imageErrors.length = h.geminiCalls = 0;
  Object.assign(process.env, {
    AUTH_TOKEN_SECRET: SECRET, CONVEX_URL: "https://example.convex.cloud", CONVEX_ADMIN_KEY: "admin-key",
    OPENAI_API_KEY: "test", GEMINI_API_KEY: "app-key",
  });
  delete process.env.SONG_DRAFT_LLM;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const PHOTO = `data:image/jpeg;base64,${Buffer.from("p".repeat(60_000)).toString("base64")}`;
const withProfile = (profile: any) => Object.assign(h.convex.rows("profiles")[0], profile);

describe("covers come from the song", () => {
  it("a writer reads the lyrics and the image model draws the moment it picks", async () => {
    const res = await makeCover(SONG);
    expect(res.statusCode).toBe(200);
    expect(res.body.imageDataUrl).toBe("data:image/jpeg;base64,aGk=");
    expect(h.imageCalls[0]).toMatchObject({ kind: "generate", model: "gpt-image-2.6-sunburst", size: "864x1536", output_format: "jpeg" });
    expect(h.geminiCalls).toBe(0);
    expect(h.writerSaw).toHaveLength(1);
    expect(h.writerSaw[0]).toContain("Your keys are on the counter");
    expect(h.writerSaw[0]).toContain("a woman tired of apologies");
    expect(h.writerSaw[0]).not.toContain("[808 Drop]");
    expect(imagePrompt()).toContain(SCENE);
    expect(imagePrompt()).not.toMatch(/808|studio clean/);
    expect(h.convex.profile(EMAIL).credits).toBe(17);
  });

  it("puts the person from the profile picture into that moment", async () => {
    withProfile({ avatarUrl: PHOTO });
    // What an older copy of the app still sends: the same picture, cut off part-way.
    await makeCover({ ...SONG, avatarUrl: PHOTO.slice(0, 20_000) });
    expect(imagePrompt()).toContain(SCENE);
    expect(imagePrompt()).toContain("The attached picture is the artist");
    expect(h.imageCalls[0].kind).toBe("edit");
    expect(h.imageCalls[0].image.type).toBe("image/jpeg");
    expect(h.imageCalls[0].image.size).toBe(60_000);
    expect(h.writerSaw[0]).toContain("never describe their face");
    expect(h.geminiCalls).toBe(0);
  });

  it("still draws from the lyrics when the writer is down", async () => {
    h.writerUp = false;
    expect((await makeCover(SONG)).statusCode).toBe(200);
    expect(imagePrompt()).toContain("Your keys are on the counter");
  });

  it("plans a cover from the title and sound for the iPhone app, which sends no lyrics", async () => {
    const res = await makeCover({ songTitle: "Kitchen", sunoPrompt: "warm soul", style: "Realism" });
    expect(res.statusCode).toBe(200);
    expect(h.writerSaw).toHaveLength(1);
    expect(h.writerSaw[0]).toContain("Title: Kitchen");
    expect(h.writerSaw[0]).toContain("How it sounds: warm soul");
    expect(imagePrompt()).toContain(SCENE);
  });

  it("uses the saved song's lyrics for the iPhone app, and only this person's songs", async () => {
    const other = h.convex.addUser("other@example.com");
    const save = (userId: string, title: string, sunoPrompt: string, lyrics: string) =>
      h.convex.insert("savedSongs", { userId, title, sunoPrompt, lyrics, createdAt: 1, updatedAt: 1 });
    const me = h.convex.rows("profiles")[0].userId;
    await save(other, "Kitchen", "warm soul", "somebody else's words");
    await save(me, "Kitchen", "cold techno", "the first draft words");
    await save(me, "Kitchen", "warm soul", "my own saved words");
    await makeCover({ songTitle: "Kitchen", sunoPrompt: "warm soul" });
    expect(h.writerSaw[0]).toContain("my own saved words");
    expect(h.writerSaw[0]).not.toMatch(/somebody else|first draft/);
  });

  it("still makes a cover when the saved songs can't be read", async () => {
    const run = h.convex.run;
    h.convex.run = (ref: any, args: any) => (getFunctionName(ref) === "app:getSongsByEmail" ? Promise.reject(new Error("db down")) : run(ref, args));
    expect((await makeCover({ songTitle: "Kitchen", sunoPrompt: "warm soul" })).statusCode).toBe(200);
  });

  it("draws the shape that was asked for", async () => {
    await makeCover({ ...SONG, aspectRatio: "16:9" });
    await makeCover({ ...SONG, aspectRatio: "1:1" });
    expect(h.imageCalls.map((c) => c.size)).toEqual(["1536x864", "1024x1024"]);
    expect(h.writerSaw[0]).toContain("Shape of the cover: 16:9");
  });

  it("tries once more after a hiccup", async () => {
    h.imageErrors.push(Object.assign(new Error("busy"), { status: 503 }));
    expect((await makeCover(SONG)).statusCode).toBe(200);
    expect(h.imageCalls).toHaveLength(2);
  });

  it("returns the credits and hides the technical reason when a cover fails", async () => {
    h.imageErrors.push(Object.assign(new Error("Incorrect API key sk-123"), { status: 401 }));
    const res = await makeCover({ ...SONG, generationKey: "cover-key-00000001" });
    expect(res.statusCode).toBe(503);
    expect(res.body.error).not.toMatch(/key|sk-|openai/i);
    expect(h.imageCalls).toHaveLength(1);
    expect(h.convex.profile(EMAIL).credits).toBe(25);
  });

  it("says so plainly when the safety check blocks a cover", async () => {
    h.imageErrors.push(Object.assign(new Error("rejected"), { status: 400, code: "moderation_blocked" }));
    const res = await makeCover({ ...SONG, generationKey: "cover-key-00000002" });
    expect(res.statusCode).toBe(422);
    expect(res.body.error).toContain("safety check");
    expect(h.imageCalls).toHaveLength(1);
    expect(h.convex.profile(EMAIL).credits).toBe(25);
  });

  it("the app sends the lyrics and creative direction", async () => {
    const fetchMock = vi.fn(async (_url: any, _init: any) => new Response(JSON.stringify({ imageDataUrl: "data:x" }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const { generateAlbumArt } = await import("../services/geminiService");
    await generateAlbumArt("T", "p", "1:1", EMAIL, { lyrics: "the words", creativeDirection: "the idea" });
    vi.unstubAllGlobals();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).payload).toMatchObject({ lyrics: "the words", creativeDirection: "the idea" });
  });
});

describe("covers follow the artist's profile", () => {
  const ARTIST = { displayName: "Nova Reyes", bio: "Night-shift nurse who writes on the bus", preferredVibe: "quiet late-night soul" };

  it("the writer and the image model both get the artist's answers", async () => {
    withProfile({ ...ARTIST, preferredArtStyle: "Digital Oil Painting" });
    await makeCover(SONG);
    for (const seen of [h.writerSaw[0], imagePrompt()]) {
      expect(seen).toContain(ARTIST.bio);
      expect(seen).toContain(ARTIST.preferredVibe);
    }
    // Given the name, the image model printed it on the cover.
    expect(imagePrompt()).not.toContain(ARTIST.displayName);
    expect(h.writerSaw[0]).toContain("Digital Oil Painting");
    expect(imagePrompt()).toContain("knife strokes");
    expect(imagePrompt()).not.toContain("real photograph");
  });

  it("realism asks for a real photo and never for the words that make it look generated", async () => {
    withProfile({ preferredArtStyle: "Cinematic Realism" });
    await makeCover(SONG);
    expect(imagePrompt()).toContain("pass as a real photograph");
    expect(imagePrompt()).not.toMatch(/ultra.?detailed|photorealistic|high dynamic range|hdr|cinematic|masterpiece|8k/i);
  });

  it("a real photo gets its style from the plan and never from the camera", async () => {
    withProfile({ ...ARTIST, preferredArtStyle: "Cinematic Realism" });
    await makeCover(SONG);
    expect(h.writerSaw[0]).toMatch(/Look: the full outfit/);
    expect(h.writerSaw[0]).toMatch(/Pose: body, hands and eyes/);
    expect(h.writerSaw[0]).toMatch(/never use a place, job or object from the bio/);
    expect(h.writerSaw[0]).toContain("Never match the outfit to the walls");
    expect(imagePrompt()).toContain("phone picture that nobody edited");
    expect(imagePrompt()).toContain("The camera adds none");
    expect(imagePrompt()).toContain("follow the Lettering line");
    expect(imagePrompt()).not.toMatch(/styled shoot|medium.?format|sought-after|planned palette|No pose/i);
  });

  it("a drawn style still gets a planned palette and no photo rules", async () => {
    withProfile({ ...ARTIST, preferredArtStyle: "Anime / Manga" });
    await makeCover(SONG);
    expect(h.writerSaw[0]).toContain("two or three colours that belong together");
    expect(h.writerSaw[0]).not.toContain("Never match the outfit");
    expect(imagePrompt()).not.toContain("phone picture");
  });

  it("an artist who chose nothing gets a real photo", async () => {
    await makeCover(SONG);
    expect(imagePrompt()).toContain("pass as a real photograph");
  });

  it("every art style in the profile list has its own direction", () => {
    expect([...ART_STYLES].sort()).toEqual([...COVER_LOOKS].sort());
    const song = readCoverSong(SONG);
    const prompts = ART_STYLES.map((style) => coverImagePrompt(song, SCENE, readCoverArtist({ preferred_art_style: style }, false), "1:1"));
    expect(new Set(prompts).size).toBe(ART_STYLES.length);
  });

  it("still makes a cover when the profile can't be read", async () => {
    const run = h.convex.run;
    h.convex.run = (ref: any, args: any) => (getFunctionName(ref) === "app:getUserProfileByEmail" ? Promise.reject(new Error("db down")) : run(ref, args));
    expect((await makeCover(SONG)).statusCode).toBe(200);
  });
});
