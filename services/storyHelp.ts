// The story is the biggest lever on lyric quality, so the builder asks for it first and
// then asks only about what is missing. Plain code: no AI call, no cost, no waiting.

export type StoryQuestion = { id: 'who' | 'said' | 'thing' | 'where' | 'change'; ask: string; example: string };

const QUESTIONS: Record<StoryQuestion['id'], StoryQuestion> = {
  who: { id: 'who', ask: 'Who is it about?', example: 'A name, or what you call them' },
  said: { id: 'said', ask: 'What did they say that stuck with you?', example: 'Their exact words, even if they sound ordinary' },
  thing: { id: 'thing', ask: 'What object or habit is only theirs?', example: 'What they wear, fix, cook, drive or always do' },
  where: { id: 'where', ask: 'Where does it happen?', example: 'The street, the room, the town' },
  change: { id: 'change', ask: 'What is different now?', example: 'What changed since then' },
};

const RELATION = /\b(my|our) (\w+ )?(wife|husband|mom|mum|mother|dad|father|grand\w+|nana|papa|abuel\w+|son|daughter|kids?|baby|brother|sister|friend|girlfriend|boyfriend|partner|fianc\w+|aunt|uncle|cousin|boss|dog|cat|team)\b/i;

const HAS: Record<Exclude<StoryQuestion['id'], 'who'>, RegExp> = {
  said: /["“”«»]|\b(said|says|told|tells|asked|whispered|yelled|promised|used to say|always says)\b/i,
  thing: /\b(kept|keeps|wore|wears|cook\w*|made|makes|fix\w*|drove|drives|played|plays|carried|bought|built|every (morning|night|day|sunday|summer|week|year))\b/i,
  where: /\b(kitchen|porch|house|home|church|street|avenue|road|car|truck|beach|school|bar|diner|hospital|apartment|garage|yard|park|airport|station|city|town)\b|\b(in|at|from|near) \p{Lu}\p{Ll}+/u,
  change: /\b(now|since|after|today|anymore|used to|passed|died|left|moved|finally|ago)\b/i,
};

/** Up to three questions about what the story has not said yet. */
export function storyQuestions(story: string): StoryQuestion[] {
  const text = String(story || '').trim();
  if (!text) return [QUESTIONS.who, QUESTIONS.thing, QUESTIONS.said];
  // A capital in the middle of a sentence is a name; one after a full stop is not.
  const named = /\S\s+\p{Lu}\p{Ll}{2,}/u.test(text.replace(/[.!?]\s+\p{Lu}/gu, '. x'));
  const missing = (Object.keys(QUESTIONS) as StoryQuestion['id'][]).filter((id) =>
    id === 'who' ? !(named || RELATION.test(text)) : !HAS[id].test(text)
  );
  return missing.slice(0, 3).map((id) => QUESTIONS[id]);
}

/** Questions already answered but no longer missing from the story, so their boxes stay on screen. */
export function answeredStoryQuestions(answers: Partial<Record<StoryQuestion['id'], string>>, open: StoryQuestion[]): StoryQuestion[] {
  return (Object.keys(QUESTIONS) as StoryQuestion['id'][])
    .filter((id) => answers[id] && !open.some((q) => q.id === id))
    .map((id) => QUESTIONS[id]);
}

/** Story plus any answers, as one text in the writer's own words. */
export function joinStory(story: string, answers: Partial<Record<StoryQuestion['id'], string>>): string {
  const extra = (Object.keys(QUESTIONS) as StoryQuestion['id'][])
    .filter((id) => String(answers[id] || '').trim())
    .map((id) => `${QUESTIONS[id].ask} ${String(answers[id]).trim()}`);
  return [String(story || '').trim(), ...extra].filter(Boolean).join('\n');
}
