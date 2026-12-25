import { beforeEach, describe, expect, it, vi } from "vitest";
import { mintSessionToken } from "../lib/authToken";
import { createFakeConvex, makeRes } from "./helpers/fakeConvex";

const SECRET = "test-secret-please-ignore-0123456789abcdef";
const h = vi.hoisted(() => ({ convex: null as any, writerUp: true, writerSaw: [] as string[], imageCalls: [] as any[] }));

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
  },
}));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: async (req: any) => {
      if (req.config?.responseModalities?.includes("IMAGE")) {
        h.imageCalls.push(req);
        return { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "aGk=" } }] } }] };
      }
      if (JSON.stringify(req.contents).includes("Analyze this avatar")) return { text: "- Hair style/color: silver curls" };
      throw new Error("model down");
    } };
  },
}));

import aiHandler from "../server/ai";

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
const imagePrompt = () => h.imageCalls[0].contents[0].text as string;

beforeEach(() => {
  h.convex = createFakeConvex();
  h.convex.addUser(EMAIL, { credits: 25 });
  h.writerUp = true;
  h.writerSaw.length = h.imageCalls.length = 0;
  Object.assign(process.env, {
    AUTH_TOKEN_SECRET: SECRET, CONVEX_URL: "https://example.convex.cloud", CONVEX_ADMIN_KEY: "admin-key",
    OPENAI_API_KEY: "test", GEMINI_API_KEY: "app-key",
  });
  delete process.env.SONG_DRAFT_LLM;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("covers come from the song", () => {
  it("a writer reads the lyrics and the image model draws the moment it picks", async () => {
    const res = await makeCover(SONG);
    expect(res.statusCode).toBe(200);
    expect(res.body.imageDataUrl).toContain("aGk=");
    expect(h.writerSaw).toHaveLength(1);
    expect(h.writerSaw[0]).toContain("Your keys are on the counter");
    expect(h.writerSaw[0]).toContain("a woman tired of apologies");
    expect(h.writerSaw[0]).not.toContain("[808 Drop]");
    expect(imagePrompt()).toContain(SCENE);
    expect(imagePrompt()).not.toMatch(/808|studio clean/);
    expect(h.convex.profile(EMAIL).credits).toBe(17);
  });

  it("puts the person from the profile picture into that moment", async () => {
    await makeCover({ ...SONG, avatarUrl: "data:image/png;base64,aGk=" });
    expect(imagePrompt()).toContain(SCENE);
    expect(imagePrompt()).toContain("silver curls");
    expect(imagePrompt()).toContain("pose, clothing, expression and place from the scene");
    expect(h.imageCalls[0].contents[1].inlineData.data).toBe("aGk=");
  });

  it("still draws from the lyrics when the writer is down", async () => {
    h.writerUp = false;
    expect((await makeCover(SONG)).statusCode).toBe(200);
    expect(imagePrompt()).toContain("Your keys are on the counter");
  });

  it("still works for an older app version that sends no lyrics", async () => {
    const res = await makeCover({ songTitle: "Kitchen", sunoPrompt: "warm soul" });
    expect(res.statusCode).toBe(200);
    expect(h.writerSaw).toHaveLength(0);
    expect(imagePrompt()).toContain("warm soul");
  });

  it("the app sends the lyrics and creative direction", async () => {
    const fetchMock = vi.fn(async (_url: any, _init: any) => new Response(JSON.stringify({ imageDataUrl: "data:x" }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const { generateAlbumArt } = await import("../services/geminiService");
    await generateAlbumArt("T", "p", "Realism", "1:1", EMAIL, undefined, { lyrics: "the words", creativeDirection: "the idea" });
    vi.unstubAllGlobals();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).payload).toMatchObject({ lyrics: "the words", creativeDirection: "the idea" });
  });
});
