import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askOpenAI, chatRequest, DRAFT_TIME_LIMIT_MS, SONG_MODEL, streamOpenAI, thinksFirst, writerModel } from "../server/models";

const ask = [{ role: "system" as const, content: "s" }, { role: "user" as const, content: "u" }];
const answer = (content: string, finish_reason = "stop") => ({ choices: [{ message: { content }, finish_reason }] });
const failure = (status: number, code: string, message = code) => Object.assign(new Error(message), { status, code });

/** A stand-in for OpenAI that keeps the published rules: `gone` models do not exist, and
 * models that think first refuse the old settings. */
function fakeOpenAI(gone: string[] = [], reply: any = answer("a song"), refuseEffort = false) {
  const sent: any[] = [];
  const create = async (body: any) => {
    sent.push(body);
    if (gone.includes(body.model)) throw failure(404, "model_not_found");
    if (thinksFirst(body.model)) {
      for (const p of ["temperature", "max_tokens"]) if (p in body) throw failure(400, "unsupported_parameter", `Unsupported parameter: '${p}'`);
      if (refuseEffort && body.reasoning_effort) throw failure(400, "unsupported_value", "Unsupported value: reasoning_effort");
    }
    return body.stream ? (async function* () { yield { choices: [{ delta: { content: "a song" } }] }; })() : reply;
  };
  return { sent, client: { chat: { completions: { create } } } as any };
}

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => { log = vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { log.mockRestore(); delete process.env.OPENAI_TEXT_MODEL; });

describe("settings per model", () => {
  it("keeps today's GPT-4.1 requests exactly as they were", () => {
    expect(chatRequest("gpt-4.1", "write", ask)).toEqual({ model: "gpt-4.1", messages: ask, max_tokens: 4096, temperature: 0.8 });
    expect(chatRequest("gpt-4.1", "plan", ask)).toMatchObject({ max_tokens: 2048, temperature: 0.2 });
    expect(chatRequest("gpt-4.1", "edit", ask)).toMatchObject({ max_tokens: 2048, temperature: 0.7 });
    expect(chatRequest("gpt-4.1", "helper", ask)).not.toHaveProperty("temperature");
  });

  it.each(["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra", "gpt-5.2"])("sends %s nothing it refuses", (model) => {
    for (const job of ["write", "plan", "edit", "helper"] as const) {
      const body: any = chatRequest(model, job, ask);
      expect(body).not.toHaveProperty("temperature");
      expect(body).not.toHaveProperty("max_tokens");
      expect(body.max_completion_tokens).toBeGreaterThanOrEqual(25000);
      expect(body.reasoning_effort).toBe("low"); // more thinking runs past the time limit
      expect(body.messages.map((m: any) => m.role)).toEqual(["developer", "user"]);
    }
  });

  it("keeps the replacement quick enough for the app to wait for it", () => {
    expect((chatRequest(SONG_MODEL, "write", ask) as any).reasoning_effort).toBe("low");
    expect(DRAFT_TIME_LIMIT_MS).toBeLessThan(120_000); // the website gives up at two minutes
  });

  it("reads the writer from OPENAI_TEXT_MODEL and ignores stray spaces", () => {
    expect(writerModel()).toBe("gpt-6.2-sol");
    process.env.OPENAI_TEXT_MODEL = " gpt-6.1-terra \n";
    expect(writerModel()).toBe("gpt-6.1-terra");
    process.env.OPENAI_TEXT_MODEL = "  ";
    expect(writerModel()).toBe("gpt-6.2-sol");
  });
});

describe("when OpenAI says no", () => {
  it("moves to the replacement, with the new settings, the day GPT-4.1 is switched off", async () => {
    const { sent, client } = fakeOpenAI(["gpt-4.1"]);
    expect(await askOpenAI(client, "gpt-4.1", "write", ask)).toBe("a song");
    expect(sent.map((b) => b.model)).toEqual(["gpt-4.1", SONG_MODEL]);
    expect(sent[1]).not.toHaveProperty("temperature");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("gpt-4.1 is not available"), expect.anything());
  });

  it("does the same for songs that are streamed", async () => {
    const { sent, client } = fakeOpenAI(["gpt-4.1"]);
    let text = "";
    for await (const chunk of await streamOpenAI(client, "gpt-4.1", "write", ask)) text += chunk.choices[0].delta.content;
    expect(text).toBe("a song");
    expect(sent[1]).toMatchObject({ model: SONG_MODEL, stream: true });
  });

  it("asks again with only the basics when a setting is refused", async () => {
    const { sent, client } = fakeOpenAI([], answer("a song"), true);
    expect(await askOpenAI(client, "gpt-7", "write", ask)).toBe("a song");
    expect(sent).toHaveLength(2);
    expect(Object.keys(sent[1]).sort()).toEqual(["max_completion_tokens", "messages", "model"]);
  });

  it("does not loop when the replacement is gone too", async () => {
    const { sent, client } = fakeOpenAI(["gpt-4.1", SONG_MODEL]);
    await expect(askOpenAI(client, "gpt-4.1", "write", ask)).rejects.toThrow("model_not_found");
    expect(sent).toHaveLength(2);
  });

  it("leaves other errors to the backup writers", async () => {
    const create = vi.fn(async () => { throw failure(429, "rate_limit_exceeded"); });
    await expect(askOpenAI({ chat: { completions: { create } } } as any, "gpt-4.1", "write", ask)).rejects.toThrow("rate_limit");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("says why an answer was empty", async () => {
    const { client } = fakeOpenAI([], answer("", "length"));
    await expect(askOpenAI(client, "gpt-6.1-terra", "write", ask)).rejects.toThrow("gpt-6.1-terra, length");
  });
});
