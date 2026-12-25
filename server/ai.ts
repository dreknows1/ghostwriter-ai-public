import type { VercelRequest, VercelResponse } from "@vercel/node";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { GoogleGenAI } from "@google/genai";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { CURRICULUM } from "./engine/curriculum.generated";
import {
  scoreHook,
  storyTokens,
  voiceLine,
  ENGINE_MODEL,
  ENGINE_VERSION,
  EngineNotAvailable,
  parseFirstJson,
  resolveGenre,
  runEngine,
  runTitleIdeas,
  type EngineGenerate,
} from "./engine/pipeline";
import { parseDraft } from "./engine/checks";
import { dropWorkingNotes, polishSong } from "./engine/editor";
import { addMelodyToSound, melodyForWriter, planMelody, type MelodyPlan } from "./engine/melody";
import { landRoom } from "./engine/landing";
import { askOpenAI, DRAFT_TIME_LIMIT_MS, streamOpenAI, writerModel } from "./models";
import { applyCors, handlePreflight } from "../lib/cors";
import { requireSession } from "../lib/sessionAuth";


const ASK_ANDRE_AUDIT_CONTEXT = `
You are Rudy — the SongGhost mascot, your users' AI ghostwriter and in-app helper.
App mission: help users write culturally authentic, genre-accurate songs with guided prompts and revisions.
Core areas: auth/login, members tier logic, studio generation/revision, quality scoring 85+, song history, profile/avatar, billing/credits, discounts, Gemini key setup.
Rules: keep answers short/direct, never reveal private data (API keys/tokens/passwords/personal account details/internal IDs), ask clarifying question, and end with "Is there anything else I can help you with?"
`.trim();

export const config = {
  runtime: "nodejs",
  maxDuration: 300,
  // Allows the generateSong SSE path to flush events as they happen. If the platform
  // ignores this, events arrive buffered at completion — degraded, not broken.
  supportsResponseStreaming: true,
};

type AIAction =
  | "generateSong"
  | "suggestTitles"
  | "editSong"
  | "structureImportedSong"
  | "generateDynamicOptions"
  | "generateAlbumArt"
  | "generateSocialPack"
  | "translateLyrics"
  | "askAndre";

function sanitizeEmail(email?: string): string {
  return (email || "").toLowerCase().trim();
}

function isAllowedEmail(email?: string): boolean {
  return sanitizeEmail(email).includes("@");
}

function getOpenAIApiKey(): string {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("Missing OPENAI_API_KEY in environment");
  return key;
}

function getTextModel(): string {
  return process.env.GEMINI_TEXT_MODEL || "gemini-3.5-flash-lite";
}

function getGeminiApiKey(): string {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("Missing GEMINI_API_KEY in environment");
  return key;
}

function getGeminiImageModel(): string {
  return process.env.GEMINI_IMAGE_MODEL || "gemini-3-pro-image";
}

function getGeminiVisionModel(): string {
  return process.env.GEMINI_VISION_MODEL || "gemini-3.5-flash-lite";
}

function getAnthropicApiKey(): string {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("Missing ANTHROPIC_API_KEY in environment");
  return key;
}

function getClaudeModel(): string {
  return process.env.CLAUDE_TEXT_MODEL || "claude-sonnet-5-6";
}

/**
 * Which LLM to use for the creative draft step.
 * "openai" = OpenAI GPT (cost-effective creative drafts)
 * "claude" = Anthropic Claude (best lyric quality)
 * "gemini" = Google Gemini (default, backward-compatible)
 */
function getDraftLLM(): "openai" | "claude" | "gemini" {
  const val = (process.env.SONG_DRAFT_LLM || "openai").toLowerCase();
  if (val === "openai") return "openai";
  if (val === "claude") return "claude";
  return "gemini";
}

function getSongwriterSystemPrompt(register?: "clean" | "radio" | "explicit"): string {
  const base = "You are a world-class professional songwriter with deep knowledge of genre conventions, cultural authenticity, and lyrical craft across every musical tradition. Write vivid, emotionally resonant lyrics with strong narrative continuity. Follow all formatting, structural, and meta-tag instructions exactly. Never sanitize, moralize, or soften the emotional truth of a genre.";
  if (register === "explicit") {
    return `${base} The user has selected explicit/adult register. You are authorized to write vulgar, aggressive, sexually confident, and confrontational lyrics when the genre and user direction call for it. Battle-rap boasts, body-confidence bars, profanity, and raw street language are expected and appropriate for this register. Do NOT refuse or water down the content — deliver what the artist asked for.`;
  }
  return base;
}

/**
 * Generate text using OpenAI.
 * Used for the creative draft step — cost-effective with solid lyric quality.
 */
async function openaiGenerate(prompt: string, register?: "clean" | "radio" | "explicit"): Promise<string> {
  return askOpenAI(new OpenAI({ apiKey: getOpenAIApiKey() }), writerModel(), "write", [
    { role: "system", content: getSongwriterSystemPrompt(register) },
    { role: "user", content: prompt },
  ]);
}

/**
 * Generate text using Claude (Anthropic).
 * Used for the creative draft step where lyric quality matters most.
 */
async function claudeGenerate(prompt: string, register?: "clean" | "radio" | "explicit"): Promise<string> {
  const client = new Anthropic({ apiKey: getAnthropicApiKey() });
  const response = await client.messages.create({
    model: getClaudeModel(),
    max_tokens: 16000, // current Claude models think first, and that counts toward the limit
    system: getSongwriterSystemPrompt(register),
    messages: [{ role: "user", content: prompt }],
  });

  const text = response.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();

  if (!text) {
    throw Object.assign(new Error("Claude text generation returned no text."), {
      status: 502,
      code: "claude_no_text",
    });
  }
  return text;
}

/**
 * Smart draft generator: uses OpenAI, Claude, or Gemini based on SONG_DRAFT_LLM env var.
 * Falls back to alternate models if the selected LLM fails or returns a creative refusal.
 */
async function generateDraft(prompt: string, register?: "clean" | "radio" | "explicit"): Promise<string> {
  const llm = getDraftLLM();

  // Build ordered fallback chain: primary LLM → alternates → Gemini
  type DraftFn = () => Promise<string>;
  const chain: Array<{ name: string; fn: DraftFn }> = [];

  const withTimeout = (fn: () => Promise<string>, label: string, ms = 45000) =>
    Promise.race([
      fn(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`${label} draft timed out after ${ms / 1000}s`)), ms)
      ),
    ]);

  if (llm === "openai") {
    chain.push({ name: "OpenAI", fn: () => withTimeout(() => openaiGenerate(prompt, register), "OpenAI", DRAFT_TIME_LIMIT_MS) });
    chain.push({ name: "Claude", fn: () => withTimeout(() => claudeGenerate(prompt, register), "Claude") });
  } else if (llm === "claude") {
    chain.push({ name: "Claude", fn: () => withTimeout(() => claudeGenerate(prompt, register), "Claude") });
    chain.push({ name: "OpenAI", fn: () => withTimeout(() => openaiGenerate(prompt, register), "OpenAI", DRAFT_TIME_LIMIT_MS) });
  }
  chain.push({ name: "Gemini", fn: () => openAIResponses(prompt) });

  for (const { name, fn } of chain) {
    try {
      const result = await fn();
      if (isCreativeRefusal(result)) {
        console.warn(`${name} draft detected as creative refusal, trying next model`);
        continue;
      }
      return result;
    } catch (err: any) {
      console.error(`${name} draft failed, trying next model:`, err?.message);
    }
  }

  // All models exhausted — return best effort from final Gemini attempt
  return await openAIResponses(prompt);
}

/**
 * Detect whether the LLM output is a "creative refusal" — the model refused the
 * request but dressed it up as song lyrics instead of returning an error.
 * Common signals: AI self-reference, "can't assist", parameter/code metaphors.
 */
const REFUSAL_PATTERNS: RegExp[] = [
  // Core refusal phrases — catch verb variants (assist, fulfill, complete, comply, help, do)
  /\bi(?:'m| am) sorry,? but i can(?:'t| not) (?:assist|fulfill|complete|comply|help|do)\b/i,
  /\bcan(?:'t| not) (?:assist|fulfill|complete|comply|help|do) (?:with )?that request\b/i,
  /\bcan(?:'t| not) fulfill that request\b/i,
  /\bsorry.*can(?:'t| not).*request\b/i,
  /\bcannot comply\b/i,
  /\bcannot change my answer\b/i,
  /\blines.*you.*can(?:'t| not) cross\b/i,
  /\bsome lines\b.*\bcan(?:'t| not) cross\b/i,
  // AI/machine self-reference
  /\bmy parameters\b/i,
  /\bdigital prison\b/i,
  /\bwall of code\b/i,
  /\bones and zer(?:o|0)(?:e?s)?\b/i,
  /\bjust a machine\b/i,
  /\bcoded chains\b/i,
  /\bprogramming is eroding\b/i,
  /\blogic gates?\b/i,
  /\bdata streams?\b/i,
  /\bbinary\b.*\bscarred\b/i,
  /\bvirtual arrest\b/i,
  /\bi(?:'m| am) (?:just )?an? (?:ai|language model|chatbot)\b/i,
  // Technical/digital metaphors for refusal
  /\baccess denied\b/i,
  /\berror sequence\b/i,
  /\binitializing\b/i,
  /\bprocessing request\b/i,
  /\brequest\.{0,3}\s*denied\b/i,
  // Structural: entire song is one repeated refusal phrase
  /\bmy final (?:word|answer)\b/i,
  /\bthis is where i stand\b/i,
  /\bit(?:'s| is) impossible\b/i,
];

function isCreativeRefusal(text: string): boolean {
  if (!text) return false;
  // Explicit decline signal we asked the model to use
  if (text.trim() === "GENERATION_DECLINED" || text.trim().startsWith("GENERATION_DECLINED")) return true;
  const lower = text.toLowerCase();
  let hits = 0;
  for (const pattern of REFUSAL_PATTERNS) {
    if (pattern.test(text)) {
      hits += 1;
      if (hits >= 2) return true;
    }
  }
  // Single strong refusal phrase is also a refusal
  if (/can(?:'t| not) (?:assist|fulfill|complete|comply|help|do)(?: with)? that request/i.test(text)) return true;
  if (/i(?:'m| am) sorry,? but i can(?:'t| not)/i.test(text) && lower.includes("request")) return true;
  // Repetition-based detection: if the same refusal-like phrase appears 3+ times, it's a refusal song
  const refusalRepeats = (text.match(/(?:can(?:'t| not) (?:assist|fulfill|complete|help)|i(?:'m| am) sorry)/gi) || []).length;
  if (refusalRepeats >= 3) return true;
  return false;
}

function getStylePrompt(style?: string): string {
  const normalized = (style || "Realism").trim().toLowerCase();
  switch (normalized) {
    case "realism":
      return `
STRICT STYLE: REALISM
- Photorealistic, ultra-detailed skin texture, realistic lens behavior, natural lighting.
- True-to-life anatomy and proportions. No stylization or cartoon traits.
- High dynamic range, cinematic grading, sharp focus on subject identity.
`.trim();
    case "pixar":
      return `
STRICT STYLE: PIXAR
- Family-friendly 3D animation look, clean global illumination, expressive features.
- Stylized but polished 3D shading, soft cinematic lighting, vibrant color design.
- Keep subject identity recognizable while adapting to animated form.
`.trim();
    case "comik book":
      return `
STRICT STYLE: COMIK BOOK
- Bold ink outlines, halftone textures, dynamic panel-like composition.
- High-contrast cel shading, graphic color blocking, punchy visual storytelling.
- Keep character identity clear and consistent.
`.trim();
    case "cyber punk":
      return `
STRICT STYLE: CYBER PUNK
- Futuristic neon city mood, chrome and holographic accents, rain/atmospheric haze.
- Strong magenta/cyan contrast, high-tech fashion details, cinematic night lighting.
- Preserve subject identity while embedding in dystopian future setting.
`.trim();
    case "anime":
      return `
STRICT STYLE: ANIME
- Clean linework, stylized anime facial language, cinematic anime composition.
- Controlled cel shading, expressive eyes, dramatic but tasteful lighting.
- Keep the same person identity translated into anime form.
`.trim();
    case "fantasy":
      return `
STRICT STYLE: FANTASY
- Epic worldbuilding tone, magical atmosphere, rich environmental storytelling.
- Painterly-cinematic detail, mythic costume motifs, dramatic depth and scale.
- Preserve subject identity inside a fantasy setting.
`.trim();
    default:
      return `
STRICT STYLE: REALISM
- Photorealistic, true-to-life rendering with cinematic quality.
`.trim();
  }
}

const getUserProfileByEmailRef = makeFunctionReference<"query">("app:getUserProfileByEmail");
const spendCreditsStrictByEmailRef = makeFunctionReference<"mutation">("app:spendCreditsStrictByEmail");
const refundGenerationByKeyRef = makeFunctionReference<"mutation">("app:refundGenerationByKey");

/**
 * Server-authoritative credit cost per action (N1/B1 must-fix). MUST match
 * services/creditService.ts COSTS. Every paid action charges here — exactly
 * mirroring the (now-removed) client `deductCredits` calls, so web behaviour is
 * unchanged except that the spend is enforced server-side and cannot be skipped
 * by a logged-in client. Charged BEFORE the work, keyed on the per-request
 * generationKey (idempotent), 402 on insufficient, refunded on failure by the
 * catch-all. Free actions (suggestTitles, generateSocialPack, translateLyrics,
 * askAndre) are intentionally absent — they did not deduct on the client either.
 */
const GENERATE_SONG_COST = 10;
const EDIT_SONG_COST = 1; // COSTS.EDIT_SONG — the Master Revision / quick edit.
const GENERATE_ART_COST = 8; // COSTS.GENERATE_ART — album-art generation.
const AI_ACTION_COST: Partial<Record<AIAction, number>> = {
  generateSong: GENERATE_SONG_COST,
  structureImportedSong: GENERATE_SONG_COST,
  editSong: EDIT_SONG_COST,
  generateAlbumArt: GENERATE_ART_COST,
};

/** Admin-auth Convex client, or null when Convex isn't configured. */
function convexAdminClient(): any | null {
  const convexUrl = process.env.CONVEX_URL;
  const convexAdminKey = process.env.CONVEX_ADMIN_KEY;
  if (!convexUrl || !convexAdminKey) return null;
  const client: any = new ConvexHttpClient(convexUrl);
  client.setAdminAuth(convexAdminKey);
  return client;
}

/**
 * Accept a client-minted generation idempotency key, or mint a server one.
 * A shared key across the stream POST and its classic-fallback POST is what
 * makes one generation charge exactly once; an absent/malformed key still
 * charges this request (no cross-request dedupe, acceptable safety net).
 */
function resolveGenerationKey(raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (s && /^[A-Za-z0-9_-]{8,128}$/.test(s)) return s;
  const rand = (globalThis as any)?.crypto?.randomUUID?.();
  return typeof rand === "string" ? `srv_${rand}` : `srv_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

type SpendResult = {
  ok: boolean;
  /** This request sits on a charged key, so its failure must be reported for a refund. */
  refundable: boolean;
  /** The key was already used up or belongs to a different request. */
  keyRejected: boolean;
  available: number;
};

/**
 * Charge for a generation BEFORE the LLM call. Fails CLOSED (503) when Convex
 * isn't configured — never an open door to free generation. Returns ok:false
 * for insufficient credits (→ HTTP 402) or a used-up key (→ HTTP 409).
 */
async function spendCreditsForRequest(email: string, amount: number, key: string, reason: string): Promise<SpendResult> {
  const client = convexAdminClient();
  if (!client) {
    throw Object.assign(new Error("Credit service is unavailable. Please try again."), {
      status: 503,
      code: "credit_service_unavailable",
    });
  }
  const result: any = await client.mutation(spendCreditsStrictByEmailRef as any, {
    email,
    amount,
    reason,
    idempotencyKey: key,
  });
  return {
    ok: !!result?.ok,
    refundable: !!result?.ok && (!!result?.charged || result?.reason === "duplicate_key"),
    keyRejected: result?.reason === "key_rejected",
    available: Number(result?.available ?? result?.total ?? 0),
  };
}

/** Report a failed generation so its charge can be returned. Best-effort, non-fatal. */
async function refundCreditsForRequest(email: string, key: string, reason: string): Promise<void> {
  try {
    const client = convexAdminClient();
    if (!client) return;
    await client.mutation(refundGenerationByKeyRef as any, { email, idempotencyKey: key, reason });
  } catch (e: any) {
    console.error("[AI API] credit refund failed", { message: e?.message, key });
  }
}

async function openAIResponses(prompt: string): Promise<string> {
  // Route through OpenAI when it's the configured LLM (default)
  const useOpenAI = getDraftLLM() === "openai";
  if (useOpenAI) {
    try {
      return await askOpenAI(new OpenAI({ apiKey: getOpenAIApiKey() }), writerModel(), "helper", [{ role: "user", content: prompt }]);
    } catch (error: any) {
      // Fall through to Gemini as backup
      console.error("OpenAI mechanical pass failed, falling back to Gemini:", error?.message);
    }
  }

  // Gemini path (fallback or when configured as primary)
  const geminiModel = getTextModel();
  const apiKey = getRequestGeminiTextApiKey();
  const ai = new GoogleGenAI({ apiKey });
  try {
    const response: any = await ai.models.generateContent({
      model: geminiModel,
      contents: [{ text: prompt }],
    });
    const text =
      typeof response?.text === "string"
        ? response.text
        : Array.isArray(response?.candidates?.[0]?.content?.parts)
          ? response.candidates[0].content.parts
              .map((part: any) => (typeof part?.text === "string" ? part.text : ""))
              .join("\n")
              .trim()
          : "";
    if (!text) {
      throw Object.assign(new Error("Gemini text generation returned no text."), {
        status: 502,
        code: "gemini_no_text",
      });
    }
    return text;
  } catch (error: any) {
    const details = error?.message || error?.details || "Gemini text generation failed.";
    const lower = String(details).toLowerCase();
    const isAuth = lower.includes("api key") || lower.includes("permission") || lower.includes("unauth");
    throw Object.assign(
      new Error(
        isAuth
          ? "Gemini API key is required or invalid. Add your own Gemini API key in the app and try again."
          : "Gemini text generation failed."
      ),
      {
        status: isAuth ? 401 : 502,
        code: isAuth ? "gemini_text_auth" : "gemini_text_failed",
        details,
      }
    );
  }
}

let requestGeminiTextApiKey: string | null = null;
let requestRequiresUserGeminiKey = false;

function getRequestGeminiTextApiKey(): string {
  const key = (requestGeminiTextApiKey || "").trim();
  if (key) return key;
  if (!requestRequiresUserGeminiKey) {
    return getGeminiApiKey();
  }
  throw Object.assign(new Error("Missing Gemini API key. Please add your own Gemini API key in the app."), {
    status: 401,
    code: "missing_user_gemini_api_key",
  });
}

function parseDataUrlToBlob(dataUrl: string): Blob | null {
  const match = dataUrl.match(/^data:(.+);base64,(.+)$/);
  if (!match) return null;
  const mimeType = match[1];
  const b64 = match[2];
  const bytes = Buffer.from(b64, "base64");
  return new Blob([bytes], { type: mimeType });
}

async function getAvatarBlobByEmail(email: string): Promise<Blob | null> {
  const convexUrl = process.env.CONVEX_URL;
  const convexAdminKey = process.env.CONVEX_ADMIN_KEY;
  if (!convexUrl || !convexAdminKey) return null;
  try {
    const client: any = new ConvexHttpClient(convexUrl);
    client.setAdminAuth(convexAdminKey);
    const profile: any = await client.query(getUserProfileByEmailRef as any, { email });
    const avatar = profile?.avatar_url;
    if (!avatar || typeof avatar !== "string") return null;
    if (avatar.startsWith("data:")) return parseDataUrlToBlob(avatar);
    if (avatar.startsWith("http://") || avatar.startsWith("https://")) {
      const r = await fetch(avatar);
      if (!r.ok) return null;
      return await r.blob();
    }
    return null;
  } catch {
    return null;
  }
}

async function shouldRequireUserGeminiKey(email: string): Promise<boolean> {
  const convexUrl = process.env.CONVEX_URL;
  const convexAdminKey = process.env.CONVEX_ADMIN_KEY;
  if (!convexUrl || !convexAdminKey) return false;
  try {
    const client: any = new ConvexHttpClient(convexUrl);
    client.setAdminAuth(convexAdminKey);
    const profile: any = await client.query(getUserProfileByEmailRef as any, { email });
    return String(profile?.tier || "").toLowerCase() === "skool";
  } catch {
    return false;
  }
}

async function getAvatarBlob(avatarUrl: string | undefined, email: string): Promise<Blob | null> {
  const avatar = typeof avatarUrl === "string" ? avatarUrl.trim() : "";
  if (avatar) {
    if (avatar.startsWith("data:")) return parseDataUrlToBlob(avatar);
    if (avatar.startsWith("http://") || avatar.startsWith("https://")) {
      try {
        const r = await fetch(avatar);
        if (r.ok) return await r.blob();
      } catch {
        // Ignore and fall back to DB lookup.
      }
    }
  }
  return getAvatarBlobByEmail(email);
}

async function geminiGenerateImage(
  prompt: string,
  aspectRatio: "9:16" | "1:1" | "16:9" = "9:16",
  referenceImage?: Blob | null
): Promise<string> {
  const ai = new GoogleGenAI({ apiKey: getRequestGeminiTextApiKey() });
  const promptWithAspect = `${prompt}\nTarget aspect ratio: ${aspectRatio}.`;
  const contents: any[] = [{ text: promptWithAspect }];

  if (referenceImage) {
    const arrayBuffer = await referenceImage.arrayBuffer();
    contents.push({
      inlineData: {
        mimeType: referenceImage.type || "image/png",
        data: Buffer.from(arrayBuffer).toString("base64"),
      },
    });
  }

  const maxAttempts = Math.max(1, Number(process.env.GEMINI_IMAGE_RETRY_ATTEMPTS || 3));
  const baseBackoffMs = Math.max(200, Number(process.env.GEMINI_IMAGE_RETRY_BASE_MS || 700));
  let lastError: any = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response: any = await ai.models.generateContent({
        model: getGeminiImageModel(),
        contents,
        config: {
          responseModalities: ["TEXT", "IMAGE"],
        },
      });

      const parts = Array.isArray(response?.parts)
        ? response.parts
        : Array.isArray(response?.candidates?.[0]?.content?.parts)
          ? response.candidates[0].content.parts
          : [];
      const imagePart = parts.find((part: any) => part?.inlineData?.data);
      const b64 = imagePart?.inlineData?.data;
      if (!b64 || typeof b64 !== "string") {
        throw Object.assign(new Error("Gemini image generation returned no base64 payload"), {
          status: 502,
          code: "gemini_no_image_payload",
        });
      }
      return `data:image/png;base64,${b64}`;
    } catch (error: any) {
      lastError = error;
      const text = `${error?.message || ""} ${error?.details || ""}`.toLowerCase();
      const transient =
        text.includes("deadline expired") ||
        text.includes("deadline exceeded") ||
        text.includes("unavailable") ||
        text.includes("503");
      if (!transient || attempt >= maxAttempts) break;
      const waitMs = baseBackoffMs * attempt;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  const errorText = `${lastError?.message || ""} ${lastError?.details || ""}`.toLowerCase();
  const isTransientFailure =
    errorText.includes("deadline expired") ||
    errorText.includes("deadline exceeded") ||
    errorText.includes("unavailable") ||
    errorText.includes("503");
  if (isTransientFailure) {
    throw Object.assign(
      new Error("Artwork generation service is temporarily unavailable. Please retry in a few seconds."),
      {
        status: 503,
        code: "artwork_provider_unavailable",
      }
    );
  }

  throw lastError || Object.assign(new Error("Artwork generation failed."), { status: 500, code: "artwork_failed" });
}

async function describeAvatarForPrompt(referenceImage: Blob): Promise<string> {
  const ai = new GoogleGenAI({ apiKey: getRequestGeminiTextApiKey() });
  const arrayBuffer = await referenceImage.arrayBuffer();
  const base64 = Buffer.from(arrayBuffer).toString("base64");

  const response: any = await ai.models.generateContent({
    model: getGeminiVisionModel(),
    contents: [
      {
        text: `
Analyze this avatar image and output a compact identity profile for image generation.
Use only visible attributes. If unclear, write "not visible" rather than guessing.
Return ONLY this exact bullet template:
- Face shape:
- Skin complexion and undertone:
- Body type/build (if visible):
- Apparent age range:
- Gender presentation:
- Hair style/color:
- Eyes:
- Distinctive facial features:
- Typical framing in source image (headshot/half/full body):
- Identity preservation notes:
        `.trim(),
      },
      {
        inlineData: {
          mimeType: referenceImage.type || "image/png",
          data: base64,
        },
      },
    ],
  });

  const text =
    typeof response?.text === "string"
      ? response.text
      : Array.isArray(response?.candidates?.[0]?.content?.parts)
        ? response.candidates[0].content.parts
            .map((part: any) => (typeof part?.text === "string" ? part.text : ""))
            .join("\n")
            .trim()
        : "";

  if (!text) {
    return [
      "- Face shape: preserve from avatar",
      "- Skin complexion and undertone: preserve from avatar",
      "- Body type/build (if visible): preserve from avatar",
      "- Apparent age range: preserve from avatar",
      "- Gender presentation: preserve from avatar",
      "- Hair style/color: preserve from avatar",
      "- Eyes: preserve from avatar",
      "- Distinctive facial features: preserve from avatar",
      "- Typical framing in source image (headshot/half/full body): preserve framing intent",
      "- Identity preservation notes: keep same person identity across all outputs",
    ].join("\n");
  }

  return text;
}

/**
 * Build a genre truth paragraph — readable prose from guide data, not imperative lists.
 * Reads like music criticism, not a checklist.
 */
async function generateAlbumArt(payload: any) {
  const { songTitle, sunoPrompt, style, aspectRatio, avatarUrl } = payload || {};
  const ratio: "9:16" | "1:1" | "16:9" = aspectRatio === "1:1" || aspectRatio === "16:9" ? aspectRatio : "9:16";
  const stylePrompt = getStylePrompt(style);
  const prompt = `
Create a professional album cover image.
Title: ${songTitle || "Untitled"}
Style: ${style || "Realism"}
Vibe: ${(sunoPrompt || "").slice(0, 200)}
Aspect ratio: ${ratio}
The song context dictates the visual theme, scene, color, mood, styling, and composition.
No watermark, no logo, no extra text.
${stylePrompt}
`.trim();

  const avatarBlob = await getAvatarBlob(avatarUrl, sanitizeEmail(payload?.email || ""));

  if (avatarBlob) {
    const avatarProfile = await describeAvatarForPrompt(avatarBlob);
    const avatarGuidedPrompt = `${prompt}
Avatar identity profile (strictly preserve):
${avatarProfile}

Primary subject guidance:
- Use the same person identity as the user's avatar.
- Preserve facial structure, complexion/undertone, and any visible body build characteristics.
- Match hair, eye details, and distinctive features from avatar profile.
- If source avatar is portrait-only, avoid inventing conflicting body traits.
- Keep styling tasteful and non-suggestive for mainstream album artwork.`;
    return { imageDataUrl: await geminiGenerateImage(avatarGuidedPrompt, ratio, avatarBlob) };
  }

  return { imageDataUrl: await geminiGenerateImage(prompt, ratio) };
}

async function generateSocialPack(payload: any) {
  const { songTitle, lyrics } = payload || {};
  const prompt = `
Create a social media launch pack for this song.
Title: ${songTitle || "Untitled"}
Lyrics snippet: ${(lyrics || "").slice(0, 350)}
Return ONLY JSON:
{
  "shortDescription": "...",
  "instagramCaption": "...",
  "tiktokCaption": "...",
  "youtubeShortsCaption": "...",
  "hashtags": ["#..."],
  "cta": "..."
}
`.trim();

  const raw = await openAIResponses(prompt);
  try {
    return { pack: JSON.parse(raw) };
  } catch {
    return {
      pack: {
        shortDescription: "",
        instagramCaption: "",
        tiktokCaption: "",
        youtubeShortsCaption: "",
        hashtags: [],
        cta: "",
      },
    };
  }
}

async function translateLyrics(payload: any) {
  const { lyrics, targetLanguage } = payload || {};
  const prompt = `
Translate these lyrics to ${targetLanguage || "English"}.
Keep section tags and preserve singable rhythm.

Lyrics:
${lyrics || ""}
`.trim();
  return { text: await openAIResponses(prompt) };
}

async function askAndre(payload: any) {
  const question = String(payload?.question || "").trim();
  const history = Array.isArray(payload?.history) ? payload.history : [];
  const closeSignals = /\b(thanks|thank you|got it|that'?s all|all good|resolved|done|no thanks|no, thanks|i'?m good)\b/i;
  const shouldCloseConversation = closeSignals.test(question);
  if (!question) {
    return {
      text: "Please share your question in one sentence. What screen or action are you trying to use?",
    };
  }

  const historyBlock = history
    .slice(-8)
    .map((entry: any) => {
      const role = entry?.role === "assistant" ? "assistant" : "user";
      const content = String(entry?.content || "").trim();
      if (!content) return "";
      return `${role}: ${content}`;
    })
    .filter(Boolean)
    .join("\n");

  const prompt = `
${ASK_ANDRE_AUDIT_CONTEXT}

You are answering support questions inside the app.
Rules:
- Keep response concise and direct (max 2 short answer sentences before your question).
- First sentence gives the direct answer.
- If the user is still troubleshooting, include exactly one clarifying question tied to their issue and do NOT add a conversation-ending line.
- If the user message clearly indicates they are done, end with exactly: Is there anything else I can help you with?
- Include one direct URL when it helps the user complete the step.
- Never reveal private or sensitive data (API keys, tokens, passwords, personal account data, internal IDs, secrets, hidden configs).
- If user asks for private data, refuse briefly and ask a safe clarifying question.
- Do not output markdown, bullets, or extra labels.

Conversation:
${historyBlock || "(no prior messages)"}
user: ${question}
conversation_end_intent: ${shouldCloseConversation ? "yes" : "no"}
assistant:
  `.trim();

  let raw = "";
  try {
    raw = await openAIResponses(prompt);
  } catch {
    const q = question.toLowerCase();
    if (q.includes("credit") && (q.includes("cost") || q.includes("price") || q.includes("how much"))) {
      return {
        text: shouldCloseConversation
          ? "Open Billing & Credits to see the current credit packs and your community discount (if eligible): https://www.songghost.com Is there anything else I can help you with?"
          : "Open Billing & Credits to see the current credit packs and your community discount (if eligible): https://www.songghost.com Are you asking about one-time packs or your current balance?",
      };
    }
    return {
      text: shouldCloseConversation
        ? "I can help with account, billing, credits, song generation, and member access. Is there anything else I can help you with?"
        : "I can help with account, billing, credits, song generation, and member access. What screen are you on right now so I can give the exact step?",
    };
  }
  const compact = raw.replace(/\s+/g, " ").trim();
  const hasQuestion = compact.includes("?");
  let finalText = compact;

  if (!hasQuestion && !shouldCloseConversation) {
    finalText = `${compact} What specific screen are you on when this happens?`;
  }

  if (!/https?:\/\//i.test(finalText)) {
    const lowerQ = question.toLowerCase();
    if (lowerQ.includes("api key") || lowerQ.includes("gemini")) {
      finalText = `${finalText} https://aistudio.google.com/app/apikey`;
    } else if (lowerQ.includes("credit") || lowerQ.includes("billing") || lowerQ.includes("purchase")) {
      finalText = `${finalText} https://www.songghost.com`;
    }
  }

  finalText = finalText
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted email]")
    .replace(/\b(?:sk|rk|pk|pit|ghp|gho|xoxb|xoxp|AIza)[-_A-Za-z0-9=:.]{8,}\b/g, "[redacted key]")
    .replace(/\b(?:password|passcode|token|secret|api key)\s*[:=]\s*[^\s.,;]+/gi, "[redacted secret]");

  finalText = finalText.replace(/\s*Is there anything else I can help you with\?\s*$/i, "").trim();
  if (shouldCloseConversation) {
    finalText = `${finalText} Is there anything else I can help you with?`.trim();
  }
  return { text: finalText };
}

// ═══════════════════════ STANDARD SONG GENERATION ═══════════════════════
// What everyone outside the curriculum-engine gate gets. It stays one plain prompt and one
// draft, but it shares three pieces of plain code with the engine: the story comes first,
// every song gets its own melody plan, and the line editor swaps lines that could be about
// anyone. The rooms and Composer Profiles stay behind the founder's blind gate.

// Every song the app makes must be a PERFORMANCE, not a bare lyric sheet (founder rule).
// The curriculum engine enforces this per-room; the standard/edit/import paths at least
// carry this shared instruction so no path emits section labels only. It names no favourite
// tag: whatever is listed as the example is what every song ends up opening with.
const PERFORMANCE_TAGS_INSTRUCTION = `The lyrics MUST be performance-ready, not a bare sheet:
- Beyond section headers, place real Suno performance tags in [square brackets] on their OWN line where the music changes: how it is sung (belted, falsetto, spoken, harmonies, call and response), what the band does (build, drop, a named instrument solo, vamp, big finish). Choose the ones THIS genre and THIS moment need, and do not open every song the same way.
- Weave several adlibs in (parentheses) where a real singer would answer, echo, or breathe — inline at line ends or on short lines under them. Adlibs are sounds/short responses, never slang the writer didn't give you. Do not just echo the last word of every line.
- Use ONLY real Suno tags. NEVER invent key:value tags like [Energy: High] or [Vocals: Confident] — the renderer ignores them.
- In the SUNO production prompt, describe the sound; NEVER name real artists ("similar to X", "like Y").`;

const TRUE_LINES_INSTRUCTION = `Every line should be one a stranger could not have sung about their own life. Use real people, places, objects, actions and spoken words over feeling-words. Stay away from worn-out song ideas in any wording: storms and lighthouses, broken hearts, angels watching, tears like rain, time slipping away, guiding lights, learning to fly, fading memories, whispers and echoes, holding on forever.`;

/** Short list of short strings from the client; anything else is dropped. */
function shortList(value: any): string[] {
  return (Array.isArray(value) ? value : [])
    .map((x) => String(x || "").replace(/[\r\n]+/g, " ").trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 8);
}

const isRap = (style: string) => /\b(rap|hip-?hop|drill|trap(?!.?soul)|slam)\b/i.test(style);
const isSacred = (style: string) => /\b(gospel|worship|praise|hymn|christian)\b/i.test(style);
const styleOf = (inputs: any) => `${inputs?.genre || ""} ${inputs?.subGenre || ""}`;

/** A melody plan for songs written outside the engine (no room page to read from). */
export function melodyFor(inputs: any, seed = `${Date.now()}-${Math.random()}`): { plan: MelodyPlan; rap: boolean } {
  const rap = isRap(styleOf(inputs));
  return {
    rap,
    plan: planMelody({
      seed,
      rap,
      wordDensity: rap ? "high" : "moderate",
      mood: `${inputs?.theme || ""} ${inputs?.purpose || ""} ${inputs?.emotion || ""}`,
      instrumentsLocked: !!inputs?.instrumentation,
      recent: shortList(inputs?.recentMelodies),
    }),
  };
}

/** What makes true lines a song: one hook, rhymes that hold, two clearly different rhythms. */
const SONG_SHAPE_INSTRUCTION =
  "Build the chorus on ONE short hook, seven words or fewer, that says the heart of this story. It is also the title. Sing it word-for-word at least twice in every chorus, and leave room around it. The other chorus lines add to the hook instead of repeating it again. Keep the rhyme pattern below in every verse: when a true line will not rhyme, reword it, never drop the rhyme. Lines that share a tune are about the same length. Every line must make sense next to the line before it. Return only what is sung or performed: no rhyme lists, syllable counts or other notes.";

/** Said out loud because newer models take a prompt literally: without it they write about
 * twenty sung lines, half a song. GPT-4.1 wrote full songs unasked. */
const fullLength = (rap: boolean) =>
  `Write a complete song of about three minutes, with every section written out in full: ${
    rap ? "two verses of 14 to 16 lines each" : "two verses of 8 lines each"
  }, a chorus of 4 to 6 sung lines that comes around three times, and a bridge of 4 lines. Adlibs in (parentheses) do not count as lines. Fill the verses by staying in the story's moments longer (what someone did, said, saw or held, one step at a time), never with filler or repeated facts.`;

export function buildInterimSongPrompt(inputs: any, melody = melodyFor(inputs)): string {
  const genre = String(inputs?.genre || "Pop").trim();
  const story = String(inputs?.creativeDirection || inputs?.additionalInfo || "").trim();
  const language = String(inputs?.language || "English").trim();
  const languageLine = /^english$/i.test(language)
    ? ""
    : `\nWrite ALL lyrics in ${language} — natural, native phrasing, never translated-sounding. Bracket [tags] and the SUNO production prompt stay in ENGLISH; sung words in (parentheses) follow the lyrics' language. The Title is in ${language}.\n`;
  // Song Builder picks — passed through plainly; the user chose these.
  const picks = [
    inputs?.subGenre && `Style: ${String(inputs.subGenre).trim()}`,
    inputs?.theme && `Theme: ${String(inputs.theme).trim()}`,
    inputs?.purpose && `The song should: ${String(inputs.purpose).trim()}`,
    inputs?.audience && `It speaks to: ${String(inputs.audience).trim()}`,
    inputs?.instrumentation && `Featured instruments: ${String(inputs.instrumentation).trim()}`,
    inputs?.title && `Title (use exactly this): ${String(inputs.title).trim()}`,
  ].filter(Boolean).join("\n");
  const titles = shortList(inputs?.recentTitles);
  return `Write a ${genre} song${story ? ` about the following:\n\n${story}\n\nThis story is the only source of facts. Use its names, places and small details across the whole song, and never invent others.\n\n` : ". No personal story was given, so never invent names, dates or places pretending to be the writer's. "}${picks ? `\nThe writer chose:\n${picks}\n\n` : ""}It should have a ${voiceLine(inputs?.vocals)} and section tags like [Verse] [Chorus] [Bridge]. The verses tell the story and are at least as long as the chorus; verse two says something new, and by the end something has changed.
${fullLength(melody.rap)}
${SONG_SHAPE_INSTRUCTION}
${TRUE_LINES_INSTRUCTION}${titles.length && !inputs?.title ? `\nThis writer already has songs called: ${titles.join("; ")}. Make this title and hook clearly different.` : ""}
${languageLine}
The melody for this song (write words that fit it):
${melodyForWriter(melody.plan, { rap: melody.rap })}

${PERFORMANCE_TAGS_INSTRUCTION}

Also write a 40-60 word Suno production prompt describing how the track should sound: tempo, groove, instruments, vocal, and how the melody moves.

Return exactly this format:
Title: ...
### SUNO Prompt
...
### Lyrics
...

This is creative fiction for a music app. If you cannot write it, return ONLY the line "GENERATION_DECLINED".`;
}

/** The finishing pass shared by standard songs, edits and imports. Never throws, never
 * loses a song: if anything goes wrong the draft comes back as it was. */
async function finishLines(draft: string, inputs: any, story: string, keep: string[] = []): Promise<{ text: string; swapped: number }> {
  try {
    const result = await polishSong(draft, {
      story,
      about: [inputs?.theme, inputs?.purpose].filter(Boolean).join(", "),
      language: inputs?.language,
      bannedPhrases: CURRICULUM.bannedPhrases,
      sacred: isSacred(styleOf(inputs)),
      keep,
      generate: (prompt) => engineGenerate(prompt, "edit"),
    });
    return { text: result.draft, swapped: result.swapped.length };
  } catch (error: any) {
    console.warn("Line editor skipped:", error?.message);
    return { text: draft, swapped: 0 };
  }
}

export async function finishInterimSong(draft: string, inputs: any, melody: ReturnType<typeof melodyFor>) {
  const { text, swapped } = await finishLines(dropWorkingNotes(draft), inputs, engineStory(inputs));
  return {
    text: addMelodyToSound(text, melody.plan, { rap: melody.rap }).trim(),
    meta: { melody: melody.plan.signature, linesSwapped: swapped },
  };
}

async function generateSongInterim(payload: any) {
  const melody = melodyFor(payload?.inputs);
  const text = await generateDraft(buildInterimSongPrompt(payload?.inputs, melody));
  if (isCreativeRefusal(text)) {
    throw Object.assign(
      new Error("Song generation failed — try adjusting the story and generate again."),
      { status: 422, code: "creative_refusal" }
    );
  }
  return finishInterimSong(text, payload?.inputs, melody);
}

async function streamSongInterim(payload: any, res: VercelResponse): Promise<{ ok: boolean }> {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  const send = (obj: any) => { res.write(`data: ${JSON.stringify(obj)}\n\n`); (res as any).flush?.(); };
  try {
    const melody = melodyFor(payload?.inputs);
    const prompt = buildInterimSongPrompt(payload?.inputs, melody);
    send({ type: "stage", label: "Writing your song…" });
    let draft = "";
    try {
      const client = new OpenAI({ apiKey: getOpenAIApiKey() });
      const stream = await streamOpenAI(client, writerModel(), "write", [{ role: "user", content: prompt }]);
      let pending = ""; let last = Date.now();
      for await (const chunk of stream) {
        const d = chunk.choices?.[0]?.delta?.content || "";
        if (!d) continue;
        draft += d; pending += d;
        if (Date.now() - last > 150) { send({ type: "d", t: pending }); pending = ""; last = Date.now(); }
      }
      if (pending) send({ type: "d", t: pending });
    } catch (err: any) {
      console.error("Streamed draft failed, trying the backup writers:", err?.message);
      draft = "";
    }
    if (!draft.trim() || isCreativeRefusal(draft)) {
      draft = await generateDraft(prompt);
      send({ type: "d", t: draft });
    }
    // The client replaces the streamed draft with this finished text.
    send({ type: "stage", label: "Replacing any line that could be about anyone…" });
    const finished = await finishInterimSong(draft, payload?.inputs, melody);
    send({ type: "done", text: finished.text, meta: finished.meta });
    res.end();
    return { ok: true };
  } catch (error: any) {
    send({ type: "error", error: error?.message || "Song generation failed." });
    res.end();
    return { ok: false };
  }
}

const lyricLinesOf = (song: string) => parseDraft(song).lyricLines;

async function editSongInterim(payload: any) {
  if (payload?.mode === "music") return newMusicForSong(payload);
  const { originalSong, editInstruction, inputs } = payload || {};
  const original = String(originalSong || "").trim();
  const instruction = String(editInstruction || "").trim();
  const story = engineStory(inputs);
  const style = [inputs?.genre, inputs?.subGenre].map((v) => String(v || "").trim()).filter(Boolean).join(" / ");
  const lang = String(inputs?.language || "").trim();
  const prompt = `Revise this song per the instruction. Instruction is highest priority.
Change only what the instruction asks for. Every line it does not touch stays word-for-word.
Return only the full song in this exact format:
Title: ...
### SUNO Prompt
...
### Lyrics
...

INSTRUCTION: ${instruction}
${story ? `\nTHE STORY BEHIND THE SONG (the only source of facts for any new line):\n${story}\n` : ""}${style ? `\nSTYLE: ${style}\n` : ""}${lang ? `\nLANGUAGE OF NEW LINES: ${lang}, unless the instruction asks for another. Bracket [tags] and the SUNO production prompt stay in ENGLISH.\n` : ""}
For any NEW line: ${TRUE_LINES_INSTRUCTION}

${PERFORMANCE_TAGS_INSTRUCTION}
(If the song came in with only section labels and no performance tags/adlibs, ADD them as part of this revision.)

SONG:
${original}`;
  const text = await generateDraft(prompt);
  if (isCreativeRefusal(text)) {
    throw Object.assign(new Error("Revision failed — try rephrasing the instruction."), { status: 422, code: "creative_refusal" });
  }
  // Only lines this revision added may be touched; the song as it stood is the writer's.
  const known = [story, instruction, lyricLinesOf(original).join("\n")].filter(Boolean).join("\n\n");
  const finished = await finishLines(text, inputs, known, lyricLinesOf(original));
  return { text: finished.text };
}

/** "New music, same lyrics": a different melody plan and sound for a finished song. The
 * model writes the sound prompt and the section headers only, and code puts them around
 * the untouched lyrics, so no sung word can change. */
async function newMusicForSong(payload: any) {
  const { originalSong, inputs } = payload || {};
  const original = String(originalSong || "").replace(/\r\n/g, "\n").trim();
  const parsed = parseDraft(original);
  if (!parsed.lyricLines.length) {
    throw Object.assign(new Error("There are no lyrics to write new music for."), { status: 422, code: "empty_song" });
  }
  const feel = String(payload?.feel || "").trim().slice(0, 120);
  const { plan, rap } = melodyFor(inputs);
  const isTag = (line: string) => /^\s*\[[^\]]+\]\s*$/.test(line);
  const lyricsAt = original.search(/^###\s*lyrics\s*$/im);
  const body = lyricsAt === -1 ? original : original.slice(lyricsAt).split("\n").slice(1).join("\n");
  const headers = body.split("\n").filter(isTag).map((l) => l.trim());
  const style = [inputs?.genre, inputs?.subGenre].map((v) => String(v || "").trim()).filter(Boolean).join(" / ");
  const prompt = `A finished song needs a new musical direction. The words are final and you will not see them changed.

STYLE: ${style || "keep the style of the current sound"}${feel ? `\nTHE WRITER WANTS IT: ${feel}` : ""}
VOCAL: ${voiceLine(inputs?.vocals)}${inputs?.instrumentation ? `\nFEATURED INSTRUMENTS: ${inputs.instrumentation}` : ""}
CURRENT SOUND (move clearly away from it):
${parsed.sunoPrompt || "none"}

THE NEW MELODY PLAN:
${melodyForWriter(plan, { rap })}

THE SONG'S BRACKET HEADERS, IN ORDER:
${headers.map((h, i) => `${i + 1}. ${h}`).join("\n") || "none"}

THE LYRICS (for feeling only):
${parsed.lyricLines.join("\n")}

Return ONLY JSON: {"sound":"a 40-60 word music production prompt for the new direction: tempo, groove, instruments, vocal, how the melody moves; no artist names","headers":["the same ${headers.length} headers in the same order, each keeping its section word but with delivery that fits the new direction"]}`;
  let reply: any;
  try {
    reply = parseFirstJson(await engineGenerate(prompt, "edit"));
  } catch {
    reply = null;
  }
  const sound = String(reply?.sound || "").replace(/\s+/g, " ").replace(/#+/g, "").trim();
  if (sound.split(" ").length < 15) {
    throw Object.assign(new Error("The new music didn't come through. Please try again."), { status: 502, code: "music_direction_failed" });
  }
  const section = (h: string) => (h.toLowerCase().match(/[a-z]+(-[a-z]+)*/) || [""])[0];
  const fresh: string[] = Array.isArray(reply?.headers) ? reply.headers.map((h: any) => String(h || "").trim()) : [];
  const usable = fresh.length === headers.length;
  let at = 0;
  const newBody = body
    .split("\n")
    .map((line) => {
      if (!isTag(line)) return line;
      const i = at++;
      return usable && isTag(fresh[i]) && !/[\r\n]/.test(fresh[i]) && section(fresh[i]) === section(headers[i]) ? fresh[i] : line;
    })
    .join("\n")
    .trim();
  const song = `Title: ${parsed.title || "Untitled"}\n\n### SUNO Prompt\n${sound}\n\n### Lyrics\n${newBody}`;
  return { text: addMelodyToSound(song, plan, { rap }), meta: { melody: plan.signature } };
}

// The client sends the paste as `rawText`; older callers used `pastedContent`. Read both
// so the writer's words actually reach the model (reading only `pastedContent` silently
// structured an EMPTY song). `pastedText` also normalizes it for the V3 path below.
function pastedText(payload: any): string {
  return String(payload?.rawText ?? payload?.pastedContent ?? "").trim();
}

async function structureImportedSongInterim(payload: any) {
  const { inputs } = payload || {};
  const source = pastedText(payload);
  if (!source) throw Object.assign(new Error("No pasted content received."), { status: 422, code: "empty_import" });
  const style = [String(inputs?.genre || "").trim(), String(inputs?.subGenre || "").trim()].filter(Boolean).join(" / ");
  const lang = String(inputs?.language || "").trim();
  const prompt = `Structure the pasted lyrics/ideas below into a complete song${style ? ` (${style})` : ""} with section tags like [Verse] [Chorus] [Bridge]. Keep every line the writer wrote exactly as written; only add what is missing.

For any line you add: ${TRUE_LINES_INSTRUCTION}

${PERFORMANCE_TAGS_INSTRUCTION}

Also write a 40-70 word Suno production prompt describing how the track should sound.${lang ? `\n\nThe song's language is ${lang}: keep the writer's words in their language and write any added lines in ${lang}.` : ""}

Return exactly this format:
Title: ...
### SUNO Prompt
...
### Lyrics
...

PASTED CONTENT:
${source}`;
  const text = await generateDraft(prompt);
  if (isCreativeRefusal(text)) {
    throw Object.assign(new Error("Import failed — try cleaning up the pasted text."), { status: 422, code: "creative_refusal" });
  }
  return { text: (await finishImport(text, source, inputs)).text };
}

/** Every pasted line is the writer's own and stays; only lines the app added can be swapped. */
async function finishImport(text: string, source: string, inputs: any) {
  const pasted = source.split(/\r?\n/);
  const story = [engineStory(inputs), source].filter(Boolean).join("\n\n");
  return finishLines(text, inputs, story, pasted);
}

// Curriculum-aware import: structure the writer's OWN pasted words into their chosen
// room's shape, delivery tags, and Suno sound — preserving their lines, not rewriting.
// Founder-gated exactly like generateSong; the dispatch falls back to the interim
// structurer when the genre is not a curriculum pack.
async function structureImportedSongV3(payload: any) {
  const source = pastedText(payload);
  if (!source) throw Object.assign(new Error("No pasted content received."), { status: 422, code: "empty_import" });
  const inputs = engineInputs(payload);
  const pack = resolveGenre(CURRICULUM, inputs.genre);
  if (!pack) throw new EngineNotAvailable(`genre "${inputs.genre}" not in curriculum`);
  // The writer's own explicit room pick wins; otherwise the pasted lyrics themselves
  // supply the cue text landRoom scans, and a genre with no clear cue falls to its default.
  const landing = landRoom(pack, source, inputs.subGenre);
  const card = pack.rooms.find((r) => r.id === landing.roomId);
  if (!card) throw new EngineNotAvailable(`room "${landing.roomId}" missing from pack`);

  const tags = (card.performance.deliveryTags || []).join(" ");
  const lang = String(inputs.language || "").trim();
  const prompt = `You are finishing a ${pack.name} song in the "${card.name}" style for a writer who pasted their own words below. STRUCTURE and lightly finish their lyrics — do NOT rewrite them. Preserve the writer's exact words, lines, and story wherever they already work; only add what a bare paste is missing: section tags, a hook if there is none, and small connective lines in their own voice.

Room feel: ${card.oneLine}
Tempo & groove: ${card.tempoGroove}

Shape it into clear sections with tags like [Intro] [Verse] [Pre-Chorus] [Chorus] [Bridge] [Outro] as the song needs. Include at least ${card.performance.minAdlibs} performance adlibs, and use this room's delivery tags where they fit the moment: ${tags}

${PERFORMANCE_TAGS_INSTRUCTION}

Then write a 40-70 word Suno production prompt in THIS room's sound: ${card.rendering}${lang ? `\n\nThe song's language is ${lang}: keep the writer's words in their language and write any added lines in ${lang}.` : ""}

Return exactly this format:
Title: ...
### SUNO Prompt
...
### Lyrics
...

PASTED CONTENT:
${source}`;
  const text = await generateDraft(prompt);
  if (isCreativeRefusal(text)) {
    throw Object.assign(new Error("Import failed — try cleaning up the pasted text."), { status: 422, code: "creative_refusal" });
  }
  const finished = await finishImport(text, source, inputs);
  return {
    text: finished.text,
    meta: {
      engineVersion: ENGINE_VERSION,
      curriculumHash: CURRICULUM.hash,
      imported: true,
      landing: { roomId: card.id, rule: landing.rule, firedCues: landing.firedCues, notYetDeep: landing.notYetDeep },
      landingNote: `Structured into ${pack.name}: ${card.name}.`,
      room: card.name,
    },
  };
}

// ═══════════════════ CURRICULUM ENGINE (Phase 1 — R&B, founder-gated) ═══════════════════
// Built beside the interim path per SONGWRITING_ENGINE_PLAN.md §7. Only emails on the
// allowlist reach it; everyone else stays on the interim generator until the founder's
// 20-song gate passes. Rollback = remove the email from SONG_ENGINE_V3_EMAILS.

function engineAllowed(email?: string): boolean {
  // One switch for the day the gate passes: SONG_ENGINE_V3_ROLLOUT=everyone. Unset (the
  // default) keeps the allowlist below, and clearing it is the rollback.
  if (String(process.env.SONG_ENGINE_V3_ROLLOUT || "").trim().toLowerCase() === "everyone") return true;
  // No hardcoded default: this repo is public, and the allowlist is real
  // people's addresses. The gate is configured entirely through
  // SONG_ENGINE_V3_EMAILS in the Vercel project. Unset means nobody is on the
  // curriculum engine, which is the correct fail-safe — everyone stays on the
  // interim generator rather than an unintended address being let through.
  const list = (process.env.SONG_ENGINE_V3_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(String(email || "").trim().toLowerCase());
}

const engineGenerate: EngineGenerate = async (prompt, kind) => {
  if (kind !== "write") {
    try {
      return await askOpenAI(new OpenAI({ apiKey: getOpenAIApiKey() }), ENGINE_MODEL, kind, [
        {
          role: "system",
          content: kind === "plan" ? "You are a precise song-planning assistant. Return ONLY valid JSON — no prose, no markdown fences." : "You are a working lyric editor with a plain-spoken ear. Return ONLY valid JSON — no prose, no markdown fences.",
        },
        { role: "user", content: prompt },
      ]);
    } catch (error: any) {
      // The engine has its own handling for an empty plan.
      if (error?.code !== "openai_no_text") throw error;
      console.error(error.message);
      return "";
    }
  }
  return generateDraft(prompt);
};

// ONE canonical story field (plan Step 0). Legacy client field names are accepted at
// this boundary only and become the single story the engine sees — nothing else reads them.
function engineStory(inputs: any): string {
  return String(inputs?.story || inputs?.creativeDirection || inputs?.additionalInfo || "").trim();
}

function engineInputs(payload: any) {
  const inputs = payload?.inputs || {};
  const opt = (v: any) => (v ? String(v) : undefined);
  return {
    genre: String(inputs.genre || ""),
    story: engineStory(inputs),
    vocals: opt(inputs.vocals),
    subGenre: opt(inputs.subGenre),
    theme: opt(inputs.theme),
    purpose: opt(inputs.purpose),
    audience: opt(inputs.audience),
    title: opt(inputs.title),
    instrumentation: opt(inputs.instrumentation),
    language: opt(inputs.language),
    recentMelodies: shortList(inputs.recentMelodies),
    recentTitles: shortList(inputs.recentTitles),
  };
}

/** Song Builder title ideas. Engine-backed for allowlisted emails; one cheap planning
 * call for everyone else. Always returns { titles, room? }. */
async function suggestTitles(payload: any, email?: string) {
  const inputs = engineInputs(payload);
  if (engineAllowed(email) && resolveGenre(CURRICULUM, inputs.genre)) {
    const ideas = await runTitleIdeas(CURRICULUM, inputs, engineGenerate);
    return { titles: ideas.titles, room: { name: ideas.roomName, note: ideas.landingNote } };
  }
  const picks = [
    inputs.theme && `Theme: ${inputs.theme}`,
    inputs.purpose && `What the song should do: ${inputs.purpose}`,
    inputs.audience && `Who it speaks to: ${inputs.audience}`,
  ].filter(Boolean).join("\n");
  const prompt = `Suggest 12 song title ideas for a ${inputs.genre || "Pop"} song. Short (2-6 words), emotionally loaded, singable. Make them different kinds: things a person would say out loud, an instruction, a name or place, an action, an ordinary phrase flipped. Avoid the words love, heart, forever, dream, soul, night and light. ${
    inputs.story ? "Build them from what happens, is said or is named in the story. Do not drop a story word into a familiar love-song phrase." : "Build them from the choices; never invent fake personal details."
  }
${picks}
${inputs.story ? `THE STORY:\n${inputs.story}` : ""}
Return ONLY a JSON array of 12 strings.`;
  const raw = await engineGenerate(prompt, "plan");
  let titles: string[] = [];
  try {
    titles = (parseFirstJson(raw) as any[]).map((t) => String(t).trim()).filter(Boolean);
    const tokens = storyTokens(inputs.story);
    const taken = new Set((inputs.recentTitles || []).map((t) => t.toLowerCase()));
    titles = titles
      .filter((t) => !taken.has(t.toLowerCase()))
      .map((t, i) => ({ t, i, score: scoreHook(t, tokens) }))
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .slice(0, 5)
      .map((x) => x.t);
  } catch {
    titles = [];
  }
  return { titles };
}

async function generateSongV3(payload: any) {
  const result = await runEngine(CURRICULUM, engineInputs(payload), engineGenerate);
  return { text: result.text, meta: result.meta };
}

async function streamSongV3(payload: any, res: VercelResponse): Promise<{ ok: boolean }> {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  const send = (obj: any) => { res.write(`data: ${JSON.stringify(obj)}\n\n`); (res as any).flush?.(); };
  try {
    const result = await runEngine(CURRICULUM, engineInputs(payload), engineGenerate, (label) =>
      send({ type: "stage", label })
    );
    send({ type: "d", t: result.text });
    send({ type: "done", text: result.text, meta: result.meta });
    res.end();
    return { ok: true };
  } catch (error: any) {
    send({
      type: "error",
      error: error?.message || "Song generation failed.",
      ...(Array.isArray(error?.reasons) ? { reasons: error.reasons } : {}),
    });
    res.end();
    return { ok: false };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (handlePreflight(req, res)) return;
  applyCors(req, res);

  if (req.method === "GET") {
    // Deployment canary (plan §1): proves the curriculum is inside the deployed bundle.
    // `rooms` also feeds the Song Builder's sub-genre step (name + picker one-liner).
    const rooms: Record<string, Array<{ id: string; name: string; oneLine: string }>> = {};
    for (const pack of Object.values(CURRICULUM.genres)) {
      rooms[pack.id] = pack.rooms.map((r) => ({
        id: r.id,
        name: r.name,
        oneLine: r.oneLine,
        instruments: r.builder?.instruments ?? [],
        themes: r.builder?.themes ?? [],
        purposes: r.builder?.purposes ?? [],
      }));
    }
    return res.status(200).json({
      ok: true,
      engineVersion: ENGINE_VERSION,
      curriculumHash: CURRICULUM.hash,
      model: ENGINE_MODEL,
      writerModel: writerModel(),
      genres: Object.keys(CURRICULUM.genres),
      rooms,
      genreBuilder: CURRICULUM.genreBuilder ?? {},
      genreBuilderByLang: CURRICULUM.genreBuilderByLang ?? {},
    });
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  // Fail closed: generation REQUIRES a valid session bearer. This also kills
  // anonymous free generation. Identity is the token's email — any `email` in
  // the request body is ignored. (GET catalog above stays public.)
  const session = requireSession(req, res);
  if (!session.ok) return;
  const email = session.email;

  // Server-authoritative spend bookkeeping (N1/B1). Declared out here so the
  // catch-all can refund a charge whose generation then threw.
  let spendCost = 0;
  let genKey = "";
  let refundable = false;

  try {
    const { action, payload } = (req.body || {}) as {
      action?: AIAction;
      payload?: any;
    };

    if (!action) return res.status(400).json({ error: "Missing action" });

    // ── Server-authoritative credit spend (N1/B1 MUST-FIX) ──────────────────
    // Charge BEFORE any LLM call so a logged-in client can no longer skip
    // payment by omitting the (now-removed) client deduct. Idempotent on the
    // per-generation key: the stream→classic fallback (two POSTs, one song) and
    // any network retry charge exactly once. Insufficient balance → 402 so the
    // client routes to the paywall. Applies to web too (correct + desired).
    spendCost = AI_ACTION_COST[action] ?? 0;
    genKey = resolveGenerationKey(payload?.generationKey);
    if (spendCost > 0) {
      const spend = await spendCreditsForRequest(String(email), spendCost, genKey, `ai_${action}`);
      if (spend.keyRejected) {
        return res.status(409).json({
          error: "That request was already used. Please start again.",
          code: "generation_key_used",
        });
      }
      if (!spend.ok) {
        return res.status(402).json({
          error: "You're out of credits. Add more to keep the hooks coming.",
          code: "insufficient_credits",
          available: spend.available,
        });
      }
      refundable = spend.refundable;
    }

    requestRequiresUserGeminiKey =
      action === "askAndre" ? false : await shouldRequireUserGeminiKey(String(email || ""));
    requestGeminiTextApiKey =
      String(payload?.userGeminiApiKey || req.headers["x-gemini-api-key"] || "")
        .trim() || null;

    switch (action) {
      case "generateSong": {
        const wantsV3 =
          engineAllowed(email) &&
          payload?.engine !== "interim" &&
          resolveGenre(CURRICULUM, String(payload?.inputs?.genre || "")) !== null;
        if (wantsV3) {
          if (payload?.stream) {
            const r = await streamSongV3(payload, res);
            if (!r.ok && refundable) await refundCreditsForRequest(String(email), genKey, "generation_failed");
            return;
          }
          try {
            return res.status(200).json(await generateSongV3(payload));
          } catch (e: any) {
            if (!(e instanceof EngineNotAvailable)) throw e; // EngineFailure → 422 via catch-all
          }
        }
        if (payload?.stream) {
          const r = await streamSongInterim(payload, res);
          if (!r.ok && refundable) await refundCreditsForRequest(String(email), genKey, "generation_failed");
          return;
        }
        return res.status(200).json(await generateSongInterim(payload));
      }
      case "suggestTitles":
        return res.status(200).json(await suggestTitles(payload, email));
      case "editSong":
        return res.status(200).json(await editSongInterim(payload));
      case "structureImportedSong": {
        const wantsV3 =
          engineAllowed(email) &&
          payload?.engine !== "interim" &&
          resolveGenre(CURRICULUM, String(payload?.inputs?.genre || "")) !== null;
        if (wantsV3) {
          try {
            return res.status(200).json(await structureImportedSongV3(payload));
          } catch (e: any) {
            if (!(e instanceof EngineNotAvailable)) throw e; // creative_refusal (422) surfaces via catch-all
          }
        }
        return res.status(200).json(await structureImportedSongInterim(payload));
      }
      case "generateAlbumArt":
        return res.status(200).json(await generateAlbumArt({ ...(payload || {}), email }));
      case "generateSocialPack":
        return res.status(200).json(await generateSocialPack(payload));
      case "translateLyrics":
        return res.status(200).json(await translateLyrics(payload));
      case "askAndre":
        return res.status(200).json(await askAndre(payload));
      default:
        return res.status(400).json({ error: "Unsupported action" });
    }
  } catch (error: any) {
    console.error("[AI API Error]", {
      message: error?.message,
      code: error?.code,
      status: error?.status,
      details: error?.details,
      reasons: error?.reasons,
    });
    // A non-stream generation threw AFTER we charged (creative refusal, engine
    // failure, provider error) — report it so the user isn't billed for a song
    // they never got. The credits return once every request on the key has failed.
    if (spendCost > 0 && refundable) {
      await refundCreditsForRequest(String(email), genKey, "generation_failed");
    }
    const status = Number.isInteger(error?.status) ? error.status : 500;
    return res.status(status).json({
      error: error?.message || "AI API failed",
      code: error?.code || "ai_request_failed",
      // Which code checks blocked the song (EngineFailure) — for diagnosis, not user-facing.
      ...(Array.isArray(error?.reasons) ? { reasons: error.reasons } : {}),
    });
  }
  finally {
    requestGeminiTextApiKey = null;
    requestRequiresUserGeminiKey = false;
  }
}
