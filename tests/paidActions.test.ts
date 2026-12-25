import { beforeEach, describe, expect, it, vi } from "vitest";
import { mintSessionToken } from "../lib/authToken";
import { createFakeConvex, makeRes } from "./helpers/fakeConvex";

const SECRET = "test-secret-please-ignore-0123456789abcdef";
const h = vi.hoisted(() => ({
  convex: null as any,
  // What the model does on each call, in order; the last entry repeats.
  model: [] as Array<() => Promise<string>>,
}));

vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAdminAuth() {}
    query(ref: any, args: any) { return h.convex.run(ref, args); }
    mutation(ref: any, args: any) { return h.convex.run(ref, args); }
  },
}));

const nextText = () => (h.model.length > 1 ? h.model.shift()! : h.model[0])();
vi.mock("openai", () => ({
  default: class {
    chat = {
      completions: {
        create: async (req: any) => {
          const text = await nextText();
          if (!req.stream) return { choices: [{ message: { content: text } }] };
          return (async function* () { yield { choices: [{ delta: { content: text } }] }; })();
        },
      },
    };
  },
}));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class { models = { generateContent: async () => { throw new Error("backup model down"); } }; },
}));

import aiHandler from "../server/ai";
import authHandler from "../server/auth";
import dbHandler from "../server/db";

const ALICE = "alice@example.com";
const SONG = "Title: Kitchen\n### SUNO Prompt\nsoul\n### Lyrics\n[Verse]\nYou hummed and burned the rice";
const ok = async () => SONG;
const fail = async (): Promise<string> => { throw new Error("model down"); };

const KEY = "11111111-2222-3333-4444-555555555555";

async function ai(action: string, payload: any, email = ALICE) {
  const res = makeRes();
  await aiHandler(
    {
      method: "POST",
      headers: { authorization: `Bearer ${mintSessionToken({ email, secret: SECRET })}` },
      body: { action, payload },
    } as any,
    res
  );
  return res;
}
const song = (generationKey?: string, extra: any = {}, email = ALICE) =>
  ai("generateSong", { inputs: { genre: "Soul" }, generationKey, ...extra }, email);
const edit = (generationKey?: string) =>
  ai("editSong", { originalSong: SONG, editInstruction: "Change verse 1", generationKey });

beforeEach(() => {
  h.convex = createFakeConvex();
  h.model = [ok];
  process.env.AUTH_TOKEN_SECRET = SECRET;
  process.env.CONVEX_URL = "https://example.convex.cloud";
  process.env.CONVEX_ADMIN_KEY = "admin-key";
  process.env.OPENAI_API_KEY = "test";
  process.env.GEMINI_API_KEY = "test";
  delete process.env.SONG_ENGINE_V3_EMAILS;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("each paid action is charged once, by the server", () => {
  it("a song costs 10, so 25 free credits buy two", async () => {
    h.convex.addUser(ALICE);
    expect((await song()).statusCode).toBe(200);
    expect(h.convex.profile(ALICE).credits).toBe(15);
    expect((await song()).statusCode).toBe(200);
    expect(h.convex.profile(ALICE).credits).toBe(5);
    expect((await song()).statusCode).toBe(402);
    expect(h.convex.profile(ALICE).credits).toBe(5);
  });

  it("an edit costs 1", async () => {
    h.convex.addUser(ALICE);
    expect((await edit()).statusCode).toBe(200);
    expect(h.convex.profile(ALICE).credits).toBe(24);
  });

  it("a browser tab still running the old code can't add its own charge", async () => {
    h.convex.addUser(ALICE);
    const headers = { authorization: `Bearer ${mintSessionToken({ email: ALICE, secret: SECRET })}` };
    const payload = { email: ALICE, amount: 10, reason: "song_generation" };

    const viaAuth = makeRes();
    await authHandler({ method: "POST", headers, body: { action: "db", dbAction: "spendCreditsByEmail", payload } } as any, viaAuth);
    const viaDb = makeRes();
    await dbHandler({ method: "POST", headers, body: { action: "spendCreditsByEmail", payload } } as any, viaDb);

    expect([viaAuth.statusCode, viaDb.statusCode]).toEqual([400, 400]);
    expect(h.convex.profile(ALICE).credits).toBe(25);
  });
});

describe("one charge can't unlock extra work", () => {
  it("covers a single retry of the same request, then stops", async () => {
    h.convex.addUser(ALICE, { credits: 100 });
    expect((await song(KEY, { stream: true })).statusCode).toBe(200);
    expect((await song(KEY)).statusCode).toBe(200);
    for (let i = 0; i < 3; i++) {
      const res = await song(KEY);
      expect(res.statusCode).toBe(409);
      expect(res.body.code).toBe("generation_key_used");
    }
    expect(h.convex.profile(ALICE).credits).toBe(90);
  });

  it("a burst of requests on one charge gets the original and one retry", async () => {
    h.convex.addUser(ALICE, { credits: 100 });
    const codes = (await Promise.all(Array.from({ length: 6 }, () => song(KEY)))).map((r) => r.statusCode);
    expect(codes.filter((c) => c === 200)).toHaveLength(2);
    expect(codes.filter((c) => c === 409)).toHaveLength(4);
  });

  it("a 1-credit edit can't pay for a song", async () => {
    h.convex.addUser(ALICE, { credits: 100 });
    await edit(KEY);
    expect((await song(KEY)).statusCode).toBe(409);
    expect(h.convex.profile(ALICE).credits).toBe(99);
  });

  it("a song can't pay for an import at the same price", async () => {
    h.convex.addUser(ALICE, { credits: 100 });
    await song(KEY);
    const res = await ai("structureImportedSong", { rawText: "la la", inputs: {}, generationKey: KEY });
    expect(res.statusCode).toBe(409);
  });

  it("someone else's charge can't be used", async () => {
    h.convex.addUser(ALICE, { credits: 100 });
    h.convex.addUser("bob@example.com", { credits: 100 });
    await song(KEY);
    expect((await song(KEY, {}, "bob@example.com")).statusCode).toBe(409);
    expect(h.convex.profile("bob@example.com").credits).toBe(100);
  });

  it("an old charge has expired", async () => {
    h.convex.addUser(ALICE, { credits: 100 });
    await song(KEY);
    h.convex.rows("spentKeys")[0].createdAt -= 16 * 60_000;
    expect((await song(KEY)).statusCode).toBe(409);
  });
});

describe("failed work is refunded exactly once", () => {
  it("returns the credits, and a retry with the same key pays again", async () => {
    h.convex.addUser(ALICE);
    h.model = [fail];
    expect((await edit(KEY)).statusCode).toBeGreaterThanOrEqual(500);
    expect(h.convex.profile(ALICE).credits).toBe(25);
    h.model = [ok];
    expect((await edit(KEY)).statusCode).toBe(200);
    expect(h.convex.profile(ALICE).credits).toBe(24);
  });

  it("purchased credits come back as purchased credits", async () => {
    h.convex.addUser(ALICE, { credits: 4, packCredits: 50 });
    h.model = [fail];
    await song(KEY, { stream: true });
    expect(h.convex.profile(ALICE)).toMatchObject({ credits: 4, packCredits: 50 });
  });

  it("a failed first try doesn't make a successful retry free", async () => {
    h.convex.addUser(ALICE);
    let failFirst!: () => void;
    const held = new Promise<void>((r) => (failFirst = r));
    // The first request hangs in the model, then fails after the retry delivered.
    h.model = [async () => { await held; h.model = [fail]; return fail(); }, ok];
    const first = song(KEY);
    await new Promise((r) => setTimeout(r, 20));
    expect((await song(KEY)).statusCode).toBe(200);
    failFirst();
    expect((await first).statusCode).toBeGreaterThanOrEqual(400);
    expect(h.convex.profile(ALICE).credits).toBe(15);
  });

  it("refunds when the first try and its retry both fail", async () => {
    h.convex.addUser(ALICE);
    let failFirst!: () => void;
    const held = new Promise<void>((r) => (failFirst = r));
    h.model = [async () => { await held; return fail(); }, fail];
    const first = song(KEY);
    await new Promise((r) => setTimeout(r, 20));
    await song(KEY);
    failFirst();
    await first;
    expect(h.convex.profile(ALICE).credits).toBe(25);
  });
});

describe("avatar", () => {
  const save = async () => {
    const headers = { authorization: `Bearer ${mintSessionToken({ email: ALICE, secret: SECRET })}` };
    const res = makeRes();
    await authHandler(
      { method: "POST", headers, body: { action: "db", dbAction: "upsertUserProfileByEmail", payload: { display_name: "Al", avatar_url: "data:image/jpeg;base64,xx" } } } as any,
      res
    );
    return res.body.data;
  };

  it.each(["public", "skool"])("costs a %s account 100 once, and reports the full balance", async (tier) => {
    h.convex.addUser(ALICE, { tier, credits: 25, packCredits: 250 });
    expect(await save()).toMatchObject({ avatarCharged: true, credits: 0, pack_credits: 175, credits_total: 175 });
    expect(await save()).toMatchObject({ avatarCharged: false, credits_total: 175 });
  });

  it("a member without 100 credits keeps their credits and saves the rest of the profile", async () => {
    h.convex.addUser(ALICE, { tier: "skool", credits: 25 });
    expect(await save()).toMatchObject({ avatarCharged: false, avatarRejected: true, credits_total: 25 });
    expect(h.convex.profile(ALICE).avatarUrl).toBeUndefined();
    expect(h.convex.profile(ALICE).displayName).toBe("Al");
  });

  it("a member who already has a picture can change it for free", async () => {
    h.convex.addUser(ALICE, { tier: "skool", credits: 25, avatarUrl: "data:image/jpeg;base64,old" });
    expect(await save()).toMatchObject({ avatarCharged: false, avatarRejected: false, credits_total: 25 });
    expect(h.convex.profile(ALICE).avatarUrl).toBe("data:image/jpeg;base64,xx");
  });
});
