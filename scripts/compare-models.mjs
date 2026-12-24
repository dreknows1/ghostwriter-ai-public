// Blind test for the songwriting model. Same stories, same melody plans, same prompt and
// finishing steps the live app uses; only the writer changes. Songs are labelled A, B, C...
// in a different order for every story, and the answers are kept in a separate file.
//
//   npm run compare:models                      compare the default four
//   npm run compare:models -- --plan            show what it would do and cost, call nothing
//   npm run compare:models -- --models=gpt-4.1,gpt-6.1-terra --stories=3
//   npm run compare:models -- --genre=Hip-Hop --out=rap    every story in one genre, saved in
//                                                          model-comparison/rap
//
// Needs OPENAI_API_KEY in .env.local. It charges that key.

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import OpenAI from "openai";

// USD per million tokens, in and out (developers.openai.com/api/docs/pricing, 24 Dec 2026).
const PRICES = {
  "gpt-4.1": [2, 8],
  "gpt-6-luna": [0.1, 0.5],
  "gpt-6.1-terra": [1, 5],
  "gpt-6.2-sol": [2, 10],
  "gpt-6.3-astra": [8, 40],
};
const DEFAULT_MODELS = ["gpt-4.1", "gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol"];
const AT_ONCE = 8;

// Made-up stories.
const STORIES = [
  { genre: "R&B", vocals: "Female Solo", creativeDirection: "My husband Terrence drives a city bus, the 23 route. He leaves at 4:10 every morning and he writes me a note on a transfer ticket and leaves it on the coffee maker. I have eleven years of those tickets in a Danish cookie tin. Last week he retired and there was no ticket. I made one for him instead." },
  { genre: "Country", vocals: "Male Solo", creativeDirection: "My dad Walt died in October. I inherited his truck and the radio is stuck on one AM station that only plays baseball. He used to turn it down when he wanted to talk about something serious. I haven't been able to turn it down since." },
  { genre: "Pop", vocals: "Female Solo", theme: "New love", creativeDirection: "I met Dani at a laundromat in Queens at midnight because both our machines ate our quarters. We split a bag of pretzels and folded each other's clothes. She still has my green sock." },
  { genre: "Hip-Hop", vocals: "Male Solo", creativeDirection: "I failed the bar exam three times while working nights at a parking garage in Newark. My mom kept telling her church I already passed. The fourth time I passed and I called her from booth 6 and she said I know, I told everybody." },
  { genre: "Country", vocals: "Female Solo", creativeDirection: "My sister June and I shared one bicycle growing up in Yuma. She pedaled and I sat on the handlebars holding a flashlight. She moved to Alaska in March and mailed me the flashlight. It still works." },
  { genre: "Pop", vocals: "Male Solo", creativeDirection: "I proposed to Priya in the frozen food aisle because she was laughing at a bag of peas. I had the ring in my coat for five weeks waiting for a better place. The cashier gave us the peas for free." },
  { genre: "R&B", vocals: "Male Solo", creativeDirection: "My ex Camille still has my Netflix profile. I can see she is rewatching the show we never finished, one episode every Sunday. She stopped at the last episode and has not pressed play." },
  { genre: "Rock", vocals: "Female Solo", creativeDirection: "I quit the call center in Dayton after nine years. My headset left a dent in my hair. I walked out at lunch, left the sandwich in the fridge with my name on it, and drove to the lake with the windows down." },
];

const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const models = (option("models") || DEFAULT_MODELS.join(",")).split(",").map((m) => m.trim()).filter(Boolean);
const stories = STORIES.slice(0, Math.max(1, Number(option("stories")) || STORIES.length))
  .map((story) => (option("genre") ? { ...story, genre: option("genre") } : story));
const folder = path.join("model-comparison", path.basename(option("out") || ""));
const dollars = (n) => (Number.isFinite(n) ? `$${n.toFixed(n < 0.1 ? 4 : 2)}` : "price not listed");

// Generous guess per song: 1,500 tokens in, and out 1,200 (GPT-4.1) or 5,000 (models that think first).
const guess = models.reduce((sum, m) => {
  const [i, o] = PRICES[m] || PRICES["gpt-6.3-astra"];
  return sum + (stories.length * (1500 * i + (m.startsWith("gpt-4") ? 1200 : 5000) * o)) / 1e6;
}, 0);
console.log(`${stories.length} stories x ${models.length} models (${models.join(", ")}). Rough cost: ${dollars(guess)}.`);
if (process.argv.includes("--plan")) process.exit(0);
if (!process.env.OPENAI_API_KEY) {
  console.error("Add OPENAI_API_KEY to .env.local first, then run this again.");
  process.exit(1);
}

// Bundle the live server code so this tests the real thing, not a copy of it.
const root = process.cwd();
await mkdir(path.join(root, "model-comparison"), { recursive: true });
const work = await mkdtemp(path.join(root, "model-comparison", ".build-"));
let app;
try {
  const outfile = path.join(work, "app.mjs");
  await build({
    stdin: {
      contents: 'export { buildInterimSongPrompt, melodyFor, finishInterimSong } from "./server/ai"; export { askOpenAI } from "./server/models";',
      resolveDir: root,
      loader: "ts",
    },
    bundle: true, platform: "node", format: "esm", packages: "external", outfile, logLevel: "error",
  });
  app = await import(pathToFileURL(outfile).href);
} finally {
  await rm(work, { recursive: true, force: true });
}

async function writeSong(inputs, storyNo, model) {
  const melody = app.melodyFor(inputs, `compare-${storyNo}`); // same tune for every model
  const answers = [];
  const real = new OpenAI();
  const client = { chat: { completions: { create: async (body) => {
    const r = await real.chat.completions.create(body);
    answers.push(r);
    return r;
  } } } };
  const started = Date.now();
  const result = { storyNo, model };
  try {
    const draft = await app.askOpenAI(client, model, "write", [{ role: "user", content: app.buildInterimSongPrompt(inputs, melody) }]);
    result.seconds = (Date.now() - started) / 1000;
    result.text = (await app.finishInterimSong(draft, inputs, melody)).text;
  } catch (e) {
    result.seconds = (Date.now() - started) / 1000;
    result.error = e?.message || String(e);
  }
  const last = answers.at(-1);
  result.answeredBy = last?.model;
  const [i, o] = PRICES[model] || [NaN, NaN];
  result.cost = answers.reduce((sum, a) => sum + ((a.usage?.prompt_tokens || 0) * i + (a.usage?.completion_tokens || 0) * o) / 1e6, 0);
  console.log(`  story ${storyNo} ${result.error ? `failed: ${result.error}` : "written"}`);
  return result;
}

const jobs = stories.flatMap((inputs, n) => models.map((model) => () => writeSong(inputs, n + 1, model)));
const results = [];
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const first = await job();
    results.push(first.error ? await job() : first); // one more try, for a dropped connection
  }
}));

const shuffle = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const letter = (i) => String.fromCharCode(65 + i);
const songs = ["# Which song is best?", "", "Every song in a group was written from the same story and the same melody plan. Pick a favourite for each story before you open `answers.md`."];
const answers = ["# Answers", "", "| Story | Song | Model | Draft time | Cost |", "|---|---|---|---|---|"];
stories.forEach((story, n) => {
  songs.push("", "---", "", `## Story ${n + 1}: ${story.genre}`, "", `> ${story.creativeDirection}`, "", "My pick: ");
  shuffle(results.filter((r) => r.storyNo === n + 1)).forEach((r, i) => {
    songs.push("", `### Song ${letter(i)}`, "", "```text", r.text || "(this one failed to write)", "```");
    const note = r.error ? ` (failed: ${r.error})` : r.answeredBy && !r.answeredBy.startsWith(r.model) ? ` (answered by ${r.answeredBy})` : "";
    answers.push(`| ${n + 1} | ${letter(i)} | ${r.model}${note} | ${r.seconds.toFixed(0)}s | ${dollars(r.cost)} |`);
  });
});
answers.push("", "| Model | Songs | Average draft time | Slowest | Average cost per draft |", "|---|---|---|---|---|");
for (const model of models) {
  const mine = results.filter((r) => r.model === model);
  const ok = mine.filter((r) => !r.error);
  const avg = (key) => ok.reduce((s, r) => s + r[key], 0) / (ok.length || 1);
  answers.push(`| ${model} | ${ok.length} of ${mine.length} | ${avg("seconds").toFixed(0)}s | ${Math.max(0, ...ok.map((r) => r.seconds)).toFixed(0)}s | ${dollars(avg("cost"))} |`);
}
answers.push("", "Costs cover the draft only. The line editor adds a little on top, the same for every song.");
await mkdir(folder, { recursive: true });
await writeFile(path.join(folder, "songs.md"), songs.join("\n") + "\n");
await writeFile(path.join(folder, "answers.md"), answers.join("\n") + "\n");
console.log(`Done. Read ${path.join(folder, "songs.md")} first, then answers.md.`);
if (results.some((r) => r.error)) process.exitCode = 1;
