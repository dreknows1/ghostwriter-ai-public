/**
 * What the cover maker is told. Covers used to get only the title and the music
 * prompt, so with no story to draw they came back as a singer beside a microphone.
 * Now a writer picks one moment from the lyrics, and the image model draws that.
 */
export interface CoverSong {
  title: string;
  lyrics: string;
  creativeDirection: string;
  sunoPrompt: string;
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export function readCoverSong(payload: any): CoverSong {
  return {
    title: text(payload?.songTitle, 200) || "Untitled",
    // Tags like [808 Drop] are directions for the music, not part of the story.
    lyrics: text(payload?.lyrics, 20_000).replace(/\[[^\]\n]*\]/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 6_000),
    creativeDirection: text(payload?.creativeDirection, 2_000),
    sunoPrompt: text(payload?.sunoPrompt, 200),
  };
}

export const hasStory = (song: CoverSong) => Boolean(song.lyrics || song.creativeDirection);

export function coverScenePrompt(song: CoverSong): string {
  return `
You are an art director. Choose the picture for this song's cover.

Title: ${song.title}
What the songwriter asked for: ${song.creativeDirection || "(not given)"}
Lyrics:
${song.lyrics || "(not given)"}

Work out what happens in this song: who is in it, what they want, and what changes. Then pick ONE moment that someone who knows the song would recognise at once.

Rules:
- Take the place, action and objects from the lyrics. Use at least two specific details from them. If the lyrics name few objects, choose everyday ones that show what is happening between the people.
- Show the situation, not a portrait of a singer. No microphone, recording studio, headphones, instrument or stage unless the lyrics are about one.
- One clear subject doing something, readable at thumbnail size. If someone else matters to the story, show them or a trace of them.
- Let the feeling at the end of the song set the light, colour and expression.
- No clichés such as broken hearts, wilting roses, rain on a window or a lone figure at sunset, unless the lyrics use them.
- Keep it suitable for a public album cover, whatever the lyrics say: suggest sex, violence or drugs, never show them.
- No writing in the scene: describe no signs, screens or letters that must be read.

Reply with only this, under 120 words:
Story: one sentence
Scene: where, when, who, and what they are doing
Details: the objects from the song that must be visible
Mood: light, colours, expression
`.trim();
}

/** `scene` is the art director's answer, or empty when that step was skipped or failed. */
export function coverImagePrompt(song: CoverSong, scene: string, style: string, ratio: string, stylePrompt: string): string {
  const story = scene
    ? `Draw this moment from the song:\n${scene}`
    : hasStory(song)
      ? `Draw one specific moment from this song, using places and objects it mentions. These words are the story, not text to print:\n${`${song.creativeDirection}\n${song.lyrics}`.trim().slice(0, 1_500)}`
      : `Mood of the music: ${song.sunoPrompt}`;
  return `
Create a professional album cover image.
Title: ${song.title}
Style: ${style}
Aspect ratio: ${ratio}

${story}

The cover must tell this song's story at a glance. The scene decides the setting, action, clothing, light and colour.
No microphone, recording studio, headphones or stage unless the scene above calls for one.
The title is the only text allowed. No watermark, no logo, no lyrics, no other words.
${stylePrompt}
`.trim();
}

/** Added when the writer has a profile picture. */
export const PHOTO_GUIDANCE = `
The attached photo shows the main person in the scene.
- Keep them recognisable: same face, complexion, hair, eyes, build and distinctive features.
- Use the photo only for who they are. Take the pose, clothing, expression and place from the scene, not from the photo.
- If the photo shows only a face, don't invent conflicting body traits.
- Keep styling tasteful and non-suggestive for mainstream album artwork.
`.trim();
