import type { SongInputs } from '../types';

// The last few songs made in this browser: only their titles and melody plans, so the
// next song gets a different title pattern, opening, chorus shape and hook rhythm.
const KEY = 'songghost_recent_songs';
const KEEP = 5;

type Recent = { title: string; melody: string };

function read(): Recent[] {
  try {
    const list = JSON.parse(window.localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter((r) => r && typeof r === 'object') : [];
  } catch {
    return [];
  }
}

export function rememberSong(song: string, melody?: string): void {
  if (!melody) return;
  const title = (song.match(/^\s*title\s*:\s*(.+)$/im)?.[1] || '').trim().slice(0, 80);
  try {
    window.localStorage.setItem(KEY, JSON.stringify([{ title, melody }, ...read()].slice(0, KEEP)));
  } catch {
    // Private mode or full storage: songs still work, they are just not compared.
  }
}

export function withRecentSongs<T extends Partial<SongInputs>>(inputs: T): T {
  const recent = read();
  return {
    ...inputs,
    recentMelodies: recent.map((r) => String(r.melody || '')).filter(Boolean),
    recentTitles: [...new Set(recent.map((r) => String(r.title || '')).filter(Boolean))],
  };
}
