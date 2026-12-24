// The one place that decides which OpenAI model the app uses and what settings go with it.
// GPT-4.1 shuts down on 14 January 2027. Its replacements "think" before they answer: they
// refuse `temperature` and `max_tokens`, and their thinking counts toward the answer limit.
// Swapping only the name would make every call fail, so no other file builds these settings.

import type OpenAI from "openai";

export type ModelJob = "write" | "plan" | "edit" | "helper";
type Message = { role: "system" | "user"; content: string };

/** The writer, the line editor, and the stand-in when a model has been switched off. It won the
 * blind test of 24 Dec 2026. OpenAI suggests gpt-6-luna, which came near last. */
export const SONG_MODEL = "gpt-6.2-sol";

export function writerModel(): string {
  // Never default to a nano tier: it writes thin, clichéd lyrics. OPENAI_TEXT_MODEL overrides.
  return (process.env.OPENAI_TEXT_MODEL || "").trim() || SONG_MODEL;
}

/** GPT-4 and older answer straight away and take the old settings. */
export function thinksFirst(model: string): boolean {
  return !/^(ft:)?(gpt-4|gpt-3|chatgpt-4)/i.test(model);
}

/** How long one song draft may take before the next backup is tried. The same for every
 * model, because a GPT-4.1 request can end up at the slower replacement. */
export const DRAFT_TIME_LIMIT_MS = 75_000;

// Room for thinking plus the answer (OpenAI advises at least 25,000). It is a ceiling, not a cost.
const THINKING_ROOM = 25_000;
const OLD_LIMIT: Record<ModelJob, number> = { write: 4096, helper: 4096, plan: 2048, edit: 2048 };
// 0.8 for drafts: 1.0 produced rhyme-forced word salad. Planning wants precision.
const OLD_TEMPERATURE: Partial<Record<ModelJob, number>> = { write: 0.8, plan: 0.2, edit: 0.7 };
// Measured 24 Dec 2026 on the app's own song prompt. At "medium" Luna took 97-142
// seconds a song and Terra up to 76, longer than a customer should wait. "none" is refused
// by some models.
const EFFORT = "low" as const;

export function chatRequest(model: string, job: ModelJob, messages: Message[]) {
  if (!thinksFirst(model)) {
    const temperature = OLD_TEMPERATURE[job];
    return { model, messages, max_tokens: OLD_LIMIT[job], ...(temperature === undefined ? {} : { temperature }) };
  }
  return { ...plainRequest(model, messages), reasoning_effort: EFFORT };
}

/** Only what every current model accepts. */
function plainRequest(model: string, messages: Message[]) {
  return {
    model,
    messages: messages.map((m) => (m.role === "system" ? { ...m, role: "developer" as const } : m)),
    max_completion_tokens: THINKING_ROOM,
  };
}

const isSwitchedOff = (e: any) =>
  e?.code === "model_not_found" || e?.code === "model_deprecated" || e?.status === 404 || e?.status === 410;
const isRefusedSetting = (e: any) =>
  e?.status === 400 && (/^unsupported_/.test(e?.code || "") || /unsupported (parameter|value)/i.test(e?.message || ""));

/** Run one request. If the model refuses a setting, ask again with only the basics; if the
 * model has been switched off, use OpenAI's replacement. Both are logged, never hidden. */
async function withSafetyNet<T>(model: string, job: ModelJob, messages: Message[], send: (body: any) => Promise<T>): Promise<T> {
  const attempt = async (name: string) => {
    try {
      return await send(chatRequest(name, job, messages));
    } catch (e: any) {
      if (!isRefusedSetting(e)) throw e;
      console.error(`[models] ${name} refused a setting, retrying with the basics:`, e?.message);
      return send(plainRequest(name, messages));
    }
  };
  try {
    return await attempt(model);
  } catch (e: any) {
    if (!isSwitchedOff(e) || model === SONG_MODEL) throw e;
    console.error(`[models] ${model} is not available, using ${SONG_MODEL}. Update OPENAI_TEXT_MODEL / ENGINE_MODEL:`, e?.message);
    return attempt(SONG_MODEL);
  }
}

/** One finished answer, or an error that says why there is none. */
export async function askOpenAI(client: OpenAI, model: string, job: ModelJob, messages: Message[]): Promise<string> {
  const response = await withSafetyNet(model, job, messages, (body) => client.chat.completions.create(body));
  const choice = (response as OpenAI.Chat.Completions.ChatCompletion).choices?.[0];
  const text = choice?.message?.content?.trim() || "";
  if (!text) {
    throw Object.assign(new Error(`OpenAI text generation returned no text (${model}, ${choice?.finish_reason || "no reason given"}).`), {
      status: 502,
      code: "openai_no_text",
    });
  }
  return text;
}

/** The same request, delivered as it is written. */
export async function streamOpenAI(
  client: OpenAI,
  model: string,
  job: ModelJob,
  messages: Message[]
): Promise<AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>> {
  return withSafetyNet(model, job, messages, (body) => client.chat.completions.create({ ...body, stream: true }) as any);
}
