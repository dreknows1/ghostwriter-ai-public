import { beforeEach, describe, expect, it, vi } from "vitest";
import { mintSessionToken } from "../lib/authToken";
import { createFakeConvex, makeRes } from "./helpers/fakeConvex";

const SECRET = "test-secret-please-ignore-0123456789abcdef";
const h = vi.hoisted(() => ({ convex: null as any, openaiUp: true, geminiUp: true, geminiKeys: [] as string[] }));

vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAdminAuth() {}
    query(ref: any, args: any) { return h.convex.run(ref, args); }
    mutation(ref: any, args: any) { return h.convex.run(ref, args); }
  },
}));
const SONG = "Title: Kitchen\n### SUNO Prompt\nsoul\n### Lyrics\n[Verse]\nYou hummed and burned the rice";
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: async () => {
      if (!h.openaiUp) throw new Error("model down");
      return { choices: [{ message: { content: SONG } }] };
    } } };
    images = { generate: async () => ({ data: [{ b64_json: "aGk=" }] }) };
  },
}));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    constructor({ apiKey }: { apiKey: string }) { h.geminiKeys.push(apiKey); }
    models = { generateContent: async () => {
      if (!h.geminiUp) throw new Error("API key not valid. Please pass a valid API key.");
      return { text: SONG, candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "aGk=" } }] } }] };
    } };
  },
}));

import aiHandler from "../server/ai";

const MEMBER = "member@example.com";
async function ai(action: string, payload: any, extraHeaders: any = {}) {
  const res = makeRes();
  const headers = { authorization: `Bearer ${mintSessionToken({ email: MEMBER, secret: SECRET })}`, ...extraHeaders };
  await aiHandler({ method: "POST", headers, body: { action, payload } } as any, res);
  return res;
}

beforeEach(() => {
  h.convex = createFakeConvex();
  h.convex.addUser(MEMBER, { tier: "skool", credits: 100 });
  h.openaiUp = h.geminiUp = true;
  h.geminiKeys.length = 0;
  process.env.AUTH_TOKEN_SECRET = SECRET;
  process.env.CONVEX_URL = "https://example.convex.cloud";
  process.env.CONVEX_ADMIN_KEY = "admin-key";
  process.env.OPENAI_API_KEY = "test";
  process.env.GEMINI_API_KEY = "app-key";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.SONG_ENGINE_V3_EMAILS;
  delete process.env.SONG_DRAFT_LLM;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("community members never need their own Gemini key", () => {
  it("makes cover art on the app's key", async () => {
    expect(h.convex.profile(MEMBER).tier).toBe("skool");
    const res = await ai("generateAlbumArt", { songTitle: "Kitchen" });
    expect(res.statusCode).toBe(200);
    expect(res.body.imageDataUrl).toContain("aGk=");
    expect(h.geminiKeys).toEqual([]);
  });

  it("writes a song, and still can when OpenAI is down", async () => {
    expect((await ai("generateSong", { inputs: { genre: "Soul" } })).statusCode).toBe(200);
    h.openaiUp = false;
    expect((await ai("generateSong", { inputs: { genre: "Soul" } })).statusCode).toBe(200);
    expect(new Set(h.geminiKeys)).toEqual(new Set(["app-key"]));
  });

  it("ignores a key sent by a browser tab still running the old app", async () => {
    h.openaiUp = false;
    const res = await ai("translateLyrics", { lyrics: "la", userGeminiApiKey: "old-key" }, { "x-gemini-api-key": "old-key" });
    expect(res.statusCode).toBe(200);
    expect(h.geminiKeys).toEqual(["app-key"]);
  });

  it("never asks the customer for a key when the backup writer is refused", async () => {
    h.openaiUp = h.geminiUp = false;
    const res = await ai("translateLyrics", { lyrics: "la" });
    expect(res.statusCode).toBe(502);
    expect(res.body.code).toBe("gemini_text_failed");
    expect(res.body.error).not.toMatch(/key|gemini/i);
  });
});
