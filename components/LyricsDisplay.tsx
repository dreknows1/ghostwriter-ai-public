
// LyricsDisplay.tsx - Optimized for precision editing and professional songwriting
import React, { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import { CopyIcon, CheckIcon, ImageIcon, TranslateIcon, LoadingSpinner, MagicWandIcon, DownloadIcon } from './icons';
import { SocialPack, SongInputs } from '../types';
import { editSong, newMusic } from '../services/geminiService';
import MetaTagLibrary from './MetaTagLibrary';
import { toast, promptDialog } from './Feedback';
import { hasEnoughCredits, deductCredits, COSTS } from '../services/creditService';

interface LyricsDisplayProps {
  song: string;
  albumArt: string | null;
  onAlbumArtChange: (art: string) => void;
  onStartOver: () => void;
  onGoHome: () => void;
  onEdit: (instruction: string) => void;
  onSave: (title: string, prompt: string, lyrics: string, albumArt?: string, socialPack?: SocialPack) => Promise<void>;
  onAutoSaveArt?: (title: string, prompt: string, lyrics: string, albumArt?: string) => Promise<void>;
  onResizePrompt: (currentPrompt: string, action: 'shorten' | 'lengthen') => Promise<void>;
  onGenerateArt: (title: string, prompt: string, aspectRatio: "9:16" | "1:1" | "16:9") => Promise<string>;
  onGenerateSocial: (title: string, lyrics: string) => Promise<SocialPack>;
  onTranslate: (text: string, lang: string) => Promise<string>;
  refreshCredits?: () => Promise<void>;
  isResizing: boolean;
  email: string;
  currentInputs?: SongInputs;
}

const NEW_MUSIC_FEELS = [
  { label: 'Surprise me', feel: '' },
  { label: 'Slower, closer', feel: 'slower, quieter and closer to the listener' },
  { label: 'Bigger, faster', feel: 'faster, bigger and more energetic' },
  { label: 'Stripped back', feel: 'stripped back to very few instruments' },
];

const LyricsDisplay: React.FC<LyricsDisplayProps> = ({ 
    song, 
    albumArt,
    onAlbumArtChange,
    onStartOver, 
    onGoHome,
    onSave, 
    onAutoSaveArt,
    onGenerateArt,
    onTranslate,
    refreshCredits,
    email,
    currentInputs,
}) => {
  const questionnaireItems = useMemo(() => {
    const inputs = currentInputs || {};
    const rows: Array<{ label: string; value: string }> = [
      { label: "Language", value: String(inputs.language || "") },
      { label: "Genre", value: String(inputs.genre || "") },
      { label: "Subgenre", value: String(inputs.subGenre || "") },
      { label: "Instrumentation", value: String(inputs.instrumentation || "") },
      { label: "Audio Environment", value: String(inputs.audioEnv || "") },
      { label: "Scene", value: String(inputs.scene || "") },
      { label: "Emotion", value: String(inputs.emotion || "") },
      { label: "Vocals", value: String(inputs.vocals || "") },
      { label: "Duet Type", value: String(inputs.duetType || "") },
      { label: "Performer Type", value: String(inputs.performerType || "") },
      { label: "Reference Artist", value: String(inputs.referenceArtist || "") },
      { label: "Additional Direction", value: String(inputs.additionalInfo || "") },
      { label: "Mundane Objects", value: String(inputs.mundaneObjects || "") },
      { label: "Creative Direction", value: String(inputs.creativeDirection || (inputs as any).awkwardMoment || "") },
    ];
    return rows.filter((row) => row.value.trim().length > 0);
  }, [currentInputs]);

  const [history, setHistory] = useState<string[]>([song]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const currentFullSong = history[historyIndex];
  const [isSaving, setIsSaving] = useState(false);
  const [quickEditInput, setQuickEditInput] = useState('');
  const [isQuickEditing, setIsQuickEditing] = useState(false);
  const [isMakingMusic, setIsMakingMusic] = useState(false);
  const [isGeneratingArt, setIsGeneratingArt] = useState(false);
  const [artAspect, setArtAspect] = useState<"9:16" | "1:1" | "16:9">("9:16");
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedLyrics, setCopiedLyrics] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);

  const parsed = useMemo(() => {
    const raw = currentFullSong.trim();
    const lines = raw.split('\n');
    
    let titleIdx = lines.findIndex(l => l.startsWith('Title:'));
    if (titleIdx === -1) titleIdx = 0;

    let promptIdx = lines.findIndex(l => l.toLowerCase().includes('### suno prompt'));
    let lyricsIdx = lines.findIndex(l => l.toLowerCase().includes('### lyrics'));

    let title = lines[titleIdx]?.replace('Title: ', '').replace(/[*#]/g, '').trim() || 'Untitled Draft';
    
    if (title.toLowerCase().startsWith("here is") || title.toLowerCase().startsWith("sure") || title.toLowerCase().startsWith("i have")) {
        const nextPotentials = lines.slice(titleIdx + 1, 5);
        const actualTitleLine = nextPotentials.find(l => l.startsWith('Title:'));
        if (actualTitleLine) {
            title = actualTitleLine.replace('Title: ', '').replace(/[*#]/g, '').trim();
        }
    }

    let prompt = promptIdx !== -1 ? lines.slice(promptIdx + 1, lyricsIdx !== -1 ? lyricsIdx : undefined).join('\n').trim() : '';
    let lyrics = lyricsIdx !== -1 ? lines.slice(lyricsIdx + 1).join('\n').trim() : currentFullSong;

    return { title, prompt, lyrics };
  }, [currentFullSong]);

  const handleScroll = () => {
    if (textareaRef.current && backdropRef.current) {
      backdropRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const addToHistory = (newSong: string) => {
    if (newSong === currentFullSong) return;
    const newHistory = [...history.slice(0, historyIndex + 1), newSong];
    setHistory(newHistory);
    setHistoryIndex(newHistory.length - 1);
  };

  const handleManualLyricsChange = (newLyrics: string) => {
    const newSong = `Title: ${parsed.title}\n\n### SUNO Prompt\n${parsed.prompt}\n\n### Lyrics\n${newLyrics}`;
    addToHistory(newSong);
  };

  // Insert a meta tag at the lyrics cursor (works on touch — the old drag-only flow did not).
  // Structure tags like [Verse] land on their own line; ad-libs like (yeah) insert inline.
  const insertTagAtCursor = (tag: string) => {
    const ta = textareaRef.current;
    const lyrics = parsed.lyrics;
    const isStructure = tag.startsWith('[');
    const start = ta?.selectionStart ?? lyrics.length;
    const end = ta?.selectionEnd ?? lyrics.length;
    const before = lyrics.slice(0, start);
    const after = lyrics.slice(end);
    let insert = tag;
    if (isStructure) {
      const lead = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
      const trail = after.length > 0 && !after.startsWith('\n') ? '\n' : '';
      insert = `${lead}${tag}${trail}`;
    }
    handleManualLyricsChange(before + insert + after);
    const caret = start + insert.length;
    requestAnimationFrame(() => {
      if (!ta) return;
      ta.focus();
      try { ta.setSelectionRange(caret, caret); } catch { /* ignore */ }
    });
  };

  const copyToClipboard = async (text: string, setFeedback: (v: boolean) => void) => {
    await navigator.clipboard.writeText(text);
    setFeedback(true);
    setTimeout(() => setFeedback(false), 2000);
  };

  const handleDownloadArt = () => {
    if (!albumArt) return;
    const link = document.createElement('a');
    link.href = albumArt;
    link.download = `${parsed.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_art.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const renderHighlights = useCallback((text: string) => {
    return text
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/(\[.*?\])/g, '<span class="studio-structure-tag">$1</span>')
      .replace(/(\(.*?\))/g, '<span class="studio-vocal-cue">$1</span>')
      .replace(/\.\.\./g, '<span class="text-slate-600">...</span>') + '<br/>';
  }, []);

  const handleQuickEdit = async () => {
    if (!quickEditInput.trim()) return;
    const canAfford = await hasEnoughCredits(email, COSTS.EDIT_SONG);
    if (!canAfford) { toast('Insufficient credits for revision.', 'error'); return; }
    setIsQuickEditing(true);
    try {
      const generator = editSong(currentFullSong, quickEditInput, email, currentInputs);
      let res = ''; for await (const chunk of generator) { res = chunk; }
      if (res) { 
          addToHistory(res); 
          setQuickEditInput(''); 
          await deductCredits(email, COSTS.EDIT_SONG, "song_edit");
          if (refreshCredits) await refreshCredits();
      }
    } catch (e) { console.error(e); } finally { setIsQuickEditing(false); }
  };

  // The server charges for this itself, so there is no separate charge from here.
  const handleNewMusic = async (feel: string) => {
    if (isMakingMusic) return;
    const canAfford = await hasEnoughCredits(email, COSTS.EDIT_SONG);
    if (!canAfford) { toast('Insufficient credits for new music.', 'error'); return; }
    setIsMakingMusic(true);
    try {
      const res = await newMusic(currentFullSong, feel, email, currentInputs);
      if (res) {
        addToHistory(res);
        toast('New musical direction ready. Your lyrics are unchanged.', 'success');
      }
      if (refreshCredits) await refreshCredits();
    } catch (e: any) {
      toast(`New music failed: ${e?.message || 'please try again.'}`, 'error');
    } finally {
      setIsMakingMusic(false);
    }
  };

  const handleGenerateArtwork = async () => {
    const canAfford = await hasEnoughCredits(email, COSTS.GENERATE_ART);
    if (!canAfford) { toast('Insufficient credits for artwork.', 'error'); return; }
    setIsGeneratingArt(true);
    try {
      const art = await onGenerateArt(parsed.title, parsed.prompt, artAspect);
      if (art) {
        onAlbumArtChange(art);
        if (onAutoSaveArt) {
          try {
            await onAutoSaveArt(parsed.title, parsed.prompt, parsed.lyrics, art);
          } catch (saveError) {
            console.error("Auto-save artwork failed:", saveError);
          }
        }
        await deductCredits(email, COSTS.GENERATE_ART, "art_generation");
        if (refreshCredits) await refreshCredits();
      }
    } catch (e: any) {
      console.error("Art generation error:", e);
      toast(`Artwork generation failed: ${e?.message || 'Unknown error'}`, 'error');
    } finally {
      setIsGeneratingArt(false);
    }
  };

  useEffect(() => { handleScroll(); }, [currentFullSong]);
  return (
    <div className="w-full max-w-7xl animate-fade-in flex flex-col items-center px-2 md:px-4">
      <div className="w-full mb-8 flex items-center">
        <button onClick={onGoHome} className="text-slate-500 hover:text-white transition-all font-black text-sm uppercase tracking-widest flex items-center gap-2 group">
            <span className="group-hover:-translate-x-1 transition-transform">←</span> DASHBOARD
        </button>
      </div>

      <div className="w-full flex flex-col md:flex-row justify-between md:items-end mb-8 md:mb-12 gap-6">
         <div className="flex flex-col text-left w-full">
            <span className="text-sm uppercase font-black tracking-[0.4em] text-[#f97316] mb-3">MASTER SESSION TITLE</span>
            <h2 className="heading-display text-4xl md:text-7xl font-black text-white tracking-tighter leading-none break-words">{parsed.title}</h2>
         </div>
         <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 w-full md:w-auto md:flex-shrink-0">
            <button onClick={async () => {
                const lang = await promptDialog({ title: 'Translate lyrics', message: 'Which language should the lyrics be translated to?', placeholder: 'e.g. Spanish', initialValue: 'Spanish', confirmLabel: 'Translate' });
                if (lang) {
                  const res = await onTranslate(parsed.lyrics, lang);
                  addToHistory(`Title: ${parsed.title}\n\n### SUNO Prompt\n${parsed.prompt}\n\n### Lyrics\n${res}`);
                }
            }} className="cta-secondary hover:bg-slate-800 px-5 md:px-8 py-4 rounded-2xl text-sm font-black text-slate-200 uppercase tracking-wide md:tracking-widest transition-all flex items-center justify-center gap-2 w-full sm:w-auto">
                <TranslateIcon /> Translate
            </button>
            <button onClick={async () => { 
                setIsSaving(true); 
                try { await onSave(parsed.title, parsed.prompt, parsed.lyrics, albumArt || undefined); } 
                finally { setIsSaving(false); } 
            }} className="cta-primary px-6 md:px-12 py-4 rounded-2xl text-sm font-black uppercase tracking-[0.12em] md:tracking-[0.2em] transition-all min-h-[56px] w-full sm:w-auto">
                {isSaving ? 'Saving...' : 'Save Record'}
            </button>
         </div>
      </div>

      <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-8 flex flex-col gap-8">
            <div className={`glass-panel-strong rounded-[2rem] md:rounded-[3.5rem] flex flex-col shadow-2xl ring-1 ring-white/5 min-h-[900px] md:min-h-[1200px] relative studio-container overflow-hidden`}>
                
                <div className="bg-[#161030]/60 px-4 md:px-10 py-5 md:py-7 border-b border-slate-800 flex justify-between items-center relative z-40 gap-3">
                    <span className="text-sm uppercase font-black tracking-[0.2em] text-slate-500">Master Session Lyrics</span>
                    <button onClick={() => copyToClipboard(parsed.lyrics, setCopiedLyrics)} className={`px-4 md:px-6 py-2.5 md:py-3 rounded-2xl text-xs md:text-sm font-black uppercase tracking-wide md:tracking-widest border transition-all whitespace-nowrap ${copiedLyrics ? 'bg-green-500/10 border-green-500/50 text-green-400' : 'bg-white text-black hover:bg-slate-200'}`}>
                        {copiedLyrics ? 'Copied' : 'Copy Lyrics'}
                    </button>
                </div>

                <div className="p-4 md:p-10 pb-4 md:pb-6 border-b border-slate-800/50 bg-slate-900/10 relative z-40">
                   <div className="flex justify-between items-center mb-4">
                      <label className="text-sm uppercase font-black tracking-widest text-[#f97316]">Style / SUNO Prompt</label>
                      <button onClick={() => copyToClipboard(parsed.prompt, setCopiedPrompt)} className="text-slate-500 hover:text-[#f97316] transition-colors">
                         {copiedPrompt ? <CheckIcon /> : <CopyIcon />}
                      </button>
                   </div>
                   <textarea value={parsed.prompt} onChange={(e) => addToHistory(`Title: ${parsed.title}\n\n### SUNO Prompt\n${e.target.value}\n\n### Lyrics\n${parsed.lyrics}`)} className="w-full bg-[#161030] border border-slate-800/60 rounded-3xl p-6 text-sm font-mono text-white/70 focus:border-[#f97316] outline-none resize-none transition-all" rows={4} />
                   <details className="mt-4 text-sm text-slate-300">
                     <summary className="cursor-pointer font-bold text-slate-200 hover:text-white">How to use this in Suno</summary>
                     <ol className="list-decimal pl-5 mt-3 space-y-2 text-slate-400">
                       <li>In Suno, choose Custom so you can enter lyrics and style separately.</li>
                       <li>Paste your lyrics, tags included, into the lyrics box. Paste the text above into the style box.</li>
                       <li>On Suno v6, set the Variety slider to 0. Above 0, Suno can change the style text you pasted.</li>
                       <li>Make two or three versions and keep the best melody. If they all sound alike, use "Same lyrics, new music" here.</li>
                     </ol>
                   </details>
                </div>

                <div className="relative flex-grow cursor-text overflow-hidden">
                    <div 
                        ref={backdropRef} 
                        className="studio-text-layer studio-backdrop z-0 text-white select-none pointer-events-none" 
                        dangerouslySetInnerHTML={{ __html: renderHighlights(parsed.lyrics) }} 
                    />

                    <textarea
                        ref={textareaRef}
                        value={parsed.lyrics}
                        onChange={(e) => handleManualLyricsChange(e.target.value)}
                        onScroll={handleScroll}
                        spellCheck={false}
                        autoCorrect="off"
                        autoCapitalize="off"
                        className="studio-text-layer studio-input z-20 bg-transparent text-transparent caret-white resize-none focus:outline-none"
                    />
                </div>
            </div>
          </div>

          <div className="lg:col-span-4 flex flex-col gap-10">
              <div className="flex flex-col">
                  <h3 className="text-cyan-400 text-base md:text-lg font-black uppercase tracking-[0.14em] md:tracking-[0.3em] mb-4 flex items-center gap-3">
                    <MagicWandIcon /> STUDIO REVISION
                  </h3>
                  {questionnaireItems.length > 0 && (
                    <div className="mb-6 rounded-2xl border border-indigo-900/40 bg-[#161030] p-4">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[11px] font-black uppercase tracking-[0.15em] text-indigo-300">Questionnaire Context</span>
                        <span className="text-[11px] font-black text-indigo-200">{questionnaireItems.length} fields</span>
                      </div>
                      <div className="space-y-1.5 max-h-64 overflow-auto pr-1">
                        {questionnaireItems.map((item) => (
                          <div key={item.label} className="text-[11px]">
                            <span className="text-slate-400">{item.label}: </span>
                            <span className="text-slate-200">{item.value}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <textarea 
                    className="w-full bg-slate-800/90 border-2 border-cyan-400/60 shadow-[0_0_40px_rgba(34,211,238,0.25)] rounded-[1.5rem] md:rounded-[2.5rem] p-6 md:p-10 text-base md:text-lg leading-relaxed text-white placeholder:text-slate-500 focus:border-cyan-400 outline-none resize-none mb-6 shadow-inner transition-all focus:ring-1 focus:ring-cyan-400/30"
                    rows={10}
                    placeholder="e.g. Add more ad-libs, make the chorus hit harder..."
                    value={quickEditInput}
                    onChange={(e) => setQuickEditInput(e.target.value)}
                  />
                  <button onClick={handleQuickEdit} disabled={isQuickEditing} className="w-full bg-cyan-600 hover:bg-cyan-500 py-5 md:py-6 rounded-[1.5rem] text-xs md:text-sm font-black uppercase tracking-[0.12em] md:tracking-[0.3em] text-white shadow-lg shadow-cyan-900/40 transition-all flex justify-center min-h-[64px] items-center group-hover:scale-[1.02]">
                      {isQuickEditing ? <LoadingSpinner /> : `Master Revision (${COSTS.EDIT_SONG} Credits)`}
                  </button>
              </div>

              <div className="bg-[#161030] border border-slate-800 p-6 rounded-[2rem] shadow-xl">
                  <h3 className="text-white text-sm font-black uppercase tracking-widest mb-2">Same lyrics, new music</h3>
                  <p className="text-sm text-slate-400 mb-4">
                    Changes the melody, sound and delivery. Your words stay exactly as they are. {COSTS.EDIT_SONG} credit.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {NEW_MUSIC_FEELS.map(({ label, feel }) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => handleNewMusic(feel)}
                        disabled={isMakingMusic || isQuickEditing}
                        className="py-3 px-2 rounded-xl text-sm font-bold border border-slate-700 bg-slate-900/40 text-slate-200 hover:border-cyan-400 hover:text-cyan-200 transition-all disabled:opacity-50"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="mt-4 min-h-[24px] flex items-center gap-3 text-sm text-slate-400" aria-live="polite">
                    {isMakingMusic && <span className="flex items-center gap-2"><LoadingSpinner /> Finding a new direction…</span>}
                    {!isMakingMusic && historyIndex > 0 && (
                      <button type="button" onClick={() => setHistoryIndex(historyIndex - 1)} className="underline hover:text-white">
                        Undo last change
                      </button>
                    )}
                  </div>
              </div>

              <MetaTagLibrary
                onTagClick={insertTagAtCursor}
                onDragStart={(e, tag) => {
                  // Desktop nicety: native drag drops the tag text into the textarea.
                  e.dataTransfer.setData('text', tag);
                }}
              />

              <div className="bg-[#161030] border border-slate-800 p-6 md:p-10 rounded-[2rem] md:rounded-[3rem] shadow-xl">
                  <h3 className="text-white text-sm font-black uppercase tracking-widest mb-8 flex items-center gap-3"><ImageIcon /> Session Art</h3>
                  <div className={`${artAspect === "9:16" ? "aspect-[9/16]" : artAspect === "1:1" ? "aspect-square" : "aspect-[16/9]"} w-full bg-[#140e28] rounded-[2rem] flex items-center justify-center text-slate-800 border-2 border-dashed border-slate-800/40 mb-5 overflow-hidden relative`}>
                      {isGeneratingArt ? <LoadingSpinner /> : albumArt ? <img src={albumArt} alt="Artwork" className="w-full h-full object-cover" /> : <ImageIcon />}
                  </div>
                  <div className="grid grid-cols-3 gap-2 mb-5">
                    {(["9:16", "1:1", "16:9"] as const).map((ratio) => (
                      <button
                        key={ratio}
                        type="button"
                        onClick={() => setArtAspect(ratio)}
                        className={`py-2 rounded-xl text-xs font-black border transition-all ${
                          artAspect === ratio
                            ? "bg-indigo-500/20 border-indigo-400 text-indigo-300"
                            : "bg-slate-900/40 border-slate-700 text-slate-400 hover:text-white"
                        }`}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>
                  <button onClick={handleGenerateArtwork} disabled={isGeneratingArt} className="w-full bg-indigo-900/10 hover:bg-indigo-900/20 py-5 rounded-[1.5rem] text-sm font-black uppercase tracking-[0.14em] md:tracking-[0.3em] text-indigo-500 border border-indigo-900/20 transition-all">
                      {isGeneratingArt ? 'Visualizing...' : 'Generate Art'}
                  </button>
                  {albumArt && (
                    <button onClick={handleDownloadArt} className="w-full mt-3 bg-slate-900/30 hover:bg-slate-800/50 py-4 rounded-[1.2rem] text-xs font-black uppercase tracking-[0.14em] md:tracking-[0.2em] text-slate-200 border border-slate-700/70 transition-all flex items-center justify-center gap-2">
                      <DownloadIcon />
                      Download Art
                    </button>
                  )}
              </div>
          </div>
      </div>

      <div className="py-16 md:py-32">
          <button onClick={onStartOver} className="bg-white text-black px-8 md:px-20 py-4 md:py-7 rounded-full font-black uppercase tracking-[0.12em] md:tracking-[0.2em] text-sm md:text-base hover:scale-105 transition-all shadow-2xl active:scale-95">Start New Session</button>
      </div>

      <style>{`
        .studio-text-layer {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          padding: 64px; 
          
          /* CRITICAL: Identical metrics across all layers for cursor accuracy */
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
          font-size: 24px; 
          font-weight: 700;
          line-height: 1.6;
          letter-spacing: normal;
          text-transform: none;
          
          white-space: pre-wrap;
          word-break: break-word;
          overflow: auto;
          box-sizing: border-box;
          border: none;
          outline: none;
          margin: 0;
        }

        .studio-backdrop {
          z-index: 0;
          pointer-events: none;
          color: rgba(255, 255, 255, 0.9);
        }

        .studio-input {
          z-index: 10;
          background: transparent !important;
          color: transparent !important;
        }

        /* Span decorators MUST NOT change character width/height */
        .studio-structure-tag {
          color: #fb923c;
          background: rgba(249, 115, 22, 0.15);
          border-radius: 4px;
          padding: 0 4px;
        }
        .studio-vocal-cue {
          color: #34d399; 
          background: rgba(52, 211, 153, 0.1);
          font-style: italic;
        }

        .studio-text-layer::-webkit-scrollbar { width: 12px; }
        .studio-text-layer::-webkit-scrollbar-track { background: transparent; }
        .studio-text-layer::-webkit-scrollbar-thumb { background: #1e1540; border-radius: 10px; }

        @media (max-width: 768px) {
          .studio-text-layer {
            padding: 20px;
            font-size: 17px;
            line-height: 1.55;
          }
        }
      `}</style>
    </div>
  );
};

export default LyricsDisplay;
