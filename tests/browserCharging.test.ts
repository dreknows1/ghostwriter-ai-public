import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ calls: [] as any[], respond: (_body: any): Response => new Response() }));
vi.mock("../services/authService", () => ({
  authorizedFetch: async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    h.calls.push(body);
    return h.respond(body);
  },
}));

import { editSong, generateSong } from "../services/geminiService";

const json = (o: any, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const drain = async (g: AsyncGenerator<string>) => { let last = ""; for await (const c of g) last = c; return last; };

beforeEach(() => { h.calls.length = 0; });

describe("the browser gives each song one charge id", () => {
  it("reuses it when a dropped stream falls back to the classic request", async () => {
    h.respond = (b) => (b.payload.stream ? json({}, 502) : json({ text: "a song" }));
    expect(await drain(generateSong({} as any, "a@example.com"))).toBe("a song");
    expect(h.calls).toHaveLength(2);
    expect(h.calls[0].payload.generationKey).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(h.calls[1].payload.generationKey).toBe(h.calls[0].payload.generationKey);
  });

  it("uses a new one for the next request", async () => {
    h.respond = () => json({ text: "x" });
    await drain(editSong("song", "shorter", "a@example.com"));
    await drain(editSong("song", "shorter", "a@example.com"));
    expect(h.calls[0].payload.generationKey).not.toBe(h.calls[1].payload.generationKey);
  });

  it("doesn't ask again when the server says there are no credits", async () => {
    h.respond = () => json({ error: "You're out of credits." }, 402);
    await expect(drain(generateSong({} as any, "a@example.com"))).rejects.toThrow("out of credits");
    expect(h.calls).toHaveLength(1);
  });
});
