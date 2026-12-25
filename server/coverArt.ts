/**
 * What the cover maker is told. Two things direct a cover: the artist's own profile
 * (picture, art style, vibe, bio) and the song. A writer picks one moment from the
 * lyrics for that artist, and the image model makes the picture.
 */
export interface CoverSong {
  title: string;
  lyrics: string;
  creativeDirection: string;
  sunoPrompt: string;
}

export interface CoverArtist {
  name: string;
  bio: string;
  vibe: string;
  look: CoverLook;
  hasPhoto: boolean;
}

interface CoverLook {
  name: string;
  /** Must pass as something a camera took. */
  photo: boolean;
  direction: string;
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

// "Ultra-detailed, HDR, cinematic grading" is what makes a picture look generated, so none of
// that is here. This asks for what a real camera and a real room do instead.
const REAL_PERSON = `
This must pass as a real photograph of a real person, not a film still, an advert or a rendering.
- Someone who knows the artist took it without setting anything up: eye level, framing slightly off, the artist busy with what they are doing and not aware of the camera. No pose, no smirk, no gaze into the distance. The feeling shows in the whole body, the way it does when nobody is watching.
- Light only from what is really there, such as daylight or a ceiling lamp. Some of the picture is plain or a little too dark or bright.
- Skin as it is: visible pores, uneven tone, small marks, a few stray hairs. No retouching and no exaggerated texture.
- Makeup, jewellery and hair are what this person would have at this moment, not what they wore for a photo shoot.
- Ordinary clean clothes of today that fit normally, with natural folds. No holes, stains or distressing.
- An ordinary, looked-after place of today with few things in view. No antique props, chipped paint, floral crockery, trailing plants or other set dressing.
`.trim();

const REAL_PHOTO = `${REAL_PERSON}
- It looks like a good phone picture that nobody edited: neutral white balance where white things look white, natural colour, soft contrast, slight noise in the shadows. No brown, amber or sepia cast, no colour grading, no rim light, no haze, no lens flare.`;

/** The choices in the profile's "Preferred Art Style" list. tests/coverArt.test.ts keeps the two in step. */
const LOOKS: Record<string, Omit<CoverLook, "name">> = {
  "Cinematic Realism": { photo: true, direction: REAL_PHOTO },
  "Vintage Film Photography": {
    photo: true,
    direction: `${REAL_PERSON}\n- It was shot on colour negative film with a cheap compact camera: visible grain, slightly soft focus, a little green in the shadows, and direct flash if it is indoors. The picture fills the frame, with no paper border, scratches or torn edges.`,
  },
  "Cyberpunk / Neon": {
    photo: false,
    direction: "A dense future city at night, lit by its own signs and screens. Magenta and cyan light falls on the artist from sources that are visible in the picture. Worn, practical clothes and technology, not shiny costumes.",
  },
  "Anime / Manga": {
    photo: false,
    direction: "Hand-drawn anime: confident line work, flat cel shading in a small palette, painted background, expressive but restrained face. No 3D rendering and no airbrushed gradients.",
  },
  "Digital Oil Painting": {
    photo: false,
    direction: "An oil painting: visible brush and knife strokes, thick paint in the lights, thin paint in the shadows, edges lost where the eye does not need them, a limited mixed palette. Painted, not a photo with a filter.",
  },
  "3D Render (Octane)": {
    photo: false,
    direction: "A designed 3D scene: simple sculpted forms, physically believable materials such as clay, felt, glass or painted metal, one large soft light, a plain background and a tight palette.",
  },
  "Minimalist Vector": {
    photo: false,
    direction: "A flat vector illustration: a few bold shapes, three or four solid colours, a lot of empty space, no gradients, no texture, no outlines unless they do a job.",
  },
  "Dark Fantasy": {
    photo: false,
    direction: "A dark fantasy painting: old stone, forest, weather and firelight, heavy cloth and worn metal, most of the picture in shadow, one clear shape. Serious and quiet, not a game poster.",
  },
  Surrealism: {
    photo: true,
    direction: `${REAL_PHOTO}\n- Exactly one thing in the picture is impossible, and it stands for the song. It is photographed as plainly as everything around it.`,
  },
};
const DEFAULT_LOOK = "Cinematic Realism";
export const COVER_LOOKS = Object.keys(LOOKS);

export function readCoverSong(payload: any): CoverSong {
  return {
    title: text(payload?.songTitle, 200) || "Untitled",
    // Tags like [808 Drop] are directions for the music, not part of the story.
    lyrics: text(payload?.lyrics, 20_000).replace(/\[[^\]\n]*\]/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 6_000),
    creativeDirection: text(payload?.creativeDirection, 2_000),
    sunoPrompt: text(payload?.sunoPrompt, 200),
  };
}

export function readCoverArtist(profile: any, hasPhoto: boolean): CoverArtist {
  const chosen = text(profile?.preferred_art_style, 60);
  const name = COVER_LOOKS.includes(chosen) ? chosen : DEFAULT_LOOK;
  return {
    name: text(profile?.display_name, 100),
    bio: text(profile?.bio, 1_500),
    vibe: text(profile?.preferred_vibe, 300),
    look: { name, ...LOOKS[name] },
    hasPhoto,
  };
}

export const hasStory = (song: CoverSong) => Boolean(song.lyrics || song.creativeDirection);

const about = (artist: CoverArtist) => `
Name: ${artist.name || "(not given)"}
Vibe: ${artist.vibe || "(not given)"}
Bio: ${artist.bio || "(not given)"}
`.trim();

export function coverScenePrompt(song: CoverSong, artist: CoverArtist): string {
  return `
You are choosing the picture for a song's cover. The artist is the person in it.

THE ARTIST, in their own words
${about(artist)}
Art style they chose: ${artist.look.name}

THE SONG
Title: ${song.title}
What the songwriter asked for: ${song.creativeDirection || "(not given)"}
Lyrics:
${song.lyrics || "(not given)"}

Work out how the person singing feels by the end of this song. Then find ONE small, ordinary moment from its story where that feeling shows, just before or just after the big event rather than the event itself.

Rules:
- The place comes from the lyrics. Clothes and setting must also suit this artist's vibe and bio.
- Use ONE object from the lyrics, held, worn or close by. Do not collect several: a picture that lists the lyrics looks staged.
- The artist is alone, or at most with a trace of the other person. Nobody acts out a scene.
- One simple action that takes no effort to understand, with the artist's attention on it. Do not describe a facial expression.
- No microphone, recording studio, headphones, instrument or stage unless the lyrics are about one.
- No clichés such as broken hearts, roses, rain on a window, or a lone figure at sunset, unless the lyrics use them.
- Keep it suitable for a public album cover, whatever the lyrics say: suggest sex, violence or drugs, never show them.
- No signs, screens or letters that must be read.
- ${artist.hasPhoto ? 'A photo of the artist will be supplied. Write "the artist" and never describe their face, hair, skin, age, body or gender.' : "No photo of the artist will be supplied. Describe a believable, ordinary-looking person who fits the bio and the lyrics."}

Reply with only this, under 90 words, in plain words with no camera or film terms:
Moment: where, what time of day, and what the artist is doing
Object: the one object from the song
Wearing: the garments and their colours only, never faded, washed-out, vintage or worn
Light: where it really comes from
Feeling: two or three words for how this moment feels to the artist, true to the song
`.trim();
}

const PHOTO_GUIDANCE = `
The attached picture is the artist. The person on the cover must be recognisably the same person: same face shape, features, complexion, hair, age and build.
Use it only for who they are. Take the pose, clothes, makeup, jewellery, expression, light and place from the moment above, never from the picture.
`.trim();
const REAL_SKIN = "If the attached picture is retouched, filtered or computer-made, keep the likeness but show that person as a real camera would, with real skin.";

/** `scene` is the writer's answer, or empty when that step was skipped or failed. */
export function coverImagePrompt(song: CoverSong, scene: string, artist: CoverArtist, ratio: string): string {
  const { look } = artist;
  const moment = scene
    ? scene
    : hasStory(song)
      ? `One small, ordinary moment from this song, with the artist alone. These words are the story, not text to print:\n${`${song.creativeDirection}\n${song.lyrics}`.trim().slice(0, 1_500)}`
      : `The artist in an ordinary place that suits this music: ${song.sunoPrompt}`;
  return [
    `${look.photo ? "A real photograph" : "A picture"}, used as the cover of the song "${song.title}". Aspect ratio ${ratio}.`,
    `THE MOMENT\n${moment}`,
    `THE ARTIST\n${about(artist)}`,
    artist.hasPhoto ? [PHOTO_GUIDANCE, look.photo ? REAL_SKIN : ""].filter(Boolean).join("\n") : "",
    `HOW IT LOOKS\n${look.direction}`,
    `Put the title "${song.title}" on it once, small, in a plain modern sans-serif near an edge, every letter the same size and weight. Never a typewriter, script or decorative typeface. No other words, no logo, no watermark. The name, vibe and bio above are for guidance and are never printed.`,
    "Keep it tasteful and suitable for a public album cover.",
  ].filter(Boolean).join("\n\n");
}
