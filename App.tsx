
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { AppStep, AppView, SongInputs, UserProfile } from './types';
import { generateSong, generateAlbumArt, generateSocialPack, translateLyrics, structureImportedSong, suggestTitles } from './services/geminiService';
import { saveSong } from './services/songService';
import { answeredStoryQuestions, joinStory, storyQuestions, type StoryQuestion } from './services/storyHelp';
import { getUserProfile } from './services/userService';
import { getSession, signOut, signIn, signUp, signInWithOAuthToken, startProviderSignIn, signInWithApple, signInAsGuest, clearGuestFlag, isGuestSession } from './services/authService';
import { getUserCredits, hasEnoughCredits, checkAffordability, COSTS, formatCredits } from './services/creditService';
import { apiFetch, SESSION_EXPIRED_EVENT } from './lib/api';
import LyricsDisplay from './components/LyricsDisplay';
import ProfileView from './components/ProfileView';
import PricingView from './components/PricingView';
import TermsAndPrivacy from './components/TermsAndPrivacy';
import UtilityHub, { UtilitySection } from './components/UtilityHub';
import MenuDrawer from './components/MenuDrawer';
import { toast } from './components/Feedback';
import AskAndreWidget from './components/AskAndreWidget';
import { Rudy } from './components/Rudy';
import { Logo } from './components/Logo';
import IntroAnimation from './components/IntroAnimation';
import { LoadingSpinner, ProfileIcon, WalletIcon, EditIcon, ClockIcon, GhostIcon, BoltIcon } from './components/icons';
import { isNative } from './lib/platform';
import { hapticLight, hapticSuccess } from './lib/haptics';
import { openExternal, keepAwake, allowSleep, onPurchaseCompleted, refreshEntitlements } from './lib/nativeBridge';

const AuthAppleIcon = () => (
  <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor" aria-hidden="true">
    <path d="M16.7 12.8c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.5-.2-2.9.9-3.6.9-.7 0-1.9-.9-3.1-.9-1.6 0-3.1 1-3.9 2.3-1.7 2.9-.4 7.2 1.2 9.5.8 1.1 1.7 2.3 2.9 2.2 1.2 0 1.6-.7 3-.7s1.8.7 3 .7c1.3 0 2.1-1.1 2.9-2.2.9-1.3 1.3-2.6 1.3-2.7-.1 0-2.5-1-2.5-3.8zM14.4 5.8c.7-.9 1.1-2.1 1-3.3-1 .1-2.2.7-2.9 1.6-.7.8-1.2 2-1 3.2 1.1.1 2.2-.6 2.9-1.5z" />
  </svg>
);

const AuthFacebookIcon = () => (
  <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor" aria-hidden="true">
    <path d="M22 12a10 10 0 10-11.6 9.9v-7h-2.1V12h2.1V9.8c0-2.1 1.2-3.3 3.2-3.3.9 0 1.9.2 1.9.2v2.1h-1.1c-1.1 0-1.5.7-1.5 1.4V12h2.5l-.4 2.9h-2.1v7A10 10 0 0022 12z" />
  </svg>
);

const AuthGoogleIcon = () => (
  <svg viewBox="0 0 24 24" className="w-5 h-5" aria-hidden="true">
    <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.8-5.5 3.8-3.3 0-6-2.8-6-6.2s2.7-6.2 6-6.2c1.9 0 3.2.8 3.9 1.5l2.7-2.6C16.8 2.8 14.6 2 12 2 6.7 2 2.4 6.4 2.4 11.8S6.7 21.6 12 21.6c6.9 0 9.6-4.8 9.6-7.3 0-.5 0-.9-.1-1.3H12z"/>
  </svg>
);

const AuthMicrosoftIcon = () => (
  <svg viewBox="0 0 24 24" className="w-5 h-5" aria-hidden="true">
    <rect x="3" y="3" width="8" height="8" fill="#F35325" />
    <rect x="13" y="3" width="8" height="8" fill="#81BC06" />
    <rect x="3" y="13" width="8" height="8" fill="#05A6F0" />
    <rect x="13" y="13" width="8" height="8" fill="#FFBA08" />
  </svg>
);

const AuthDiscordIcon = () => (
  <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor" aria-hidden="true">
    <path d="M20 5.4A16 16 0 0016.1 4l-.2.4a11 11 0 00-4-.1l-.2-.4A16 16 0 007.8 5.4C5 9.6 4.2 13.7 4.4 17.7A16.5 16.5 0 009 20l.8-1.2a10.4 10.4 0 01-1.6-.8l.4-.3c3.2 1.5 6.7 1.5 9.8 0l.4.3c-.5.3-1 .5-1.6.8L18 20a16.5 16.5 0 004.6-2.3c.3-4.6-.6-8.6-2.6-12.3zM9.8 14.8c-.9 0-1.6-.8-1.6-1.8s.7-1.8 1.6-1.8 1.6.8 1.6 1.8-.7 1.8-1.6 1.8zm4.4 0c-.9 0-1.6-.8-1.6-1.8s.7-1.8 1.6-1.8 1.6.8 1.6 1.8-.7 1.8-1.6 1.8z" />
  </svg>
);
// English-only genre list (founder-set priorities first). The old multi-language
// option machinery is deleted; genre is a label the user picks, nothing more.
const ENGLISH_GENRES = [
  'R&B', 'Hip-Hop', 'Gospel', 'Reggae', 'Afrobeats', 'Pop',
  'Country', 'Rock', 'Soul', 'Blues', 'Jazz', 'Folk', 'EDM', 'Metal',
];
import { LONG_TEXT, sanitizeEmail, sanitizeText, sanitizeUnknown } from './lib/sanitizeInput';


// Generation stages (docs/DESIGN.md Part 2) — ids/keywords drive the
// real telemetry match against server __STATUS__ chunks; labels are the friendly copy
// shown on screen, replacing the old "Process Stages" system-log presentation.
const GENERATION_STAGES = [
  { label: 'Reading your story', keywords: ['listening', 'analyzing'] },
  { label: 'Writing the first verse', keywords: ['drafting', 'structure'] },
  { label: 'Building the bridge', keywords: ['agent', 'genre', 'subgenre'] },
  { label: 'Polishing the hook', keywords: ['guide', 'compliance', 'check'] },
  { label: 'Mixing the layers', keywords: ['refine', 'polish'] },
  { label: 'Finishing the record', keywords: ['finalizing', 'suno prompt'] },
] as const;


const DEFAULT_INPUTS: SongInputs = {
  language: 'English',
  genre: '',
  subGenre: '',
  audioEnv: 'Studio (Clean)',
  emotion: 'Euphoric',
  vocals: 'Female Solo',
  performerType: 'Solo Artist',
  referenceArtist: '',
  mundaneObjects: '',
  creativeDirection: '',
  additionalInfo: ''
};

/** A room card from GET /api/ai — one sub-genre the curriculum engine can write in. */
type RoomCard = {
  id?: string;
  name: string;
  oneLine: string;
  instruments?: string[];
  themes?: string[];
  purposes?: string[];
};
type RoomPacks = Record<string, RoomCard[]>;

type BuilderStepId = 'language' | 'story' | 'genre' | 'room' | 'theme' | 'purpose' | 'audience' | 'voice' | 'instruments' | 'title';

type GenreWorld = { themes: string[]; purposes: string[]; instruments: string[] };
const LANGUAGE_OPTIONS = ['English', 'Spanish', 'French', 'Portuguese'];

const LET_GHOST_DECIDE = 'Let Rudy decide';

const THEME_OPTIONS = [
  'New love', 'Deep love / devotion', 'Complicated love', 'Heartbreak / letting go',
  'Missing someone', 'Celebration / milestone', 'Family', 'Faith / gratitude',
  'Growth / proving myself', 'Remembering someone',
];

const PURPOSE_OPTIONS = [
  'Slow dance', 'Bring happy tears', 'Party / celebrate', 'Make them feel seen',
  'Testify / give thanks', 'Win them back', 'Say what I never said',
];

const AUDIENCE_OPTIONS = [
  "One person — I'm talking right to them",
  "My own story — I'm telling it",
  'Everybody — made to sing along',
];

const VOICE_OPTIONS = ['Female Solo', 'Male Solo', 'Duo/Group'];

/**
 * Match a display genre against the room packs' ids. Pack ids are squashed
 * lowercase ("rnb", "hiphop"); "R&B" needs the &→n form to land on "rnb".
 */
const roomsForGenre = (packs: RoomPacks | null, genre: string): RoomCard[] => {
  if (!packs || !genre) return [];
  const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const candidates = new Set([
    squash(genre),
    squash(genre.replace(/&/g, 'n')),
    squash(genre.replace(/&/g, ' and ')),
  ]);
  for (const [packId, rooms] of Object.entries(packs)) {
    if (!candidates.has(squash(packId))) continue;
    return (Array.isArray(rooms) ? rooms : []).filter(
      (r): r is RoomCard => !!r && typeof r.name === 'string' && typeof r.oneLine === 'string'
    );
  }
  return [];
};

const FAST_TRACK_GENRES = ENGLISH_GENRES;
const STORY_MAX = 3000;

/** Keep the focused field clear of the keyboard: WKWebView doesn't always scroll it into view. */
const keepInView = (e: React.FocusEvent<HTMLElement>) => {
  const field = e.currentTarget; // React clears currentTarget before the next frame
  requestAnimationFrame(() => field.scrollIntoView({ block: 'center', behavior: 'smooth' }));
};

type StoryAnswers = Partial<Record<StoryQuestion['id'], string>>;

/** Short questions about what the story has not said yet, shared by both ways of starting a song. */
const StoryQuestions: React.FC<{
  story: string;
  answers: StoryAnswers;
  onChange: (answers: StoryAnswers) => void;
}> = ({ story, answers, onChange }) => {
  // Ask about what is missing, but keep a question on screen once it has an answer.
  const open = storyQuestions(story);
  const questions = [...answeredStoryQuestions(answers, open), ...open].slice(0, 5);
  if (!questions.length) return null;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-[#6b6357]">
        {story.trim() ? 'A little more detail would help. Answer any you like:' : 'Not sure where to start? Answer any of these:'}
      </p>
      {questions.map((q) => (
        <label key={q.id} className="flex flex-col gap-1.5">
          <span className="text-sm font-bold text-[#1a1a1a]">{q.ask}</span>
          <span className="text-[13px] text-[#6b6357]">{q.example}</span>
          <input
            onFocus={keepInView}
            value={answers[q.id] || ''}
            onChange={(e) => onChange({ ...answers, [q.id]: e.target.value })}
            maxLength={300}
            className="w-full bg-white border border-[#e3d8c1] rounded-xl px-4 py-3 text-base text-[#1a1a1a] placeholder:text-[#a99e86] focus:border-[#2b5be0] outline-none"
          />
        </label>
      ))}
    </div>
  );
};

/**
 * FAST_TRACK — the default Studio entry (docs/PLAN.md "Create experience").
 * One screen: story + genre chips + Create. Every unset field stays '' so
 * buildInputs() below reads as "Ghost decides" exactly like the full wizard's
 * own default. "Customize every detail" drops into the unchanged 9-step
 * SongBuilder for anyone who wants full control.
 */
const FastTrackCreate: React.FC<{
  isGenerating: boolean;
  credits: number;
  onGenerate: (builtInputs: SongInputs) => void;
  onCustomize: () => void;
}> = ({ isGenerating, credits, onGenerate, onCustomize }) => {
  const [story, setStory] = useState('');
  const [storyAnswers, setStoryAnswers] = useState<StoryAnswers>({});
  const [genre, setGenre] = useState('');

  const buildInputs = (): SongInputs => ({
    ...DEFAULT_INPUTS,
    genre,
    emotion: 'Match the creative direction',
    creativeDirection: joinStory(story, storyAnswers),
  });

  const pickGenre = (g: string) => {
    hapticLight();
    setGenre((prev) => (prev === g ? '' : g));
  };

  return (
    <div className="w-full max-w-xl mx-auto px-5 pt-6 pb-10 animate-fade-in flex flex-col min-h-[75vh]">
      <h1 className="heading-display text-3xl md:text-5xl font-bold leading-[1.1] tracking-tight" style={{ color: '#1a1a1a' }}>
        What's your <span style={{ color: '#2b5be0' }}>song</span> about?
      </h1>
      <p className="mt-3 text-sm leading-relaxed max-w-sm" style={{ color: '#6b6357' }}>
        Give Rudy the story — a memory, a text you never sent, a feeling you can't quite name.
      </p>

      <div className="mt-6">
        <textarea
          autoFocus
          value={story}
          maxLength={STORY_MAX}
          onChange={(e) => setStory(e.target.value)}
          onFocus={keepInView}
          placeholder="A breakup text I never sent, but wish I had…"
          rows={5}
          className="w-full rounded-[1.4rem] p-5 text-[15px] leading-relaxed resize-none outline-none transition-all font-serif italic placeholder:font-serif placeholder:italic bg-white border border-[#e3d8c1] text-[#1a1a1a] placeholder:text-[#a99e86] focus:border-[#2b5be0]"
        />
        <div className="mt-2 text-right text-[11px] font-bold uppercase tracking-widest text-[#6b6357]">
          {story.length}/{STORY_MAX}
        </div>
      </div>

      <div className="mt-3 mb-6">
        <StoryQuestions story={story} answers={storyAnswers} onChange={setStoryAnswers} />
      </div>

      <div className="mt-2">
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-5 px-5" style={{ scrollbarWidth: 'none' }}>
          <button
            type="button"
            onClick={() => { hapticLight(); setGenre(''); }}
            className={`shrink-0 inline-flex items-center gap-1.5 whitespace-nowrap px-4 py-2.5 rounded-full border text-[12.5px] font-bold transition-all ${
              genre === ''
                ? 'border-[#2b5be0] text-[#2b5be0] bg-[#e7edff]'
                : 'border-[#e3d8c1] text-[#6b6357]'
            }`}
          >
            <Rudy size={16} variant="art" /> Let Rudy decide
          </button>
          {FAST_TRACK_GENRES.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => pickGenre(g)}
              className={`shrink-0 whitespace-nowrap px-4 py-2.5 rounded-full border text-[12.5px] font-bold transition-all ${
                genre === g
                  ? 'border-[#2b5be0] text-[#2b5be0] bg-[#e7edff]'
                  : 'border-[#e3d8c1] text-[#6b6357]'
              }`}
            >
              {g}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1" />

      <div className="mt-8">
        <p className="text-center text-[11px] font-bold uppercase tracking-widest text-[#6b6357] mb-3">
          Uses {COSTS.GENERATE_SONG} credits · {formatCredits(credits)} left
        </p>
        <button
          type="button"
          onClick={() => { hapticLight(); onGenerate(buildInputs()); }}
          disabled={isGenerating}
          className="w-full py-5 rounded-2xl text-[15px] font-black uppercase tracking-[0.1em] text-white flex items-center justify-center gap-2 active:scale-[0.99] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          style={{ background: 'linear-gradient(150deg,#3f78ff,#2b5be0 55%,#6a3cf0)', boxShadow: '0 14px 30px rgba(47,91,224,0.3)' }}
        >
          <Rudy size={20} variant="art" /> {isGenerating ? 'Creating…' : 'Create My Song'}
        </button>
        <button
          type="button"
          onClick={onCustomize}
          className="w-full mt-4 text-center text-sm font-bold text-[#2b5be0] active:opacity-70"
        >
          Customize every detail →
        </button>
      </div>
    </div>
  );
};

/**
 * Song Builder — the guided creation flow. One composition question per screen
 * (language → story → genre → room → theme → purpose → audience → voice → hook), big
 * tappable chips that auto-advance, every step skippable ("Let Song Ghost
 * decide"), then the app puts the puzzle together into a single SongInputs.
 */
const SongBuilder: React.FC<{
  isGenerating: boolean;
  email: string;
  onGenerate: (builtInputs: SongInputs) => void;
}> = ({ isGenerating, email, onGenerate }) => {
  const [stepId, setStepId] = useState<BuilderStepId>('language');
  // The puzzle pieces — '' everywhere means "Song Ghost decides".
  const [language, setLanguage] = useState('English');
  const [genre, setGenre] = useState('');
  const [subGenre, setSubGenre] = useState('');
  const [theme, setTheme] = useState('');
  const [purpose, setPurpose] = useState('');
  const [audience, setAudience] = useState('');
  const [vocals, setVocals] = useState('Female Solo');
  const [instruments, setInstruments] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [story, setStory] = useState('');
  const [storyAnswers, setStoryAnswers] = useState<StoryAnswers>({});
  // Rooms (sub-genres) from the engine; null until fetched — the room step only exists when the genre has rooms.
  const [roomPacks, setRoomPacks] = useState<RoomPacks | null>(null);
  // Per-genre questionnaire worlds (themes/purposes/instruments) from the curriculum.
  const [genreWorlds, setGenreWorlds] = useState<Record<string, GenreWorld> | null>(null);
  // language -> its native genre worlds (English + es/fr/pt from the curriculum)
  const [genresByLang, setGenresByLang] = useState<Record<string, Record<string, GenreWorld>> | null>(null);
  // "Write my own" affordance — one draft box, keyed to the step it's open on.
  const [customFor, setCustomFor] = useState<BuilderStepId | null>(null);
  const [customDraft, setCustomDraft] = useState('');
  // Title ideas: null = not asked yet; [] = asked, nothing usable came back.
  const [titleIdeas, setTitleIdeas] = useState<string[] | null>(null);
  const [titleRoom, setTitleRoom] = useState<{ name: string; note: string } | null>(null);
  const [isTitleLoading, setIsTitleLoading] = useState(false);

  // Fetch the room catalog once. No auth; failure just means the room step never shows.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/api/ai');
        if (!res.ok) return;
        const json = await res.json();
        if (!cancelled && json && typeof json.rooms === 'object' && json.rooms) {
          setRoomPacks(json.rooms as RoomPacks);
        }
        if (!cancelled && json && typeof json.genreBuilder === 'object' && json.genreBuilder) {
          setGenreWorlds(json.genreBuilder as Record<string, GenreWorld>);
        }
        if (!cancelled && json && typeof json.genreBuilderByLang === 'object' && json.genreBuilderByLang) {
          setGenresByLang(json.genreBuilderByLang as Record<string, Record<string, GenreWorld>>);
        }
      } catch {
        // Silent: the builder works fine without sub-genre rooms.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const genreRooms = roomsForGenre(roomPacks, genre);
  const selectedRoom = genreRooms.find((r) => r.name === subGenre) || null;
  // Question logic is genre-logical: each genre's world (from the curriculum) supplies its
  // own themes/purposes/instruments; a picked deep room narrows further. Custom picks
  // (typed answers) bypass the lists entirely.
  // The chosen language decides which genres appear and each genre's world.
  const langCatalog: Record<string, GenreWorld> | null =
    (genresByLang && (genresByLang[language] || genresByLang['English'])) || genreWorlds;
  const genreChips: string[] = langCatalog && Object.keys(langCatalog).length
    ? Object.keys(langCatalog)
    : ENGLISH_GENRES;
  const world: GenreWorld | null = (langCatalog && langCatalog[genre]) || (genreWorlds && genreWorlds[genre]) || null;
  const themeBase = world?.themes?.length ? world.themes : THEME_OPTIONS;
  const roomThemes = selectedRoom?.themes?.length
    ? themeBase.filter((t) => selectedRoom.themes!.includes(t))
    : themeBase;
  const themeOptions = roomThemes.length ? roomThemes : (selectedRoom?.themes || themeBase);
  const purposeBase = world?.purposes?.length ? world.purposes : PURPOSE_OPTIONS;
  const roomPurposes = selectedRoom?.purposes?.length
    ? purposeBase.filter((p) => selectedRoom.purposes!.includes(p))
    : purposeBase;
  const purposeOptions = roomPurposes.length ? roomPurposes : (selectedRoom?.purposes || purposeBase);
  const instrumentOptions = selectedRoom?.instruments?.length
    ? selectedRoom.instruments
    : (world?.instruments || []);
  const steps: BuilderStepId[] = [
    'language',
    'story',
    'genre',
    ...(genreRooms.length ? (['room'] as BuilderStepId[]) : []),
    'theme', 'purpose', 'audience', 'voice',
    ...(instrumentOptions.length ? (['instruments'] as BuilderStepId[]) : []),
    'title',
  ];
  const stepIndex = Math.max(0, steps.indexOf(stepId));
  const isLastStep = stepId === 'title';
  const fullStory = joinStory(story, storyAnswers);

  const goNext = () => { hapticLight(); setCustomFor(null); setCustomDraft(''); setStepId(steps[Math.min(steps.length - 1, stepIndex + 1)]); };
  const goBack = () => { hapticLight(); setCustomFor(null); setCustomDraft(''); setStepId(steps[Math.max(0, stepIndex - 1)]); };

  const pickGenre = (g: string) => {
    setGenre(g);
    setSubGenre(''); // a different genre's room can't carry over
    setInstruments([]);
    // Compute the next step from the NEW genre — the steps array above still holds the old one.
    setStepId(roomsForGenre(roomPacks, g).length ? 'room' : 'theme');
  };

  const buildInputs = (): SongInputs => ({
    ...DEFAULT_INPUTS,
    language,
    genre,
    subGenre,
    theme,
    purpose,
    audience,
    title,
    vocals,
    instrumentation: instruments.join(', '),
    // Don't let the default mood fight the user's story — the story is the law.
    emotion: 'Match the creative direction',
    creativeDirection: fullStory,
  });

  const handleTitleIdeas = async () => {
    if (isTitleLoading) return;
    setIsTitleLoading(true);
    try {
      const result = await suggestTitles(
        { genre, subGenre, theme, purpose, audience, vocals, language, creativeDirection: fullStory },
        email
      );
      // Dedupe defensively (titles are React keys) and cap at 5.
      setTitleIdeas(Array.from(new Set(result.titles.filter((t) => typeof t === 'string' && t.trim()))).slice(0, 5));
      setTitleRoom(result.room || null);
      if (!result.titles.length) {
        toast('No title ideas this time — Rudy will pick one during creation.', 'info');
      }
    } catch (err: any) {
      // Never block creation on titles — surface it and move on.
      toast(`Couldn't get title ideas: ${err?.message || 'please try again.'} You can still create your song.`, 'error');
    } finally {
      setIsTitleLoading(false);
    }
  };

  const headers: Record<BuilderStepId, { title: string; caption: string }> = {
    language: { title: 'What language will it sing in?', caption: 'The lyrics follow your language' },
    genre: { title: "What's your sound?", caption: language === 'English' ? 'Pick a genre or type your own — every question below follows it' : `${language} genres — pick one or type your own` },
    room: { title: 'Pick your room', caption: `The corner of ${genre} this song lives in` },
    theme: { title: 'What is this song about?', caption: 'The heart of the song' },
    purpose: { title: 'What should this song DO?', caption: 'Its job in the room' },
    audience: { title: 'Who is this song speaking to?', caption: 'The point of view' },
    voice: { title: 'Whose voice sings it?', caption: 'Pick the lead vocal' },
    instruments: { title: 'What should we hear?', caption: `${subGenre || genre} instruments — pick up to 3, or skip` },
    story: { title: 'Tell us the real story', caption: 'This is what makes the song yours' },
    title: { title: 'Pick the hook', caption: 'Choose a title, write your own, or let us decide' },
  };
  const header = headers[stepId];

  // Shared chip styles — same visual language as the genre grid.
  const chipBase =
    'w-full p-4 sm:p-5 rounded-3xl border transition-all text-sm sm:text-base leading-tight font-black uppercase tracking-[0.08em] min-h-[56px] flex items-center justify-center text-center break-words';
  const chipIdle = 'bg-white border-[#e3d8c1] text-[#1a1a1a] active:bg-[#faf6ec] active:border-[#2b5be0]';
  const chipPicked = 'bg-[#e7edff] border-[#2b5be0] text-[#2b5be0]';
  const decideIdle = 'bg-[#faf6ec] border-[#e3d8c1] text-[#6b6357] active:border-[#2b5be0] active:text-[#2b5be0]';
  const decidePicked = 'bg-[#e7edff] border-[#2b5be0] text-[#2b5be0]';

  /** "Write my own" — every question accepts a typed answer, and it flows into the song
   * exactly like a chip pick (same field, same weight in the brief). */
  const customAnswer = (step: BuilderStepId, apply: (v: string) => void, placeholder: string) => (
    <div className="mt-3">
      {customFor === step ? (
        <form
          onSubmit={(e) => { e.preventDefault(); const v = customDraft.trim(); if (v) { apply(v); goNext(); } }}
          className="flex gap-2"
        >
          <input
            autoFocus
            value={customDraft}
            onChange={(e) => setCustomDraft(e.target.value)}
            placeholder={placeholder}
            className="flex-1 bg-white border border-[#e3d8c1] rounded-xl px-4 py-3 text-sm text-[#1a1a1a] placeholder:text-[#a99e86] focus:border-[#2b5be0] outline-none"
          />
          <button type="submit" className="px-5 py-3 rounded-xl text-white text-xs font-black uppercase tracking-widest active:opacity-90 transition-all" style={{ background: 'linear-gradient(150deg,#3f78ff,#2b5be0 55%,#6a3cf0)' }}>
            Use it →
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => { setCustomFor(step); setCustomDraft(''); }}
          className="w-full p-3 rounded-xl border border-dashed border-[#d8cdb4] text-[#8a8272] text-xs font-black uppercase tracking-widest active:border-[#2b5be0] active:text-[#2b5be0] transition-all"
        >
          ✍️ Write my own
        </button>
      )}
    </div>
  );

  /** Chip list for the simple option steps: "Let Rudy decide" first, picks auto-advance. */
  const optionChips = (step: BuilderStepId, options: string[], value: string, pick: (v: string) => void, customPlaceholder: string) => (
    <div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => { pick(''); goNext(); }}
          className={`${chipBase} ${value === '' ? decidePicked : decideIdle}`}
        >
          {LET_GHOST_DECIDE}
        </button>
        {options.map((opt) => (
          <button
            key={opt}
            type="button"
            onClick={() => { pick(opt); goNext(); }}
            className={`${chipBase} ${value === opt ? chipPicked : chipIdle}`}
          >
            {opt}
          </button>
        ))}
      </div>
      {customAnswer(step, pick, customPlaceholder)}
    </div>
  );

  return (
    <div className="w-full max-w-4xl mx-auto px-4 pt-10 md:pt-16 pb-24 animate-fade-in">
      {/* Back — progress dots — Skip. Back and Skip always reachable; chips auto-advance. */}
      <div className="flex items-center justify-between mb-8">
        {stepIndex > 0 ? (
          <button
            type="button"
            onClick={goBack}
            className="text-xs font-black uppercase tracking-widest text-[#8a8272] active:text-[#1a1a1a] transition-colors"
          >
            ← Back
          </button>
        ) : (
          <span className="w-14" aria-hidden="true" />
        )}
        <div className="flex items-center gap-2" aria-label={`Step ${stepIndex + 1} of ${steps.length}`}>
          {steps.map((s, i) => (
            <span
              key={s}
              className={`h-2 rounded-full transition-all ${
                i === stepIndex ? 'w-6 bg-[#2b5be0]' : i < stepIndex ? 'w-2 bg-[#2b5be0]/50' : 'w-2 bg-[#e3d8c1]'
              }`}
            />
          ))}
        </div>
        {!isLastStep ? (
          <button
            type="button"
            onClick={goNext}
            title={LET_GHOST_DECIDE}
            className="text-xs font-black uppercase tracking-widest text-[#8a8272] active:text-[#1a1a1a] transition-colors"
          >
            Skip →
          </button>
        ) : (
          <span className="w-14" aria-hidden="true" />
        )}
      </div>

      <div className="text-center mb-10">
        <h2 className="heading-display text-3xl md:text-5xl font-black tracking-tighter mb-3" style={{ color: '#1a1a1a' }}>{header.title}</h2>
        <p className="text-[#8a8272] font-black uppercase tracking-[0.14em] md:tracking-[0.28em] text-[10px] md:text-xs">{header.caption}</p>
      </div>

      {stepId === 'language' && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {LANGUAGE_OPTIONS.map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => {
                if (l !== language) { setGenre(''); setSubGenre(''); setInstruments([]); setTheme(''); setPurpose(''); }
                setLanguage(l); goNext();
              }}
              className={`${chipBase} ${language === l ? chipPicked : chipIdle}`}
            >
              {l}
            </button>
          ))}
        </div>
      )}

      {stepId === 'genre' && (
        <div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {genreChips.map((g) => (
              <button
                key={g}
                onClick={() => pickGenre(g)}
                className={`${chipBase} ${genre === g ? chipPicked : chipIdle}`}
              >
                {g}
              </button>
            ))}
          </div>
          {customAnswer('genre', (v) => pickGenre(v), 'e.g. Bachata, Amapiano, Neo-grunge…')}
        </div>
      )}

      {stepId === 'room' && (
        <div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => { setSubGenre(''); setInstruments([]); goNext(); }}
            className={`w-full p-4 sm:p-5 rounded-3xl border text-left transition-all ${subGenre === '' ? decidePicked : decideIdle}`}
          >
            <span className="block font-black uppercase tracking-[0.08em] text-sm sm:text-base">{LET_GHOST_DECIDE}</span>
            <span className="mt-1 block text-xs text-[#8a8272] leading-relaxed">We read your story and pick the room that fits it best.</span>
          </button>
          {genreRooms.map((room) => (
            <button
              key={room.id || room.name}
              type="button"
              onClick={() => { setSubGenre(room.name); setInstruments([]); goNext(); }}
              className={`w-full p-4 sm:p-5 rounded-3xl border text-left transition-all ${
                subGenre === room.name ? chipPicked : chipIdle
              }`}
            >
              <span className="block font-black text-sm sm:text-base">{room.name}</span>
              <span className="mt-1 block text-xs text-[#8a8272] leading-relaxed">{room.oneLine}</span>
            </button>
          ))}
          </div>
          {customAnswer('room', (v) => { setSubGenre(v); setInstruments([]); }, 'Name the style in your words…')}
        </div>
      )}

      {stepId === 'theme' && optionChips('theme', themeOptions, theme, setTheme, 'What is this song about, in your words…')}
      {stepId === 'purpose' && optionChips('purpose', purposeOptions, purpose, setPurpose, 'What should this song do…')}
      {stepId === 'audience' && optionChips('audience', AUDIENCE_OPTIONS, audience, setAudience, 'Who is it speaking to…')}

      {stepId === 'instruments' && (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => { setInstruments([]); goNext(); }}
              className={`${chipBase} ${instruments.length === 0 ? decidePicked : decideIdle}`}
            >
              {LET_GHOST_DECIDE}
            </button>
            {instrumentOptions.map((inst) => {
              const picked = instruments.includes(inst);
              return (
                <button
                  key={inst}
                  type="button"
                  onClick={() =>
                    setInstruments((prev) =>
                      prev.includes(inst) ? prev.filter((x) => x !== inst) : prev.length >= 3 ? prev : [...prev, inst]
                    )
                  }
                  className={`${chipBase} ${picked ? chipPicked : chipIdle}`}
                >
                  {inst}
                </button>
              );
            })}
          </div>
          {customAnswer('instruments', (v) => setInstruments((prev) => (prev.includes(v) || prev.length >= 3 ? prev : [...prev, v])), 'e.g. steel pan, talkbox, 12-string…')}
          {instruments.length > 0 && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={goNext}
                className="px-8 py-3 rounded-xl text-white text-xs font-black uppercase tracking-widest active:opacity-90 transition-all"
                style={{ background: 'linear-gradient(150deg,#3f78ff,#2b5be0 55%,#6a3cf0)', boxShadow: '0 14px 30px rgba(47,91,224,0.3)' }}
              >
                Continue with {instruments.length} →
              </button>
            </div>
          )}
        </div>
      )}

      {stepId === 'voice' && (
        <div className="flex justify-center gap-2">
          {VOICE_OPTIONS.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => { setVocals(v); goNext(); }}
              className={`px-4 py-2.5 rounded-xl text-[11px] font-black uppercase tracking-widest border transition-all ${
                vocals === v ? 'bg-[#e7edff] border-[#2b5be0] text-[#2b5be0] shadow-sm' : 'bg-white border-[#e3d8c1] text-[#6b6357] active:bg-[#faf6ec]'
              }`}
            >
              {v}
            </button>
          ))}
        </div>
      )}

      {stepId === 'story' && (
        <div className="flex flex-col gap-6">
          <textarea
            autoFocus
            aria-label="Your story"
            value={story}
            onChange={(e) => setStory(e.target.value)}
            rows={6}
            placeholder="Tell it like you would tell a friend. Small, ordinary details make the best lines."
            className="w-full bg-white border-2 border-[#e3d8c1] rounded-[1.5rem] md:rounded-[2rem] p-6 md:p-8 text-base md:text-lg leading-relaxed text-[#1a1a1a] placeholder:text-[#a99e86] focus:border-[#2b5be0] outline-none resize-none shadow-[0_10px_30px_rgba(90,70,30,0.06)]"
          />

          <StoryQuestions story={story} answers={storyAnswers} onChange={setStoryAnswers} />
          <button
            type="button"
            onClick={goNext}
            className="w-full py-5 rounded-[1.5rem] text-sm font-black uppercase tracking-widest text-white active:scale-[0.99] transition-all"
            style={{ background: 'linear-gradient(150deg,#3f78ff,#2b5be0 55%,#6a3cf0)', boxShadow: '0 14px 30px rgba(47,91,224,0.3)' }}
          >
            {fullStory ? 'Continue' : 'Continue without a story'}
          </button>
        </div>
      )}

      {stepId === 'title' && (
        <div className="flex flex-col gap-6">
          <input
            aria-label="Your own title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={80}
            placeholder="Your own title, or leave empty"
            className="w-full bg-white border border-[#e3d8c1] rounded-xl px-5 py-4 text-base text-[#1a1a1a] placeholder:text-[#a99e86] focus:border-[#2b5be0] outline-none"
          />
          {!fullStory && (
            <p className="text-center text-sm text-[#8a5a00]">
              There's no story yet, so this song could be about anyone.{' '}
              <button type="button" onClick={() => setStepId('story')} className="underline font-bold active:text-[#1a1a1a]">
                Add a story
              </button>
            </p>
          )}

          <div className="flex justify-center">
            <button
              type="button"
              onClick={handleTitleIdeas}
              disabled={isTitleLoading}
              className="px-5 py-3 rounded-xl bg-white border border-[#e3d8c1] text-[#6b6357] text-xs font-black uppercase tracking-widest active:border-[#2b5be0] active:text-[#2b5be0] transition-all disabled:opacity-60 flex items-center gap-2"
            >
              {isTitleLoading && (
                <span className="inline-block w-4 h-4 border-2 border-[#2b5be0]/30 border-t-[#2b5be0] rounded-full animate-spin" aria-hidden="true" />
              )}
              {isTitleLoading ? 'Thinking…' : fullStory ? 'Get hook ideas from my story' : 'Get hook ideas'}
            </button>
          </div>

          {titleIdeas !== null && (
            <div className="flex flex-col gap-3">
              {titleRoom && (
                <p className="text-center text-sm text-[#6b6357]">
                  Your song will live in: <span className="text-[#2b5be0] font-bold">{titleRoom.name}</span>
                  {titleRoom.note && <span className="block text-xs text-[#8a8272] mt-1">{titleRoom.note}</span>}
                </p>
              )}
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setTitle('')}
                  className={`px-4 py-2.5 rounded-xl text-sm font-bold transition-all border ${
                    title === '' ? decidePicked : decideIdle
                  }`}
                >
                  Let Rudy pick
                </button>
                {titleIdeas.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTitle(t)}
                    className={`px-4 py-2.5 rounded-xl text-sm font-bold transition-all border ${
                      title === t ? chipPicked : chipIdle
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            onClick={() => onGenerate(buildInputs())}
            disabled={isGenerating}
            className="w-full py-6 md:py-7 px-4 rounded-[2rem] text-[15px] md:text-xl font-black text-white uppercase tracking-[0.06em] md:tracking-[0.2em] transition-all active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
            style={{ background: 'linear-gradient(150deg,#3f78ff,#2b5be0 55%,#6a3cf0)', boxShadow: '0 14px 30px rgba(47,91,224,0.3)' }}
          >
            {isGenerating ? 'GENERATING…' : `CREATE MY SONG (${COSTS.GENERATE_SONG} CREDITS)`}
          </button>
        </div>
      )}
    </div>
  );
};

export const App: React.FC = () => {
  // Show the brand intro once per browser session — refreshes skip it, a fresh visit
  // still gets the moment. Previously it replayed on every page load.
  const [introComplete, setIntroComplete] = useState<boolean>(() => {
    try { return typeof window !== 'undefined' && window.sessionStorage.getItem('sg_intro_seen') === '1'; }
    catch { return false; }
  });
  const [session, setSession] = useState<any>(null);
  // True when signed in as an anonymous guest (5.1.1: try the app without registering).
  const [isGuest, setIsGuest] = useState(false);
  const [headerAvatarUrl, setHeaderAvatarUrl] = useState<string | null>(null);
  const [view, setView] = useState<AppView>(AppView.AUTH);
  const [step, setStep] = useState<AppStep>(AppStep.FAST_TRACK);
  const [inputs, setInputs] = useState<SongInputs>(DEFAULT_INPUTS);
  const [generatedSong, setGeneratedSong] = useState('');
  const [albumArt, setAlbumArt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const generationInFlightRef = useRef(false);
  // Lets the user cancel an in-flight generation from the generating screen.
  const abortGenerationRef = useRef<AbortController | null>(null);
  // B2 debounce: guards the session-expired handler so a burst of parallel 401s
  // triggers exactly ONE signOut()+toast until the next successful login.
  const sessionExpiredHandlingRef = useRef(false);
  // Latest credit balance, readable inside long-lived listeners (purchase refresh)
  // without re-registering them on every balance change.
  const creditsRef = useRef(0);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [generationStageIndex, setGenerationStageIndex] = useState(0);
  const [generationLog, setGenerationLog] = useState<string[]>([]);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [communityCode, setCommunityCode] = useState('');
  const [showCommunityCode, setShowCommunityCode] = useState(false);
  const [communityCodeValidated, setCommunityCodeValidated] = useState(false);
  const [communityCodeError, setCommunityCodeError] = useState<string | null>(null);
  const [, setPendingTier] = useState<string | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSignUpMode, setIsSignUpMode] = useState(false);
  const [loadedSongId, setLoadedSongId] = useState<string | null>(null);
  const [credits, setCredits] = useState<number>(0);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [utilitySection, setUtilitySection] = useState<UtilitySection>('invite');
  const [utilityReturnView, setUtilityReturnView] = useState<AppView>(AppView.LANDING);
  const [termsReturnView, setTermsReturnView] = useState<AppView>(AppView.AUTH);
  // Which ProfileView tab to open on. The landing "Discography" row deep-links
  // straight to the saved-songs list; other entry points use ProfileView's own default.
  const [profileInitialTab, setProfileInitialTab] = useState<string | undefined>(undefined);

  // Paste / Import State
  const [isPasteMode, setIsPasteMode] = useState(false);
  const [pasteContent, setPasteContent] = useState('');
  // Catalog for the paste/import genre + room pickers (mirrors SongBuilder's /api/ai fetch,
  // so an import carries a real room/genre the curriculum engine can structure it into).
  const [importRoomPacks, setImportRoomPacks] = useState<RoomPacks | null>(null);
  const [importGenresByLang, setImportGenresByLang] = useState<Record<string, Record<string, GenreWorld>> | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/api/ai');
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled) return;
        if (json?.rooms && typeof json.rooms === 'object') setImportRoomPacks(json.rooms as RoomPacks);
        if (json?.genreBuilderByLang && typeof json.genreBuilderByLang === 'object') {
          setImportGenresByLang(json.genreBuilderByLang as Record<string, Record<string, GenreWorld>>);
        }
      } catch { /* pickers fall back to the English genre list */ }
    })();
    return () => { cancelled = true; };
  }, []);
  // Options for the paste-modal pickers, derived from the chosen language + genre.
  const importLang = inputs.language || 'English';
  const importGenreChips: string[] = (() => {
    const cat = importGenresByLang?.[importLang] || importGenresByLang?.['English'];
    const keys = cat ? Object.keys(cat) : [];
    return keys.length ? keys : ENGLISH_GENRES;
  })();
  const importRooms = roomsForGenre(importRoomPacks, inputs.genre || '');

  const resetGenerationTelemetry = (initialMessage: string) => {
    setLoadingMessage(initialMessage);
    setGenerationStageIndex(0);
    setGenerationLog([initialMessage]);
  };

  const updateGenerationTelemetry = (message: string) => {
    const clean = (message || '').trim();
    if (!clean) return;
    setLoadingMessage(clean);
    setGenerationLog(prev => {
      if (prev[prev.length - 1] === clean) return prev;
      const next = [...prev, clean];
      return next.slice(-7);
    });
    const lower = clean.toLowerCase();
    const idx = GENERATION_STAGES.findIndex(stage => stage.keywords.some(k => lower.includes(k)));
    if (idx >= 0) setGenerationStageIndex(prev => Math.max(prev, idx));
  };

  const handleOAuthProvider = (provider: string) => {
    if (isAuthLoading) return;
    setAuthError(null);
    startProviderSignIn(provider);
  };

  // Native-only: Sign in with Apple via the OS sheet (services/authService.signInWithApple),
  // as opposed to handleOAuthProvider's web full-page redirect. Mirrors the oauth_token
  // bootstrap success path below (session set, pending community tier applied, credits +
  // avatar loaded, routed to LANDING). A user-cancelled sheet rejects with Apple's native
  // ASAuthorizationError (code 1001 — the default NSError text doesn't always say "cancel",
  // it reads like "...AuthorizationError error 1001."), so we treat that as a silent
  // no-op rather than surfacing an error banner.
  const handleNativeAppleSignIn = async () => {
    if (isAuthLoading) return;
    setAuthError(null);
    setIsAuthLoading(true);
    try {
      const { data, error } = await signInWithApple();
      if (error) throw error;
      if (data?.session) {
        // A real Apple sign-in supersedes any guest session.
        setIsGuest(false);
        clearGuestFlag();
        // Apply pending tier from community code if validated
        const savedTier = localStorage.getItem('sg_pending_tier');
        if (savedTier === 'skool') {
          try {
            await apiFetch('/api/db', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'db', dbAction: 'setProfileTier', payload: { email: data.session.user.email, tier: 'skool' } }),
            });
            localStorage.removeItem('sg_pending_tier');
          } catch (e) { console.error('Failed to set tier:', e); }
        }
        setSession(data.session);
        setView(AppView.LANDING);
        const c = await getUserCredits(data.session.user.email || '');
        setCredits(c);
        await loadHeaderAvatar(data.session.user.email || '');
      }
    } catch (e: any) {
      const message = String(e?.message || '');
      const isCancel = /cancel/i.test(message) || /\b1001\b/.test(message);
      if (!isCancel) {
        setAuthError(message || 'Apple sign in failed');
      }
    } finally {
      setIsAuthLoading(false);
    }
  };

  const loadCredits = async () => {
     if (session?.user?.email) {
         const c = await getUserCredits(session.user.email || '');
         setCredits(c);
     }
  };

  const loadHeaderAvatar = async (email?: string) => {
    if (!email) {
      setHeaderAvatarUrl(null);
      return;
    }
    try {
      const profile = await getUserProfile(email);
      setHeaderAvatarUrl(profile?.avatar_url || null);
    } catch {
      setHeaderAvatarUrl(null);
    }
  };

  // Members no longer bring their own Gemini key, so don't leave old ones on the phone.
  useEffect(() => {
    try { window.localStorage.removeItem('songghost_gemini_api_key'); } catch { /* storage blocked */ }
  }, []);


  // Session expiry: when apiFetch sees a 401 with X-Session-Invalid (missing or
  // expired session bearer — e.g. an existing web user who has no token yet), it
  // fires this event. Sign out cleanly and route to AUTH so re-login mints a new
  // token. Graceful: a clear "session expired, sign in again" — no white screen.
  useEffect(() => {
    const handler = () => {
      // B2: a burst of parallel apiFetch 401s all fire this event. Run the
      // sign-out + toast ONCE; the flag resets on the next successful login.
      if (sessionExpiredHandlingRef.current) return;
      sessionExpiredHandlingRef.current = true;
      signOut().then(() => {
        setSession(null);
        setCredits(0);
        setHeaderAvatarUrl(null);
        setView(AppView.AUTH);
        toast('Your session expired. Please sign in again.', 'info');
      });
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, handler);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handler);
  }, []);

  // Keep creditsRef in sync so long-lived listeners can read the current balance.
  useEffect(() => { creditsRef.current = credits; }, [credits]);

  // A fresh session (successful login) re-arms the session-expired debounce.
  useEffect(() => {
    if (session) sessionExpiredHandlingRef.current = false;
  }, [session]);

  // Keep-awake during GENERATING (docs/PLAN.md "Generation resilience"): hold a
  // wake lock so iOS doesn't suspend the WKWebView and kill the in-flight SSE
  // stream. Native-only (no-op on web); released on exit/complete/error/unmount.
  useEffect(() => {
    if (step === AppStep.GENERATING) {
      keepAwake();
    } else {
      allowSleep();
    }
    return () => { allowSleep(); };
  }, [step]);

  // Purchase refresh (#7): after a native purchase/restore/renewal RevenueCat
  // fires a CustomerInfo update. The webhook credit grant can lag a second or
  // two, so bounded-poll the balance until it rises, then update the UI — no
  // manual refresh needed. No-op on web.
  useEffect(() => {
    const email = session?.user?.email;
    if (!email || !isNative()) return;
    // NO SDK warmup here — deliberately. Early init at sign-in (builds 18-22)
    // is exactly what wedged purchases on-device: a hung early configure was
    // inherited by the paywall. Build 16 semantics (lazy init at the paywall,
    // time-boxed + self-resetting in entitlementService) are the ones that
    // provably worked.
    const unsubscribe = onPurchaseCompleted(async () => {
      const before = creditsRef.current;
      const updated = await refreshEntitlements(email, {
        previousBalance: before,
        tries: 5,
        intervalMs: 2000,
      });
      if (typeof updated === 'number') {
        setCredits(updated);
        // Only claim success when the balance actually rose — the webhook grant
        // can lag (or fail); a "credits added" toast on a stale balance is a lie.
        if (updated > before) {
          hapticSuccess();
          toast('Purchase complete — credits added.', 'success');
        }
      }
    });
    return unsubscribe;
  }, [session?.user?.email]);



  useEffect(() => {
    const bootstrap = async () => {
      const search = new URLSearchParams(window.location.search);
      const oauthToken = search.get('oauth_token');
      const oauthError = search.get('oauth_error');

      if (oauthError) {
        setAuthError(`OAuth sign in failed: ${oauthError}`);
        search.delete('oauth_error');
        const q = search.toString();
        window.history.replaceState({}, '', q ? `/?${q}` : '/');
      }

      if (oauthToken) {
        setIsAuthLoading(true);
        try {
          const { data, error } = await signInWithOAuthToken(oauthToken);
          if (error) throw error;
          if (data?.session) {
            // Apply pending tier from community code if validated
            const savedTier = localStorage.getItem('sg_pending_tier');
            if (savedTier === 'skool') {
              try {
                await apiFetch('/api/db', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action: 'db', dbAction: 'setProfileTier', payload: { email: data.session.user.email, tier: 'skool' } }),
                });
                localStorage.removeItem('sg_pending_tier');
              } catch (e) { console.error('Failed to set tier:', e); }
            }
            setSession(data.session);
            setView(AppView.LANDING);
            const c = await getUserCredits(data.session.user.email || '');
            setCredits(c);
            await loadHeaderAvatar(data.session.user.email || '');
          }
        } catch (e: any) {
          setAuthError(e?.message || 'OAuth sign in failed');
          setView(AppView.AUTH);
        } finally {
          setIsAuthLoading(false);
          search.delete('oauth_token');
          const q = search.toString();
          window.history.replaceState({}, '', q ? `/?${q}` : '/');
        }
        return;
      }

      const sess = await getSession();
      setSession(sess);
      if (sess) {
        isGuestSession().then(setIsGuest); // restore guest state across launches
        setView(AppView.LANDING); // Default to Landing Dashboard
        getUserCredits(sess.user.email || '').then(c => setCredits(c));
        loadHeaderAvatar(sess.user.email || '');

        const status = search.get('status');
        const sessionId = search.get('session_id');
        if (status === 'success') {
          try {
            if (sessionId) {
              await apiFetch('/api/checkout-complete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId }),
              });
            }
            const c = await getUserCredits(sess.user.email || '');
            setCredits(c);
            toast('Payment successful — credits posted to your account.', 'success');
          } catch {
            const c = await getUserCredits(sess.user.email || '');
            setCredits(c);
            toast('Payment received. Credits are being finalized — refresh in a moment.', 'info');
          } finally {
            window.history.replaceState({}, '', '/');
          }
        }
      } else {
        setView(AppView.AUTH);
        setHeaderAvatarUrl(null);
      }
    };

    bootstrap();
  }, []);



  const handleGenerate = async (overrideInputs?: SongInputs) => {
      if (!session) return;
      if (generationInFlightRef.current) return;
      generationInFlightRef.current = true;
      // Guard: DOM event objects can arrive here via onClick={onGenerate}; only accept
      // a real SongInputs override (the Song Builder passes one explicitly).
      const overrides = overrideInputs && typeof overrideInputs === 'object' && 'genre' in overrideInputs ? overrideInputs : undefined;
      if (overrides) setInputs(overrides);
      const sourceInputs = overrides || inputs;
      // Where to land if generation fails — back to the lane the user came from.
      const returnStep = AppStep.FAST_TRACK;
      const cleanedInputs = sanitizeUnknown(sourceInputs, LONG_TEXT);

      // Fetched once here and passed to generateSong below.
      let profile: UserProfile | null = null;
      try {
          profile = await getUserProfile(session.user.email || '');
      } catch {
          // Non-fatal: a song can be written without the profile.
      }

      const afford = await checkAffordability(session.user.email || '', COSTS.GENERATE_SONG);
      if (!afford.ok) {
          generationInFlightRef.current = false;
          if (afford.reason === 'offline') {
              // Don't send an offline user to the paywall — it's a connection issue, not an empty wallet.
              toast("Can't reach the server — check your connection and try again.", 'error');
          } else {
              toast('Even ghosts need fuel — top up to keep the hooks coming.', 'error');
              setView(AppView.PRICING);
          }
          return;
      }

      // Immediate UI reduction for better UX
      setCredits(prev => Math.max(0, prev - COSTS.GENERATE_SONG));

      setIsLoading(true);
      resetGenerationTelemetry("Rudy is listening...");
      setStep(AppStep.GENERATING);
      setGeneratedSong(''); // clear stale lyrics so the live-draft panel starts empty
      setLoadedSongId(null);
      setAlbumArt(null);

      const abort = new AbortController();
      abortGenerationRef.current = abort;
      try {
          const generator = generateSong(cleanedInputs, session.user.email || '', profile, abort.signal);

          for await (const chunk of generator) {
              if (typeof chunk === 'string' && chunk.startsWith('__STATUS__:')) {
                  updateGenerationTelemetry(chunk.replace('__STATUS__:', '').trim() || 'Processing...');
                  continue;
              }
              setGeneratedSong(chunk);
          }
          // Credits were spent SERVER-side before generation (server-authoritative,
          // /api/ai). Reconcile the UI to the true post-spend balance — this
          // replaces the removed client deductCredits double-charge.
          await loadCredits();
          setStep(AppStep.SONG_DISPLAYED);
          hapticSuccess();
      } catch (err: any) {
          console.error(err);
          // Reconcile the true balance: the optimistic reduction is corrected, and
          // a charged-then-failed generation is refunded server-side.
          loadCredits();
          if (err?.canceled) {
              // User cancelled from the generating screen — no error, just go back.
              setStep(returnStep);
          } else if (err?.code === 'insufficient_credits' || err?.status === 402) {
              // Server refused the spend (out of credits) — route to the paywall.
              toast('Even ghosts need fuel — top up to keep the hooks coming.', 'error');
              setView(AppView.PRICING);
          } else {
              toast(`Generation failed: ${err.message} You weren't charged.`, { kind: 'error', actionLabel: 'Retry', onAction: () => handleGenerate() });
              setStep(returnStep);
          }
      } finally {
          setIsLoading(false);
          generationInFlightRef.current = false;
          abortGenerationRef.current = null;
      }
  };

  // Cancel an in-flight generation from the generating screen.
  const handleCancelGeneration = () => {
      hapticLight();
      abortGenerationRef.current?.abort();
  };

  const handleStartOver = () => {
      setInputs(DEFAULT_INPUTS);
      setGeneratedSong('');

      setAlbumArt(null);
      setLoadedSongId(null);
      setStep(AppStep.FAST_TRACK);
      setView(AppView.STUDIO);
  };

  const openUtility = (section: UtilitySection, from: AppView) => {
    setUtilitySection(section);
    setUtilityReturnView(from);
    setView(AppView.HELP);
    setIsMenuOpen(false);
  };

  const persistSong = async (
    title: string,
    prompt: string,
    lyrics: string,
    art?: string,
    social?: any
  ) => {
    if (!session) return null;
    const result: any = await saveSong(
      session.user.email || "",
      title,
      prompt,
      lyrics,
      art,
      social,
      loadedSongId || undefined
    );
    const persistedId =
      result?.data?.[0]?.id ||
      result?.data?.id ||
      result?.id ||
      null;
    if (persistedId) setLoadedSongId(String(persistedId));
    return persistedId;
  };

  const isStorageLimitError = (err: any) =>
      /STORAGE LIMIT REACHED/i.test(String(err?.message || ''));

  const handleSave = async (title: string, prompt: string, lyrics: string, art?: string, social?: any) => {
      if (!session) { toast('Please sign in to save your session.', 'error'); return; }
      try {
          await persistSong(title, prompt, lyrics, art, social);
          toast('Session saved to library!', 'success');
      } catch (err: any) {
          if (isStorageLimitError(err)) {
              // 25-song cap: tell them plainly with a direct path to free a slot.
              toast(err.message, { kind: 'error', actionLabel: 'Open library', onAction: () => setView(AppView.PROFILE) });
          } else {
              toast('Could not save your session: ' + String(err?.message || 'please try again.'), 'error');
          }
      }
  };

  const handleAutoSaveArt = async (title: string, prompt: string, lyrics: string, art?: string) => {
      if (!session) return;
      try {
          await persistSong(title, prompt, lyrics, art, undefined);
      } catch (err: any) {
          // Auto-save must never crash the art flow. Surface the cap (the user's work
          // isn't actually saved), but stay quiet on transient errors — the explicit
          // Save button will report those.
          if (isStorageLimitError(err)) {
              toast(`${err.message} Your artwork was generated but not saved yet.`, { kind: 'error', actionLabel: 'Open library', onAction: () => setView(AppView.PROFILE) });
          } else {
              console.error('Auto-save failed:', err?.message || err);
          }
      }
  };

  // "Continue as Guest" — provision an anonymous account and enter the app so
  // the core songwriting feature is reachable without registering (5.1.1).
  const handleGuest = async () => {
      setAuthError(null);
      setIsAuthLoading(true);
      try {
          const { data, error } = await signInAsGuest();
          if (error) throw error;
          if (data?.session) {
            setIsGuest(true);
            setSession(data.session);
            setView(AppView.LANDING);
            const c = await getUserCredits(data.session.user.email || '');
            setCredits(c);
          }
      } catch (e: any) {
          setAuthError(e?.message || 'Could not start guest session');
      } finally {
          setIsAuthLoading(false);
      }
  };

  const handleAuth = async (e: React.FormEvent) => {
      e.preventDefault();
      // A real sign-in supersedes any guest session.
      setIsGuest(false);
      clearGuestFlag();
      const cleanEmail = sanitizeEmail(authEmail);
      const cleanPassword = sanitizeText(authPassword, 200);
      const cleanReferral = sanitizeText(referralCode, 64);
      if (!cleanEmail || !cleanPassword) return;
      setAuthError(null);
      setIsAuthLoading(true);
      try {
          const { data, error } = isSignUpMode
            ? await signUp(cleanEmail, cleanPassword, cleanReferral)
            : await signIn(cleanEmail, cleanPassword);
          if (error) throw error;
          if (data?.session) {
            // Apply pending tier from community code if validated
            const savedTier = localStorage.getItem('sg_pending_tier');
            if (savedTier === 'skool') {
              try {
                await apiFetch('/api/db', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action: 'db', dbAction: 'setProfileTier', payload: { email: data.session.user.email, tier: 'skool' } }),
                });
                localStorage.removeItem('sg_pending_tier');
              } catch (e) { console.error('Failed to set tier:', e); }
            }
            setSession(data.session);
            setView(AppView.LANDING);
            const c = await getUserCredits(data.session.user.email || '');
            setCredits(c);
          }
      } catch (e: any) {
          setAuthError(e?.message || 'Authentication failed');
      } finally {
          setIsAuthLoading(false);
      }
  };

  // Handle manual paste import with intelligent structuring
  const handlePasteImport = async () => {
      const cleanPasteContent = sanitizeText(pasteContent, 12000);
      if (!cleanPasteContent.trim()) return;

      if (!session) return;
      if (generationInFlightRef.current) return;
      generationInFlightRef.current = true;
      const cleanedInputs = sanitizeUnknown(inputs, LONG_TEXT);

      // Fetched once here and reused below.
      let profile: UserProfile | null = null;
      try {
          profile = await getUserProfile(session.user.email || '');
      } catch {
          // Non-fatal: the import works without the profile.
      }

      // Cost of "Structuring" is treated as a FULL GENERATION (5 credits) as it builds the song.
      const afford = await checkAffordability(session.user.email || '', COSTS.GENERATE_SONG);
      if (!afford.ok) {
          generationInFlightRef.current = false;
          if (afford.reason === 'offline') {
              toast("Can't reach the server — check your connection and try again.", 'error');
          } else {
              toast('Even ghosts need fuel — top up to keep the hooks coming.', 'error');
              setView(AppView.PRICING);
          }
          return;
      }

      setIsLoading(true);
      resetGenerationTelemetry("Analyzing Structure & Formatting...");
      setStep(AppStep.GENERATING);
      setIsPasteMode(false); // Close the modal
      setView(AppView.STUDIO); // Switch context to studio

      const abort = new AbortController();
      abortGenerationRef.current = abort;
      try {
          const generator = structureImportedSong(cleanPasteContent, session.user.email || '', cleanedInputs, profile, abort.signal);

          for await (const chunk of generator) {
              if (typeof chunk === 'string' && chunk.startsWith('__STATUS__:')) {
                  updateGenerationTelemetry(chunk.replace('__STATUS__:', '').trim() || 'Processing...');
                  continue;
              }
              setGeneratedSong(chunk);
          }
          // Credits were spent SERVER-side before structuring (server-authoritative,
          // /api/ai). Reconcile the UI to the true balance — replaces the removed
          // client deductCredits double-charge.
          await loadCredits();

          setInputs(DEFAULT_INPUTS);
          setAlbumArt(null);
          setLoadedSongId(null);
          setStep(AppStep.SONG_DISPLAYED);
      } catch (e: any) {
          console.error(e);
          loadCredits(); // reconcile (server refunds a charged-then-failed structuring)
          if (e?.canceled) {
              // User cancelled from the generating screen — quietly return to create.
              setStep(AppStep.FAST_TRACK);
          } else if (e?.code === 'insufficient_credits' || e?.status === 402) {
              toast('Even ghosts need fuel — top up to keep the hooks coming.', 'error');
              setView(AppView.PRICING);
              setStep(AppStep.FAST_TRACK);
          } else {
              toast('Import failed: ' + e.message, 'error');
              setView(AppView.LANDING);
              setStep(AppStep.FAST_TRACK); // Fallback
          }
      } finally {
          setIsLoading(false);
          abortGenerationRef.current = null;
          setPasteContent('');
          generationInFlightRef.current = false;
      }
  };

  if (!introComplete) {
    return <IntroAnimation onComplete={() => {
      try { window.sessionStorage.setItem('sg_intro_seen', '1'); } catch {}
      setIntroComplete(true);
    }} />;
  }

  if (!session || view === AppView.AUTH) {
    return (
      <>
        {/* Scrollable (not justify-center + overflow-hidden): a tall form would
            otherwise clip its bottom — incl. the compliance-critical guest button
            — with no way to reach it. my-auto centers it when it fits. */}
        <div className="min-h-screen flex flex-col items-center py-6 px-3 sm:px-4 relative overflow-y-auto safe-top safe-bottom safe-x" style={{ background: '#F7F3EA' }}>
          <div className="relative z-10 my-auto w-full max-w-xl rounded-[2rem] border border-[#eadfca] bg-white shadow-[0_20px_60px_rgba(90,70,30,0.12)] overflow-hidden" style={{ color: '#1a1a1a' }}>
          <div className="p-6 sm:p-9">
            <div className="flex justify-center mb-4"><Rudy size={84} variant="art" /></div>
            <h1 className="heading-display text-3xl sm:text-4xl font-black text-center tracking-tight mb-3">Write. Refine. Release.</h1>
            <p className="text-center text-[#6b6357] text-base sm:text-lg mb-2">Song Ghost helps you draft lyrics, polish structure, and generate cover art in a cohesive style.</p>
            <p className="text-center text-[#8a8272] text-xs font-black uppercase tracking-[0.18em] mb-8">{isSignUpMode ? 'Create your Song Ghost account' : 'Sign in to Song Ghost'}</p>

            <>
              {/* Community Code is a web-only Skool-community perk. Removed from
                  the iOS app (App Store 2.1 — reviewer asked what it unlocks; it
                  only granted a larger free-credit allowance, no features). */}
              {isNative() ? null : communityCodeValidated ? (
                <div className="mb-6 rounded-xl border border-emerald-500/50 bg-emerald-50 px-5 py-4 text-center animate-fade-in">
                  <p className="text-emerald-700 font-black text-sm uppercase tracking-widest mb-1">Community Access Unlocked</p>
                  <p className="text-emerald-600 text-xs font-semibold">You're signed up as a community member</p>
                </div>
              ) : showCommunityCode ? (
                <div className="mb-6 animate-fade-in rounded-xl border border-[#c9d3f5] bg-[#eef2ff] p-3">
                  <p className="text-[#2b5be0] text-xs font-black uppercase tracking-[0.18em] mb-2">Community Code</p>
                  <div className="flex gap-2 mb-2">
                    <input
                      type="text"
                      placeholder="Enter community code"
                      value={communityCode}
                      onChange={(e) => { setCommunityCode(e.target.value.toUpperCase()); setCommunityCodeError(null); }}
                      className="flex-1 bg-white border border-[#c9d3f5] p-3 rounded-xl text-[#1a1a1a] outline-none focus:border-[#2b5be0] text-sm placeholder:text-[#a99e86] transition-all uppercase tracking-widest"
                    />
                    <button
                      type="button"
                      disabled={!communityCode.trim() || isAuthLoading}
                      onClick={async () => {
                        setIsAuthLoading(true);
                        setCommunityCodeError(null);
                        try {
                          const res = await apiFetch('/api/auth', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ action: 'validateCommunityCode', code: communityCode.trim() }),
                          });
                          const text = await res.text();
                          let json: any = {};
                          try {
                            json = text ? JSON.parse(text) : {};
                          } catch {
                            json = { error: text || 'Community code validation failed' };
                          }
                          if (!res.ok) {
                            setCommunityCodeError(json?.error || 'Validation failed');
                            return;
                          }
                          if (json.data?.valid) {
                            setCommunityCodeValidated(true);
                            setPendingTier(json.data.tier);
                            localStorage.setItem('sg_pending_tier', json.data.tier);
                          } else {
                            setCommunityCodeError('Invalid or expired code');
                          }
                        } catch (e) {
                          setCommunityCodeError('Validation failed');
                        } finally {
                          setIsAuthLoading(false);
                        }
                      }}
                      className="px-5 h-12 rounded-xl bg-[#2b5be0] text-white font-black text-sm active:bg-[#2450c8] transition-all disabled:opacity-50"
                    >
                      Verify
                    </button>
                  </div>
                  {communityCodeError && <p className="text-rose-500 text-xs font-semibold mt-1">{communityCodeError}</p>}
                  <button type="button" onClick={() => setShowCommunityCode(false)} className="text-[#8a8272] text-xs font-semibold active:text-[#1a1a1a] mt-1">Cancel</button>
                </div>
              ) : null}

              {isNative() ? (
                <button
                  type="button"
                  onClick={handleNativeAppleSignIn}
                  disabled={isAuthLoading}
                  className="w-full h-14 rounded-xl bg-black border border-white/15 text-white flex items-center justify-center gap-2.5 font-semibold text-lg active:bg-slate-900 transition-all disabled:opacity-70 mb-7"
                  aria-label="Sign in with Apple"
                  title="Sign in with Apple"
                >
                  {isAuthLoading ? <LoadingSpinner /> : (
                    <>
                      <AuthAppleIcon />
                      <span>Sign in with Apple</span>
                    </>
                  )}
                </button>
              ) : (
                <div className="grid grid-cols-5 gap-2 sm:gap-3 mb-7">
                  {[
                    { name: 'Apple', provider: 'apple', icon: <AuthAppleIcon /> },
                    { name: 'Discord', provider: 'discord', icon: <AuthDiscordIcon /> },
                    { name: 'Facebook', provider: 'facebook', icon: <AuthFacebookIcon /> },
                    { name: 'Google', provider: 'google', icon: <AuthGoogleIcon /> },
                    { name: 'Microsoft', provider: 'microsoft', icon: <AuthMicrosoftIcon /> },
                  ].map((provider) => (
                    <button
                      key={provider.name}
                      type="button"
                      onClick={() => handleOAuthProvider(provider.provider)}
                      disabled={isAuthLoading}
                      className="h-12 rounded-xl border border-[#e3d8c1] bg-[#faf6ec] text-[#5b5346] flex items-center justify-center active:border-[#2b5be0] active:text-[#2b5be0] transition-all"
                      aria-label={`${provider.name} sign in`}
                      title={`${provider.name} sign in`}
                    >
                      {provider.icon}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-4 mb-6">
                <div className="h-px flex-1 bg-[#e7ddc9]"></div>
                <span className="text-[#8a8272] text-sm">or use email</span>
                <div className="h-px flex-1 bg-[#e7ddc9]"></div>
              </div>

              <form onSubmit={handleAuth} className="space-y-5">
                {authError && (
                  <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-600">
                    {authError}
                  </div>
                )}
                <div>
                  <label className="block text-left text-[#1a1a1a] font-semibold mb-2.5 text-lg">Email</label>
                  <input
                    type="email"
                    placeholder="Enter your email"
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    className="w-full bg-white border border-[#e3d8c1] p-4 rounded-xl text-[#1a1a1a] outline-none focus:border-[#2b5be0] text-base placeholder:text-[#a99e86] transition-all"
                    required
                  />
                </div>
                <div>
                  <label className="block text-left text-[#1a1a1a] font-semibold mb-2.5 text-lg">Password</label>
                  <input
                    type="password"
                    placeholder="Enter your password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    className="w-full bg-white border border-[#e3d8c1] p-4 rounded-xl text-[#1a1a1a] outline-none focus:border-[#2b5be0] text-base placeholder:text-[#a99e86] transition-all"
                    required
                    minLength={8}
                  />
                  {!isSignUpMode && (
                    // Google/Apple/community accounts hold no password until they set one.
                    <button
                      type="button"
                      onClick={() => openExternal('https://www.songghost.com/set-password')}
                      className="block text-left mt-2 py-2 text-sm text-[#6b6357] underline underline-offset-2 active:text-[#1a1a1a]"
                    >
                      Forgot password, or never set one?
                    </button>
                  )}
                </div>
                <button
                  disabled={isAuthLoading}
                  className="w-full h-14 rounded-xl text-white font-black text-xl active:scale-[0.99] transition-transform disabled:opacity-70 flex items-center justify-center"
                  style={{ background: 'linear-gradient(150deg,#3f78ff,#2b5be0 55%,#6a3cf0)', boxShadow: '0 14px 30px rgba(47,91,224,0.3)' }}
                >
                  {isAuthLoading ? <LoadingSpinner /> : (isSignUpMode ? 'Create Account' : 'Continue')}
                </button>
              </form>

              {/* Try it first — no account required (App Store 5.1.1). Signing in
                  later saves your songs and unlocks more credits. */}
              <div className="mt-6 pt-6 border-t border-[#eadfca] text-center">
                <button
                  type="button"
                  onClick={handleGuest}
                  disabled={isAuthLoading}
                  className="w-full h-13 py-3.5 rounded-xl bg-[#faf6ec] border-[1.5px] border-[#d8cdb4] text-[#1a1a1a] font-black text-base active:bg-[#f1ece0] transition-colors disabled:opacity-60"
                >
                  Continue as Guest
                </button>
                <p className="mt-2 text-xs text-[#8a8272]">Write a couple of songs free — no account needed.</p>
              </div>
            </>
          </div>

          <div className="border-t border-[#eadfca] p-5 sm:p-6 bg-[#f1ece0]">
            <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
              <p className="text-[#6b6357] text-base sm:text-lg">{isSignUpMode ? 'Already have an account?' : "Don't have an account?"}</p>
              <button
                type="button"
                onClick={() => {
                  setIsSignUpMode((v) => !v);
                  setAuthError(null);
                }}
                className="w-full sm:w-auto px-10 h-12 rounded-xl bg-white border-[1.5px] border-[#d8cdb4] text-[#1a1a1a] font-black text-xl active:bg-[#faf6ec] transition-colors"
              >
                {isSignUpMode ? 'Sign in' : 'Sign up'}
              </button>
            </div>
            <div className="mt-4 text-center space-y-2">
              {!isNative() && !communityCodeValidated && !showCommunityCode && (
                <button
                  type="button"
                  onClick={() => setShowCommunityCode(true)}
                  className="block w-full text-sm text-[#8a8272] active:text-[#1a1a1a]"
                >
                  Have a community code?
                </button>
              )}
              <button
                onClick={() => {
                  setTermsReturnView(AppView.AUTH);
                  setView(AppView.TERMS);
                }}
                className="block w-full text-sm text-[#8a8272] active:text-[#1a1a1a]"
              >
                By continuing, you accept our Privacy Policy and Terms
              </button>
            </div>
          </div>
          </div>
        </div>
      </>
    );
  }

  if (view === AppView.TERMS) {
      return (
        <>
          <TermsAndPrivacy onBack={() => setView(termsReturnView)} />
          <AskAndreWidget email={session?.user?.email || ''} />
        </>
      );
  }

  if (view === AppView.HELP && session) {
      return (
        <>
          {/* No safe-x here — UtilityHub applies its own; doubling it doubles the gutter. */}
          <div className="min-h-screen safe-top safe-bottom" style={{ background: '#F7F3EA', color: '#1a1a1a' }}>
            <UtilityHub
              email={session.user.email}
              section={utilitySection}
              onBack={() => setView(utilityReturnView)}
              onOpenTerms={() => {
                setTermsReturnView(AppView.HELP);
                setView(AppView.TERMS);
              }}
            />
          </div>
          <AskAndreWidget email={session?.user?.email || ''} />
        </>
      );
  }

  if (view === AppView.PRICING) {
      return (
        <>
          <div className="min-h-screen" style={{ background: '#F7F3EA' }}>
            <PricingView
              email={session.user.email}
              onClose={() => setView(AppView.LANDING)}
              onPurchaseComplete={(newBalance) => setCredits(newBalance)}
              onOpenTerms={() => { setTermsReturnView(AppView.PRICING); setView(AppView.TERMS); }}
            />
          </div>
          {/* Help widget intentionally omitted on the paywall — it overlapped Restore/Terms (M6). */}
        </>
      );
  }

  if (view === AppView.PROFILE) {
      return (
        <>
          <div className="min-h-screen" style={{ background: '#F7F3EA' }}>
            <ProfileView email={session.user.email} initialTab={profileInitialTab} onLoadSong={(s) => {
              setInputs({ ...DEFAULT_INPUTS, genre: 'Loaded Song' }); 
              setGeneratedSong(`Title: ${s.title || 'Untitled'}\n\n### SUNO Prompt\n${s.suno_prompt || ''}\n\n### Lyrics\n${s.lyrics || ''}`);
      
              setAlbumArt(s.album_art || null);
              setLoadedSongId(s.id);
              setView(AppView.STUDIO);
              setStep(AppStep.SONG_DISPLAYED);
            }} onBack={() => setView(AppView.LANDING)} onSignOut={() => signOut().then(() => { setSession(null); setView(AppView.AUTH); setHeaderAvatarUrl(null); })} onProfileUpdate={(updated) => setHeaderAvatarUrl(updated?.avatar_url || null)} onBuyCredits={() => setView(AppView.PRICING)} onCreateNew={() => { setView(AppView.STUDIO); setStep(AppStep.FAST_TRACK); setInputs(DEFAULT_INPUTS); }} />
          </div>
          <AskAndreWidget email={session?.user?.email || ''} />
        </>
      );
  }

  if (view === AppView.LANDING) {
      return (
        <>
        <div className="min-h-screen font-sans relative overflow-hidden flex flex-col items-center justify-center p-4 md:p-6 safe-top safe-bottom safe-x" style={{ background: '#F7F3EA' }}>

             {isPasteMode ? (
                 <div className="relative z-10 w-full max-w-2xl p-6 md:p-8 rounded-[2rem] md:rounded-[3rem] animate-fade-in bg-white border border-[#eadfca] shadow-[0_20px_60px_rgba(90,70,30,0.1)]" style={{ color: '#1a1a1a' }}>
                     <h2 className="text-2xl font-black tracking-tight mb-2">Import & Structure Session</h2>
                     <p className="text-[#8a8272] text-sm font-black uppercase tracking-widest mb-6">Paste lyrics, choruses, verses, or just an idea — pick a genre and room, and we structure it into that style while keeping your words.</p>

                     <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
                         <label className="flex flex-col gap-1.5">
                             <span className="text-[10px] font-black uppercase tracking-widest text-[#8a8272]">Language</span>
                             <select
                                 value={inputs.language || 'English'}
                                 onChange={(e) => setInputs(prev => ({ ...prev, language: e.target.value, genre: '', subGenre: '' }))}
                                 className="bg-[#faf6ec] border border-[#e3d8c1] rounded-2xl px-4 py-3 text-[#1a1a1a] focus:border-[#2b5be0] outline-none text-sm"
                             >
                                 {LANGUAGE_OPTIONS.map((l) => <option key={l} value={l}>{l}</option>)}
                             </select>
                         </label>
                         <label className="flex flex-col gap-1.5">
                             <span className="text-[10px] font-black uppercase tracking-widest text-[#8a8272]">Genre</span>
                             <select
                                 value={inputs.genre || ''}
                                 onChange={(e) => setInputs(prev => ({ ...prev, genre: e.target.value, subGenre: '' }))}
                                 className="bg-[#faf6ec] border border-[#e3d8c1] rounded-2xl px-4 py-3 text-[#1a1a1a] focus:border-[#2b5be0] outline-none text-sm"
                             >
                                 <option value="">Auto / no genre</option>
                                 {importGenreChips.map((g) => <option key={g} value={g}>{g}</option>)}
                             </select>
                         </label>
                         <label className="flex flex-col gap-1.5">
                             <span className="text-[10px] font-black uppercase tracking-widest text-[#8a8272]">Room{importRooms.length ? '' : ' (pick a genre)'}</span>
                             <select
                                 value={inputs.subGenre || ''}
                                 disabled={!importRooms.length}
                                 onChange={(e) => setInputs(prev => ({ ...prev, subGenre: e.target.value }))}
                                 className="bg-[#faf6ec] border border-[#e3d8c1] rounded-2xl px-4 py-3 text-[#1a1a1a] focus:border-[#2b5be0] outline-none text-sm disabled:opacity-40"
                             >
                                 <option value="">Auto (best room)</option>
                                 {importRooms.map((r) => <option key={r.name} value={r.name}>{r.name}</option>)}
                             </select>
                         </label>
                     </div>

                     <textarea
                        className="w-full h-64 bg-[#faf6ec] border border-[#e3d8c1] rounded-3xl p-6 text-[#1a1a1a] focus:border-[#2b5be0] outline-none resize-none mb-6 font-mono text-sm placeholder:text-[#a99e86]"
                        placeholder="Paste your lyrics or raw ideas here..."
                        value={pasteContent}
                        onChange={(e) => setPasteContent(e.target.value)}
                        autoFocus
                     />

                     <div className="flex flex-col sm:flex-row gap-3 sm:gap-4">
                         <button onClick={handlePasteImport} disabled={isLoading} className="flex-1 py-4 rounded-2xl text-white font-black uppercase tracking-widest active:scale-[0.99] transition-transform disabled:opacity-50 disabled:cursor-not-allowed" style={{ background: 'linear-gradient(150deg,#3f78ff,#2b5be0 55%,#6a3cf0)', boxShadow: '0 14px 30px rgba(47,91,224,0.3)' }}>
                             {isLoading ? 'Structuring…' : `Structure Song (${COSTS.GENERATE_SONG} Credits)`}
                         </button>
                         <button onClick={() => { setIsPasteMode(false); setPasteContent(''); }} className="flex-1 py-4 rounded-2xl bg-white border-[1.5px] border-[#d8cdb4] text-[#5b5346] font-black uppercase tracking-widest active:bg-[#faf6ec] transition-colors">
                             Cancel
                         </button>
                     </div>
                 </div>
             ) : (
                     <div className="relative z-10 w-full max-w-md flex flex-col min-h-[calc(100dvh-2rem)] animate-fade-in" style={{ color: '#1a1a1a' }}>
                       {/* Brand + credits + menu */}
                       <div className="flex items-center justify-between mb-7">
                         <div className="flex items-center gap-2.5">
                           {headerAvatarUrl ? (
                             <img src={headerAvatarUrl} alt="Your avatar" className="w-10 h-10 rounded-full object-cover" />
                           ) : (
                             <Rudy size={34} variant="art" />
                           )}
                           <span className="font-extrabold text-[19px] tracking-tight">SongGhost</span>
                         </div>
                         <div className="flex items-center gap-2">
                           <button onClick={() => setView(AppView.PRICING)} aria-label="Buy credits" className="flex items-center gap-1 text-[11px] font-extrabold text-[#2b5be0] bg-[#e7edff] border border-[#d6e0ff] px-3 py-1.5 rounded-full uppercase tracking-wide active:bg-[#d6e0ff] transition-colors">
                             {formatCredits(credits)}
                             <span className="text-[13px] font-black leading-none" aria-hidden="true">+</span>
                           </button>
                           <button onClick={() => setIsMenuOpen((v) => !v)} aria-label="Menu" className="w-10 h-10 rounded-full bg-[#ece4d4] active:bg-[#e2d8c4] flex items-center justify-center text-[#5b5346]">
                             <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/></svg>
                           </button>
                         </div>
                       </div>

                       {isGuest && (
                         <button
                           type="button"
                           onClick={() => setView(AppView.AUTH)}
                           className="mb-6 w-full rounded-2xl border border-[#d6e0ff] bg-[#eef2ff] px-4 py-3 text-left active:bg-[#e2e9ff] transition-colors"
                         >
                           <p className="text-[13px] font-black text-[#2b5be0]">You're browsing as a guest</p>
                           <p className="text-[12px] text-[#6b6357] mt-0.5">Sign in to save your songs and add credits →</p>
                         </button>
                       )}

                       <h1 className="heading-display text-[33px] leading-[1.04] font-black tracking-tight">Write.<br/>Refine.<br/>Release.</h1>
                       <p className="text-[#6b6357] text-[15px] leading-[1.45] mt-3 max-w-[19rem]">Draft lyrics, polish structure, and generate cover art in one cohesive style.</p>

                       {/* Hero: New Song, with Rudy presenting it */}
                       <div className="relative mt-12">
                         <div className="absolute -top-12 left-4 z-10 pointer-events-none"><Rudy size={88} glow /></div>
                         <button
                           onClick={() => { hapticLight(); setView(AppView.STUDIO); setStep(AppStep.FAST_TRACK); setInputs(DEFAULT_INPUTS); }}
                           className="w-full rounded-[26px] px-6 pt-8 pb-6 text-left text-white active:scale-[0.99] transition-transform"
                           style={{ background: 'linear-gradient(150deg,#3f78ff,#2b5be0 55%,#6a3cf0)', boxShadow: '0 18px 38px rgba(47,91,224,0.34)' }}
                         >
                           <div className="text-[27px] font-black tracking-tight">New Song</div>
                           <div className="text-[12px] font-bold uppercase tracking-[0.09em] opacity-90 mt-1.5">Genre + your story. Done.</div>
                         </button>
                       </div>

                       {/* Secondary actions */}
                       <div className="mt-6">
                         <button onClick={() => setIsPasteMode(true)} className="w-full flex items-center gap-3.5 py-4 active:opacity-60 transition-opacity">
                           <span className="w-11 h-11 rounded-2xl bg-[#efe7d7] text-[#2b5be0] flex items-center justify-center shrink-0"><EditIcon /></span>
                           <span className="flex-1 text-left">
                             <span className="block text-[15px] font-extrabold">Paste / Import</span>
                             <span className="block text-[12.5px] text-[#8a8272]">Structure lyrics you already have</span>
                           </span>
                         </button>
                         <div className="h-px bg-[#e7ddc9]" />
                         <button onClick={() => { setProfileInitialTab('history'); setView(AppView.PROFILE); }} className="w-full flex items-center gap-3.5 py-4 active:opacity-60 transition-opacity">
                           <span className="w-11 h-11 rounded-2xl bg-[#efe7d7] text-[#2b5be0] flex items-center justify-center shrink-0"><ClockIcon /></span>
                           <span className="flex-1 text-left">
                             <span className="block text-[15px] font-extrabold">Discography</span>
                             <span className="block text-[12.5px] text-[#8a8272]">Your past songs</span>
                           </span>
                         </button>
                       </div>

                       {/* Footer */}
                       <div className="mt-auto pt-8 flex items-center justify-center gap-6">
                         <button onClick={() => signOut().then(() => { setSession(null); setView(AppView.AUTH); })} className="text-[11px] font-bold text-[#6b6357] uppercase tracking-widest active:text-[#1a1a1a] transition-colors">Sign Out</button>
                       </div>
                     </div>
             )}

             <MenuDrawer
               isOpen={isMenuOpen}
               onClose={() => setIsMenuOpen(false)}
               onOpenUtility={(section) => openUtility(section, AppView.LANDING)}
               onOpenPricing={() => setView(AppView.PRICING)}
             />
        </div>
        {/* Help widget intentionally omitted in Studio — it overlapped the create CTA
            and the Open-in-Suno button on the result screen (M6 / task #24). Help is
            still reachable from the menu. */}
        </>
      );
  }

  // STUDIO VIEW
  return (
    <>
    <div className="min-h-screen font-sans relative overflow-x-hidden safe-x safe-bottom" style={{ background: '#F7F3EA', color: '#1a1a1a' }}>

      {/* Header */}
      <nav className="relative z-50 p-4 md:p-6 mt-3 flex justify-between items-center max-w-7xl mx-auto rounded-2xl md:rounded-3xl gap-3 safe-top bg-white border border-[#eadfca] shadow-[0_10px_30px_rgba(90,70,30,0.06)]">
         <div onClick={() => setView(AppView.LANDING)} className="cursor-pointer active:opacity-80 transition-opacity">
            {headerAvatarUrl ? (
              <img
                src={headerAvatarUrl}
                alt="Your avatar"
                className="w-12 h-12 rounded-full object-cover border border-[#e3d8c1]"
              />
            ) : (
              <Rudy size={44} variant="art" />
            )}
         </div>
         <div className="flex items-center gap-2 md:gap-4">
             <button onClick={() => setView(AppView.PRICING)} aria-label="Buy credits" className="md:hidden flex items-center gap-1 px-3 py-2 rounded-full bg-[#e7edff] border border-[#d6e0ff] text-[#2b5be0] active:bg-[#d6e0ff] transition-colors">
                <WalletIcon className="w-3.5 h-3.5" />
                <span className="text-[11px] font-black tracking-wider tabular-nums">{formatCredits(credits)}</span>
                <span className="text-[13px] font-black leading-none ml-0.5" aria-hidden="true">+</span>
             </button>
             {/* Credit Monitor & Add Button */}
             <div className="hidden md:flex items-center bg-[#faf6ec] border border-[#e3d8c1] rounded-full p-1 pl-1 pr-4 gap-3">
                <div className="flex items-center gap-2 px-4 py-2 rounded-full bg-[#e7edff] border border-[#d6e0ff] text-[#2b5be0]">
                    <WalletIcon className="w-4 h-4" />
                    <span className="text-sm font-black tracking-widest tabular-nums">{formatCredits(credits)}</span>
                </div>
                <button onClick={() => setView(AppView.PRICING)} className="text-[10px] font-black uppercase tracking-[0.2em] text-[#6b6357] active:text-[#1a1a1a] transition-colors">
                    Add Credits
                </button>
             </div>

             <button onClick={() => { setProfileInitialTab(undefined); setView(AppView.PROFILE); }} className="w-10 h-10 rounded-full bg-[#ece4d4] flex items-center justify-center text-[#5b5346] active:bg-[#e2d8c4] active:text-[#1a1a1a] transition-all overflow-hidden border border-[#e3d8c1]">
                 {headerAvatarUrl ? (
                   <img src={headerAvatarUrl} alt="Profile avatar" className="w-full h-full object-cover" />
                 ) : (
                   <ProfileIcon />
                 )}
             </button>
             <button
               onClick={() => setIsMenuOpen((v) => !v)}
               className="h-10 px-3 rounded-xl bg-[#ece4d4] text-[#5b5346] active:bg-[#e2d8c4] active:text-[#1a1a1a]"
             >
               Menu
             </button>
         </div>
      </nav>

      <MenuDrawer
        isOpen={isMenuOpen}
        onClose={() => setIsMenuOpen(false)}
        onOpenUtility={(section) => openUtility(section, AppView.STUDIO)}
        onOpenPricing={() => setView(AppView.PRICING)}
      />

      {/* Main Content */}
      <div className="relative z-10 min-h-[80vh] flex flex-col">
          {step === AppStep.SONG_DISPLAYED || step === AppStep.EDITING_SONG ? (
              <LyricsDisplay 
                song={generatedSong}
                albumArt={albumArt}
                onAlbumArtChange={setAlbumArt}
                onStartOver={handleStartOver}
                onGoHome={() => setView(AppView.LANDING)}
                onEdit={() => {}}
                onSave={handleSave}
                onAutoSaveArt={handleAutoSaveArt}
                onResizePrompt={async () => {}}
                onGenerateArt={async (t, p, aspectRatio, lyrics) => generateAlbumArt(
                  t,
                  p,
                  aspectRatio,
                  `${session?.user?.email || ''}`,
                  // The artist's picture, art style, vibe and bio are read from their saved profile on the server.
                  { lyrics, creativeDirection: [inputs.creativeDirection, inputs.scene, inputs.mundaneObjects].filter(Boolean).join('\n') }
                )}
                onGenerateSocial={async (t, l) => generateSocialPack(t, l, `${session?.user?.email || ''}`)}
                onTranslate={(txt, lang) => translateLyrics(txt, lang, `${session?.user?.email || ''}`)}
                refreshCredits={loadCredits}
                isResizing={false}
                email={session?.user?.email || ''}
                currentInputs={inputs}
              />
          ) : step === AppStep.GENERATING ? (
              <div className="relative w-full max-w-sm mx-auto flex flex-col items-center justify-center text-center min-h-[75vh] px-6">
                  <div
                    className="absolute top-[14%] left-1/2 -translate-x-1/2 w-72 h-72 rounded-full pointer-events-none"
                    style={{ background: 'radial-gradient(circle, rgba(47,91,224,0.16) 0%, rgba(47,91,224,0.05) 45%, transparent 72%)' }}
                  />
                  <Rudy size={116} variant="art" glow className="relative z-10" />

                  <div className="relative z-10 flex items-end gap-1.5 mt-8 h-16">
                    {[16, 32, 52, 26, 44, 64, 36, 56, 22, 48, 20, 38, 14].map((h, i) => (
                      <div
                        key={i}
                        className={`vu-bar w-1.5 rounded-t-sm ${i % 3 === 1 ? 'bg-[#6a3cf0]' : i % 5 === 0 ? 'bg-[#3f78ff]' : 'bg-[#2b5be0]'}`}
                        style={{ height: `${h}px`, animationDelay: `${i * 90}ms` }}
                      />
                    ))}
                  </div>

                  <h2
                    className="relative z-10 heading-display mt-7 text-xl font-semibold"
                    style={{ color: '#2b5be0' }}
                  >
                    {(GENERATION_STAGES[generationStageIndex] || GENERATION_STAGES[0]).label}…
                  </h2>

                  <div className="relative z-10 mt-6 w-full max-w-[260px] flex flex-col gap-1.5 text-left">
                    {GENERATION_STAGES.map((stage, idx) => {
                      const isDone = idx < generationStageIndex;
                      const isActive = idx === generationStageIndex;
                      return (
                        <div
                          key={stage.label}
                          className={`flex items-center gap-2.5 text-[13px] py-1 ${
                            isActive ? 'text-[#2b5be0] font-bold' : isDone ? 'text-[#6b6357]' : 'text-[#8a8272]'
                          }`}
                        >
                          <span className={`w-4 text-center text-[13px] ${isDone ? 'text-[#2b5be0]' : isActive ? 'text-[#2b5be0]' : ''}`}>
                            {isDone ? '✓' : isActive ? '▸' : '•'}
                          </span>
                          {stage.label}
                        </div>
                      );
                    })}
                  </div>

                  <p className="relative z-10 mt-7 text-xs text-[#6b6357]">
                    Rudy is writing — this usually takes 20 seconds.
                  </p>

                  <button
                    type="button"
                    onClick={handleCancelGeneration}
                    className="relative z-10 mt-6 text-sm font-semibold text-[#6b6357] active:text-[#1a1a1a] underline underline-offset-4"
                  >
                    Cancel
                  </button>
              </div>
          ) : step === AppStep.FAST_TRACK ? (
              <FastTrackCreate
                isGenerating={isLoading}
                credits={credits}
                onGenerate={(builtInputs) => handleGenerate(builtInputs)}
                onCustomize={() => { hapticLight(); setStep(AppStep.AWAITING_LANGUAGE); }}
              />
          ) : (
              <SongBuilder
                isGenerating={isLoading}
                email={session?.user?.email || ''}
                onGenerate={(builtInputs) => handleGenerate(builtInputs)}
              />
          )}
      </div>
    </div>
    <AskAndreWidget email={session?.user?.email || ''} />
    </>
  );
};
