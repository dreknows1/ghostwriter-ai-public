/**
 * What the cover maker is told. Two things direct a cover: the artist's own profile
 * (picture, art style, vibe, bio) and the song. A writer acts as creative director and plans
 * the shoot (idea, place, styling, pose, light, colour, lettering); the image model makes it.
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

// Realism and style are two separate instructions, learned from real covers. Style is only what is in
// FRONT of the camera: clothes, attitude, place, framing (the plan). The camera itself stays plain.
// Asking for a "professional shoot", "photographer" or "palette" turns the picture into an advert;
// asking for "ordinary clothes, no pose" gives a real picture of nothing.
const REAL_PERSON = `
This must pass as a real photograph of a real person, not a film still, an advert, a fashion campaign or a rendering. All the style is in what the artist wears, how they carry themselves, where they are and how the picture is framed. The camera adds none.
- A friend with a good eye took it on the spot, with the artist caught in the middle of what they are doing. The body is in motion or settled into itself, not arranged for the lens, even if the eyes meet it.
- Light only from what is really there: daylight, a shop, a street lamp, a ceiling light, or the camera's own flash. Uneven, with some of the picture plain or a little too dark or bright. Nothing lights the artist specially.
- Skin as it is: visible pores, uneven tone, small marks, faint lines under the eyes, a few stray hairs. No retouching, no even glow, and no exaggerated texture. The face is a particular person's, not a model's.
- Clothes are real ones the artist owns: they crease at the elbow, sit a little off, catch on the body. Hair has moved since it was done.
- The place is a real one with its own colours, which do not match the clothes. Small ordinary things are where they would be, such as a switch, a cable or a scuffed floor. Nothing was brought in to decorate it: no added plants, flowers, fruit, mugs or towels.`.trim();

const REAL_PHOTO = `${REAL_PERSON}
- It looks like a good phone picture that nobody edited: neutral white balance where white things look white, natural colour, soft contrast, slight noise in the shadows. A phone is not sharp everywhere: fine texture in floors, walls, stone and cloth goes soft, bright spots blow out to white, and dark corners drop to black with nothing to see in them. If the light is the phone's flash, the artist is bright and hard-shadowed and the background falls away fast. No golden, amber, brown or sepia cast, no colour grading, no rim light, no haze, no lens flare, no creamy blurred background.`;

/** The choices in the profile's "Preferred Art Style" list. tests/coverArt.test.ts keeps the two in step. */
const LOOKS: Record<string, Omit<CoverLook, "name">> = {
  "Cinematic Realism": { photo: true, direction: REAL_PHOTO },
  "Vintage Film Photography": {
    photo: true,
    direction: `${REAL_PERSON}\n- It was shot on colour negative film with a compact camera: visible grain, slightly soft focus, a little green in the shadows, and direct flash if it is indoors. The picture fills the frame, with no paper border, scratches or torn edges.`,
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
    sunoPrompt: text(payload?.sunoPrompt, 600),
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

export function coverScenePrompt(song: CoverSong, artist: CoverArtist, ratio: string): string {
  return `
You are the creative director for a song's cover. You plan the picture: the idea, the place, the styling, the pose, the light and the lettering. The artist is the person in it.

THE ARTIST, in their own words
${about(artist)}
Art style they chose: ${artist.look.name}
Shape of the cover: ${ratio} (width:height)

THE SONG
Title: ${song.title}
What the songwriter asked for: ${song.creativeDirection || "(not given)"}
${song.lyrics ? "" : `How it sounds: ${song.sunoPrompt || "(not given)"}\n`}Lyrics:
${song.lyrics || "(not given: build the idea from the title and the sound, and invent no story details)"}

Work out how the person singing feels by the END of this song. That attitude is the cover. Then build one striking picture around it that a fan would remember.

Rules:
- One strong visual idea taken from this song, simple enough to say in a sentence. It can be a real moment from the story or a bold image that stands for it, and a real place and a real person could be photographed doing it, unless the art style they chose is not a realistic one.
- The place has character: shape, colour, texture or scale that adds to the idea.${artist.look.photo ? " It is somewhere people really go, as it looks on any day, not a set." : ""} It comes from what this song says or feels like, and a listener would see the link at once. The bio tells you who the artist is and how they carry themselves; never use a place, job or object from the bio as the setting or the outfit unless the lyrics mention it. Clean and looked-after, with no peeling paint or decay as a shortcut to character. Never a plain hallway, blank office, empty bedroom or bare wall with nothing done to it.
- Style the artist like a stylist who knows them. A complete look with one statement piece, chosen from their vibe, their bio and this song's genre and attitude. ${artist.look.photo ? "Every piece is something this artist would own and really wear out tonight, not a costume or a runway piece. " : ""}Name the cut, fabric and colour of each piece. Take it from how young artists in this genre really dress today when they want to be looked at: bold shape, contrast of big and fitted, interesting material, strong shoes or accessories. Never office wear, a blazer with trousers, or a clothing catalogue. A plain T-shirt, jacket and trousers is not a look. Name the jewellery, or say none.
- Hair and makeup are part of the look${artist.look.photo ? ", done by the artist at home, not by a team" : ""}.
- The pose shows the attitude through the whole body. Say what the hands are doing and where the eyes go. Straight into the camera is welcome when the song is defiant.
- ${artist.look.photo ? "The colours are the real colours of the clothes and the place. One piece of clothing may be a strong colour. Never match the outfit to the walls, floor or lettering: that is how adverts look." : "Pick two or three colours that belong together and let them run through the whole picture. Not teal and orange, and not everything black, grey or beige."}
- Use at most ONE object from the lyrics, and only if it makes the picture stronger. A picture that lists the lyrics looks staged.
- The artist is alone, or at most with a trace of the other person.
- Frame it with nerve: come in close, shoot from low or high, cut the figure off, or leave them small in a big space. Do not default to a full-length figure walking or leaning at eye level.
- Make choices only this song and this artist would lead to. If the plan would suit any other singer, change it.
- No microphone, recording studio, headphones, instrument or stage unless the lyrics are about one.
- No clichés such as broken hearts, roses, rain on a window, or a lone figure at sunset, unless the lyrics use them.
- Bold, not revealing: strength comes from the styling and the pose. Keep it suitable for a public album cover, whatever the lyrics say: suggest sex, violence or drugs, never show them.
- No signs, screens or letters that must be read.
- ${artist.hasPhoto ? 'A photo of the artist will be supplied. Write "the artist" and never describe their face, skin, age, body or gender. Keep their own hair colour and texture; you may say how it is worn.' : "No photo of the artist will be supplied. Describe a believable, ordinary-looking person who fits the bio and the lyrics."}

Plan it so it works in the art style they chose. Reply with only this, under 170 words, in plain concrete words. No mood words without something you can see, and no praise words such as stunning or cinematic:
Idea: the picture in one sentence
Place: where, and what gives it character
Look: the full outfit, with cut, fabric and colour, plus shoes or jewellery if they show
Hair and makeup: how they are worn
Pose: body, hands and eyes
Light: ${artist.look.photo ? "what is really there at that place and hour, or the camera's own flash; plain and neutral, never golden or tinted. At night the phone's own flash is often the strongest choice" : "one main light, where it comes from, its direction, and how hard or soft"}
Colours: ${artist.look.photo ? "the real colour of the clothes, and the different real colour of the place" : "the two or three colours"}
Framing: how close, from what angle, and where the artist sits in the frame
Lettering: the typeface character, size, colour and position of the title, chosen for this song's sound and attitude. Wide, thin, serif, italic, lowercase, tightly packed or huge and cropped close are all open; narrow cream block capitals are the lazy answer
Feeling: two or three words, true to the end of the song
`.trim();
}

const PHOTO_GUIDANCE = `
The attached picture is the artist. The person on the cover must be recognisably the same person: same face shape, features, complexion, hair, age and build.
Use it only for who they are. Take the pose, clothes, hairstyle, makeup, jewellery, expression, light and place from the plan above, never from the picture. Leave out any earrings, necklace or other jewellery in the picture that the plan does not name.
`.trim();
const REAL_SKIN = "If the attached picture is retouched, filtered or computer-made, keep the likeness but show that person as a real camera would, with real skin.";

/** `scene` is the writer's answer, or empty when that step was skipped or failed. */
export function coverImagePrompt(song: CoverSong, scene: string, artist: CoverArtist, ratio: string): string {
  const { look } = artist;
  const plan = scene
    ? scene
    : hasStory(song)
      ? `One striking picture of the artist alone, styled for this song and built around how it ends. These words are the story, not text to print:\n${`${song.creativeDirection}\n${song.lyrics}`.trim().slice(0, 1_500)}`
      : `The artist, fully styled, in a place with character that suits this music: ${song.sunoPrompt.slice(0, 200)}`;
  return [
    `${look.photo ? "A real photograph" : "A picture"}, used as the cover of the song "${song.title}". Aspect ratio ${ratio}.`,
    `THE PLAN\n${scene ? "Follow every line of it.\n" : ""}${plan}`,
    `THE ARTIST\nVibe: ${artist.vibe || "(not given)"}\nBio: ${artist.bio || "(not given)"}`,
    artist.hasPhoto ? [PHOTO_GUIDANCE, look.photo ? REAL_SKIN : ""].filter(Boolean).join("\n") : "",
    `HOW IT LOOKS\n${look.direction}`,
    `Put the title "${song.title}" on it once, spelled exactly, designed like the lettering on a released record: ${scene ? "follow the Lettering line above" : "confident in size and placed with intent"}, easy to read, clear of the face. A clean professional typeface, never typewriter, distressed, glowing or 3D letters. These are the only words in the picture: no artist name, no second line, no logo, no watermark. The vibe, bio and plan above are for guidance and are never printed.`,
    "Keep it tasteful and suitable for a public album cover.",
  ].filter(Boolean).join("\n\n");
}
