import { describe, expect, it } from "vitest";
import { joinStory, storyQuestions } from "../services/storyHelp";
import { LONG_TEXT, sanitizeUnknown } from "../lib/sanitizeInput";

const ids = (s: string) => storyQuestions(s).map((q) => q.id);

describe("story questions", () => {
  it("offers three easy starts on an empty page", () => expect(ids("")).toEqual(["who", "thing", "said"]));
  it("asks only about what is missing", () => {
    expect(ids("I miss her so much")).toContain("who");
    const full = 'My grandma Rosa made tortillas in her kitchen. She said "use your hands". She passed in March.';
    expect(ids(full)).toEqual([]);
  });
  it("hears a name without a family word", () => expect(ids("I met Dani at midnight")).not.toContain("who"));
  it("never asks more than three", () => expect(ids("love is hard").length).toBeLessThanOrEqual(3));
  it("adds the answers to the story in the writer's own words", () => {
    expect(joinStory(" We met late. ", { who: "Dani", said: " " })).toBe("We met late.\nWho is it about? Dani");
    expect(joinStory("", {})).toBe("");
  });
});

describe("long songs and stories arrive whole", () => {
  it("keeps the ending of a song longer than 4,000 characters", () => {
    const song = `${"A line with real words in it\n".repeat(200)}the very last line`;
    expect(song.length).toBeGreaterThan(5000);
    expect(sanitizeUnknown({ originalSong: song }, LONG_TEXT).originalSong).toBe(song);
  });
});
