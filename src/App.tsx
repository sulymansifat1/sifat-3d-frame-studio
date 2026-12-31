import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWaveform,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Download,
  Film,
  FolderOutput,
  Layers,
  Mic,
  Music,
  Palette,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  Type,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  captureSingleFrame,
  detectVideoFps,
  extractFramesToLocalFolder,
  extractFramesToZip,
  formatBytes,
  formatTimecode,
  generateTimelineThumbnails,
  sanitizeBaseName,
  supportsDirectFolderSave,
  type ExtractedPreview,
  type ExtractionProgress,
  type VideoMeta,
} from './lib/frameExtractor';
import {
  autoGenerateCues,
  BANGLA_FONTS,
  decodeAudioWaveform,
  DEFAULT_SUBTITLE_STYLE,
  exportCuesToSrt,
  exportEditedVideo,
  renderSubtitleOnCanvas,
  STUDIO_BGM_PRESET,
  STUDIO_SFX_LIBRARY,
  SUBTITLE_ANIMATIONS,
  type SfxCue,
  type SubtitleCue,
  type SubtitleStyle,
} from './lib/subtitleEngine';

const FPS_PRESETS = [24, 29.97, 30, 60];
const SPEED_PRESETS = [0.5, 0.75, 1, 1.25];

type StudioMode = 'editor' | 'frames';
type EditorTab = 'voice' | 'sfx' | 'subtitles' | 'style';

export function App() {
  const [mode, setMode] = useState<StudioMode>('editor');
  const [editorTab, setEditorTab] = useState<EditorTab>('voice');

  // Media state
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [meta, setMeta] = useState<VideoMeta | null>(null);
  const [detectingFps, setDetectingFps] = useState(false);

  // Voiceover state
  const [voiceUrl, setVoiceUrl] = useState<string | null>(null);
  const [voiceName, setVoiceName] = useState<string | null>(null);
  const [voiceDuration, setVoiceDuration] = useState<number>(0);
  const [waveform, setWaveform] = useState<number[]>([]);
  const [videoVolume, setVideoVolume] = useState<number>(1);
  const [voiceVolume, setVoiceVolume] = useState<number>(1);
  const [voiceOffset, setVoiceOffset] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  // SFX & BGM state
  const [sfxCues, setSfxCues] = useState<SfxCue[]>([]);
  const [selectedSfxId, setSelectedSfxId] = useState<string | null>(null);
  const [bgmUrl, setBgmUrl] = useState<string | null>(null);
  const [bgmName, setBgmName] = useState<string | null>(null);
  const [bgmVolume, setBgmVolume] = useState<number>(0.16);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const sfxInputRef = useRef<HTMLInputElement | null>(null);
  const bgmInputRef = useRef<HTMLInputElement | null>(null);
  const lastSfxTimeRef = useRef<number>(-1);

  // Subtitles state
  const [scriptDraft, setScriptDraft] = useState<string>('');
  const [wordsPerCue, setWordsPerCue] = useState<number>(3);
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [selectedCueId, setSelectedCueId] = useState<string | null>(null);
  const [subStyle, setSubStyle] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE);

  // Playback & timeline refs/state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const voiceInputRef = useRef<HTMLInputElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [startTime, setStartTime] = useState(0);
  const [endTime, setEndTime] = useState(0);
  const [timelineThumbs, setTimelineThumbs] = useState<string[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  // Frame extractor settings & state
  const [fps, setFps] = useState<number>(30);
  const [quality, setQuality] = useState<number>(0.95);
  const [prefix, setPrefix] = useState<string>('frame_');
  const [isExtracting, setIsExtracting] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const pausedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<ExtractionProgress | null>(null);
  const [previews, setPreviews] = useState<ExtractedPreview[]>([]);
  const [lightbox, setLightbox] = useState<ExtractedPreview | null>(null);

  // Final Video Export state
  const [isExportingVideo, setIsExportingVideo] = useState(false);
  const [exportPercent, setExportPercent] = useState(0);
  const [exportTime, setExportTime] = useState(0);
  const exportAbortRef = useRef<AbortController | null>(null);

  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const canDirectSave = useMemo(() => supportsDirectFolderSave(), []);
  const totalFramesToExtract = useMemo(() => {
    if (!meta) return 0;
    const span = Math.max(0, endTime - startTime);
    return Math.max(1, Math.floor(span * fps) + 1);
  }, [meta, startTime, endTime, fps]);
  const currentFrameNumber = useMemo(() => Math.floor(currentTime * fps) + 1, [currentTime, fps]);

  const estSizeLabel = useMemo(() => {
    if (!meta) return '—';
    const megapixels = (meta.width * meta.height) / 1_000_000;
    const bytesPerFrame = megapixels * (90_000 + quality * 130_000);
    return `~${formatBytes(bytesPerFrame * totalFramesToExtract)}`;
  }, [meta, quality, totalFramesToExtract]);

  const isBusy = isExtracting || isExportingVideo;

  // Cleanup blob URLs
  useEffect(() => () => { if (videoUrl) URL.revokeObjectURL(videoUrl); }, [videoUrl]);
  useEffect(() => () => { if (voiceUrl) URL.revokeObjectURL(voiceUrl); }, [voiceUrl]);

  // Keep video & voiceover volumes + playback rate synced
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = videoVolume;
      videoRef.current.muted = videoVolume === 0;
      videoRef.current.playbackRate = playbackRate;
    }
  }, [videoVolume, playbackRate]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = Math.min(1, voiceVolume);
      audioRef.current.playbackRate = playbackRate;
    }
  }, [voiceVolume, playbackRate]);

  useEffect(() => {
    if (bgmAudioRef.current) {
      bgmAudioRef.current.volume = Math.min(1, bgmVolume);
      bgmAudioRef.current.playbackRate = playbackRate;
    }
  }, [bgmVolume, playbackRate]);

  // Trigger placed SFX cues live as playhead crosses their start timestamps
  const triggerLiveSfx = useCallback(
    (t: number) => {
      const prev = lastSfxTimeRef.current;
      lastSfxTimeRef.current = t;
      if (prev < 0 || t < prev || t - prev > 0.35) return;
      for (const cue of sfxCues) {
        if (cue.start >= prev && cue.start < t) {
          const a = new Audio(cue.url);
          a.volume = Math.min(1, cue.volume);
          a.play().catch(() => {});
        }
      }
    },
    [sfxCues]
  );

  // Sync voiceover element to video time
  const syncVoiceToTime = useCallback(
    (vidTime: number, shouldPlay: boolean) => {
      const a = audioRef.current;
      if (!a || !voiceUrl) return;
      const targetA = vidTime - voiceOffset;
      if (targetA < 0 || (voiceDuration > 0 && targetA >= voiceDuration)) {
        a.pause();
        return;
      }
      if (Math.abs(a.currentTime - targetA) > 0.12) {
        a.currentTime = targetA;
      }
      if (shouldPlay && a.paused) {
        a.play().catch(() => {});
      } else if (!shouldPlay && !a.paused) {
        a.pause();
      }
    },
    [voiceUrl, voiceOffset, voiceDuration]
  );

  // Live Subtitle Canvas Overlay Renderer (60fps smooth while playing, instant on scrub/style change)
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const canvas = overlayCanvasRef.current;
      if (canvas && meta) {
        if (canvas.width !== meta.width || canvas.height !== meta.height) {
          canvas.width = meta.width;
          canvas.height = meta.height;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          const t = videoRef.current ? videoRef.current.currentTime : currentTime;
          if (mode === 'editor' && cues.length > 0) {
            renderSubtitleOnCanvas(ctx, canvas.width, canvas.height, t, cues, subStyle);
          }
        }
      }
      if (isPlaying) {
        if (videoRef.current) {
          const t = videoRef.current.currentTime;
          setCurrentTime(t);
          syncVoiceToTime(t, true);
          triggerLiveSfx(t);
        }
        raf = requestAnimationFrame(draw);
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, currentTime, cues, subStyle, meta, mode, syncVoiceToTime, triggerLiveSfx]);

  const handleLoadVideo = useCallback(async (file: File) => {
    if (!file.type.startsWith('video/') && !/\.(mp4|mov|webm|mkv|m4v)$/i.test(file.name)) {
      setStatusBanner({ type: 'error', text: 'Please select a valid video file (MP4, MOV, WebM).' });
      return;
    }
    setStatusBanner(null);
    setProgress(null);
    setPreviews([]);
    setTimelineThumbs([]);
    setIsPlaying(false);
    setCurrentTime(0);

    const url = URL.createObjectURL(file);
    setVideoUrl(url);

    const probe = document.createElement('video');
    probe.src = url;
    probe.muted = true;
    probe.preload = 'metadata';

    await new Promise<void>((res, rej) => {
      probe.onloadedmetadata = () => res();
      probe.onerror = () => rej(new Error('Could not read video metadata'));
    });

    const duration = probe.duration || 0;
    const width = probe.videoWidth || 1080;
    const height = probe.videoHeight || 1920;
    const baseName = sanitizeBaseName(file.name);

    setMeta({
      name: file.name,
      baseName,
      sizeBytes: file.size,
      duration,
      width,
      height,
      detectedFps: 30,
    });
    setStartTime(0);
    setEndTime(duration);
    setFps(30);

    setDetectingFps(true);
    detectVideoFps(url)
      .then((detected) => {
        setMeta((prev) => (prev ? { ...prev, detectedFps: detected } : prev));
        setFps(detected);
      })
      .finally(() => setDetectingFps(false));

    generateTimelineThumbnails(url, duration, 18)
      .then((thumbs) => setTimelineThumbs(thumbs))
      .catch(() => {});
  }, []);

  const handleLoadVoiceover = useCallback(async (file: File) => {
    if (!file.type.startsWith('audio/') && !/\.(wav|mp3|m4a|ogg|aac|flac)$/i.test(file.name)) {
      setStatusBanner({ type: 'error', text: 'Please select a valid audio file (WAV, MP3, M4A, OGG).' });
      return;
    }
    const url = URL.createObjectURL(file);
    setVoiceUrl(url);
    setVoiceName(file.name);
    setVoiceOffset(0);
    // Auto-mute original video audio when user uploads a replacement Bangla voiceover!
    setVideoVolume(0);
    setVoiceVolume(1);

    try {
      const wf = await decodeAudioWaveform(file, 220);
      setVoiceDuration(wf.duration);
      setWaveform(wf.peaks);
      setStatusBanner({
        type: 'success',
        text: `Voiceover loaded: "${file.name}" (${wf.duration.toFixed(2)}s) — original video audio auto-muted for clean sync!`,
      });
    } catch {
      setStatusBanner({ type: 'info', text: `Voiceover "${file.name}" loaded.` });
    }
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || isBusy) return;
    if (v.paused) {
      lastSfxTimeRef.current = v.currentTime;
      v.play().catch(() => {});
      syncVoiceToTime(v.currentTime, true);
      if (bgmAudioRef.current && bgmUrl) {
        bgmAudioRef.current.currentTime = v.currentTime % Math.max(1, bgmAudioRef.current.duration || 16);
        bgmAudioRef.current.play().catch(() => {});
      }
      setIsPlaying(true);
    } else {
      v.pause();
      audioRef.current?.pause();
      bgmAudioRef.current?.pause();
      setIsPlaying(false);
    }
  }, [isBusy, syncVoiceToTime, bgmUrl]);

  const seekTo = useCallback(
    (t: number) => {
      const v = videoRef.current;
      if (!v || !meta) return;
      const clamped = Math.max(0, Math.min(meta.duration, t));
      v.currentTime = clamped;
      setCurrentTime(clamped);
      syncVoiceToTime(clamped, !v.paused);
    },
    [meta, syncVoiceToTime]
  );

  const stepFrame = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v || !meta) return;
      v.pause();
      audioRef.current?.pause();
      setIsPlaying(false);
      seekTo(v.currentTime + delta / fps);
    },
    [fps, meta, seekTo]
  );

  const handleSnapCurrent = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !meta) return;
    const fileName = `${meta.baseName}_${prefix}${String(currentFrameNumber).padStart(5, '0')}.jpg`;
    await captureSingleFrame(v, fileName, quality);
    setStatusBanner({ type: 'info', text: `Saved current frame as ${fileName}` });
  }, [meta, prefix, currentFrameNumber, quality]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!meta || isBusy) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepFrame(e.shiftKey ? -10 : -1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepFrame(e.shiftKey ? 10 : 1);
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSnapCurrent();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [meta, isBusy, togglePlay, stepFrame, handleSnapCurrent]);

  // Subtitle actions
  const handleAutoGenerateCues = () => {
    const dur = voiceDuration > 0 ? voiceDuration : meta?.duration || 30;
    const generated = autoGenerateCues(scriptDraft, dur, wordsPerCue, Math.max(0, voiceOffset + 0.05));
    setCues(generated);
    setSelectedCueId(generated[0]?.id ?? null);
    setStatusBanner({
      type: 'success',
      text: `Generated ${generated.length} timed Bangla subtitle cues across ${dur.toFixed(1)}s!`,
    });
  };

  const updateCue = (id: string, patch: Partial<SubtitleCue>) => {
    setCues((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const addCueAtPlayhead = () => {
    const start = Math.round(currentTime * 100) / 100;
    const end = Math.round(Math.min(meta?.duration || start + 2, start + 1.8) * 100) / 100;
    const nc: SubtitleCue = { id: `cue_${Date.now()}`, start, end, text: 'নতুন সাবটাইটেল' };
    setCues((prev) => [...prev, nc].sort((a, b) => a.start - b.start));
    setSelectedCueId(nc.id);
  };

  const deleteCue = (id: string) => {
    setCues((prev) => prev.filter((c) => c.id !== id));
    if (selectedCueId === id) setSelectedCueId(null);
  };

  // Final Video Export (Video + Voiceover + Colored Bangla Subtitles)
  const handleExportFinalVideo = async () => {
    if (!videoUrl || !meta || isBusy) return;
    videoRef.current?.pause();
    audioRef.current?.pause();
    setIsPlaying(false);

    const controller = new AbortController();
    exportAbortRef.current = controller;
    setIsExportingVideo(true);
    setExportPercent(0);
    setExportTime(0);
    setStatusBanner(null);

    try {
      const res = await exportEditedVideo({
        videoUrl,
        voiceUrl,
        videoVolume,
        voiceVolume,
        voiceOffset,
        bgmUrl,
        bgmVolume,
        sfxCues,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        cues,
        style: subStyle,
        baseName: meta.baseName,
        signal: controller.signal,
        onProgress: (pct, t) => {
          setExportPercent(pct);
          setExportTime(t);
        },
      });
      setStatusBanner({
        type: 'success',
        text: `Final Bangla video saved as "${res.fileName}" (${formatBytes(res.sizeBytes)})!`,
      });
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      if (e?.name === 'AbortError') {
        setStatusBanner({ type: 'info', text: 'Video export cancelled.' });
      } else {
        setStatusBanner({ type: 'error', text: e?.message || 'Video export failed.' });
      }
    } finally {
      setIsExportingVideo(false);
      exportAbortRef.current = null;
    }
  };

  // Frame Extraction actions (preserved 100%)
  const startExtraction = async (exMode: 'folder' | 'zip') => {
    if (!videoUrl || !meta || isBusy) return;
    videoRef.current?.pause();
    audioRef.current?.pause();
    setIsPlaying(false);

    const controller = new AbortController();
    abortRef.current = controller;
    pausedRef.current = false;
    setIsPaused(false);
    setIsExtracting(true);
    setStatusBanner(null);
    setPreviews([]);
    setProgress({
      current: 0,
      total: totalFramesToExtract,
      percent: 0,
      fpsRate: 0,
      etaSeconds: 0,
      currentFileName: 'Preparing...',
    });

    const opts = {
      videoUrl,
      baseName: meta.baseName,
      fps,
      quality,
      startTime,
      endTime,
      prefix: prefix || 'frame_',
      signal: controller.signal,
      isPaused: () => pausedRef.current,
      onProgress: (p: ExtractionProgress) => setProgress(p),
      onPreviewFrame: (frame: ExtractedPreview) => setPreviews((prev) => [...prev.slice(-119), frame]),
    };

    try {
      if (exMode === 'folder') {
        const res = await extractFramesToLocalFolder(opts);
        setStatusBanner({
          type: 'success',
          text: `Saved all ${res.savedCount.toLocaleString()} JPG frames directly into "${res.folderName}"!`,
        });
      } else {
        const res = await extractFramesToZip(opts);
        setStatusBanner({
          type: 'success',
          text: `Downloaded ${res.savedCount.toLocaleString()} JPG frames in "${res.zipName}"!`,
        });
      }
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      if (e?.name === 'AbortError') {
        setStatusBanner({ type: 'info', text: 'Frame extraction cancelled.' });
      } else {
        setStatusBanner({ type: 'error', text: e?.message || 'Frame extraction failed.' });
      }
    } finally {
      setIsExtracting(false);
      setIsPaused(false);
      pausedRef.current = false;
      abortRef.current = null;
    }
  };

  const handleTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!timelineRef.current || !meta) return;
    const rect = timelineRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekTo(ratio * meta.duration);
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (file.type.startsWith('audio/') || /\.(wav|mp3|m4a|ogg)$/i.test(file.name)) {
      handleLoadVoiceover(file);
    } else {
      handleLoadVideo(file);
    }
  };

  const isVertical = meta ? meta.height > meta.width : true;

  return (
    <div
      className="min-h-screen flex flex-col bg-[#07080c] text-zinc-100"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={() => setIsDraggingOver(false)}
      onDrop={onDrop}
    >
      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm,.mkv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleLoadVideo(f);
          e.target.value = '';
        }}
      />
      <input
        ref={voiceInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.ogg,.aac"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleLoadVoiceover(f);
          e.target.value = '';
        }}
      />
      {/* Hidden SFX & BGM File Inputs */}
      <input
        ref={sfxInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.ogg"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            const url = URL.createObjectURL(f);
            const nc: SfxCue = {
              id: `sfx_${Date.now()}`,
              name: f.name.replace(/\.[^/.]+$/, ''),
              url,
              start: Math.round(currentTime * 100) / 100,
              volume: 0.85,
            };
            setSfxCues((prev) => [...prev, nc].sort((a, b) => a.start - b.start));
            setSelectedSfxId(nc.id);
            setStatusBanner({ type: 'success', text: `Added custom SFX "${nc.name}" at ${nc.start.toFixed(2)}s` });
          }
          e.target.value = '';
        }}
      />
      <input
        ref={bgmInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.ogg"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            setBgmUrl(URL.createObjectURL(f));
            setBgmName(f.name);
            setStatusBanner({ type: 'success', text: `Loaded BGM "${f.name}"` });
          }
          e.target.value = '';
        }}
      />
      {/* Synced Voiceover & BGM Audio Elements */}
      {voiceUrl && <audio ref={audioRef} src={voiceUrl} preload="auto" />}
      {bgmUrl && <audio ref={bgmAudioRef} src={bgmUrl} loop preload="auto" />}

      {/* TOP STUDIO HEADER */}
      <header className="h-15 shrink-0 border-b border-white/[0.08] bg-[#0a0c12]/95 backdrop-blur-md px-4 flex items-center justify-between gap-3">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 flex items-center justify-center shadow-lg shadow-amber-500/20">
            <Clapperboard className="w-4.5 h-4.5 text-zinc-950 stroke-[2.5]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold tracking-tight text-sm md:text-base text-white">
                SIFAT 3D <span className="text-amber-400">VISUALS</span>
              </span>
              <span className="hidden sm:inline-block text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/25">
                Studio v2.0
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 leading-none mt-0.5 hidden sm:block">
              Bangla 3D Video Editor • Voiceover Sync • Frame Extractor
            </p>
          </div>
        </div>

        {/* Center Mode Switcher */}
        <div className="flex items-center bg-black/50 p-1 rounded-xl border border-white/10">
          <button
            onClick={() => setMode('editor')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
              mode === 'editor'
                ? 'bg-gradient-to-r from-amber-400 to-orange-500 text-zinc-950 shadow'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Subtitles className="w-3.5 h-3.5" />
            <span>Video & Subtitle Editor</span>
          </button>
          <button
            onClick={() => setMode('frames')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
              mode === 'frames'
                ? 'bg-gradient-to-r from-cyan-400 to-emerald-400 text-zinc-950 shadow'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            <span>Frame Extractor</span>
          </button>
        </div>

        {/* Quick Media Import Buttons */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isBusy}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] border border-white/10 text-xs font-medium text-white transition cursor-pointer disabled:opacity-40"
          >
            <Upload className="w-3.5 h-3.5 text-amber-400" />
            <span>{meta ? 'Video' : 'Import Video'}</span>
          </button>
          <button
            onClick={() => voiceInputRef.current?.click()}
            disabled={isBusy}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-xs font-medium text-amber-200 transition cursor-pointer disabled:opacity-40"
          >
            <Mic className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden md:inline">{voiceName ? 'Voiceover ✓' : 'Add Voiceover'}</span>
          </button>
        </div>
      </header>

      {/* STATUS BANNER */}
      {statusBanner && (
        <div
          className={`px-4 py-2 text-xs flex items-center justify-between border-b ${
            statusBanner.type === 'success'
              ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-200'
              : statusBanner.type === 'error'
              ? 'bg-rose-500/12 border-rose-500/25 text-rose-200'
              : 'bg-amber-500/12 border-amber-500/25 text-amber-200'
          }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusBanner.text}</span>
          </div>
          <button onClick={() => setStatusBanner(null)} className="p-0.5 hover:bg-white/10 rounded cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* MAIN WORKSPACE */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* LEFT + CENTER: MONITOR + MULTI-TRACK TIMELINE */}
        <div className="flex-1 flex flex-col min-w-0 border-r border-white/[0.06]">
          {/* VIDEO + LIVE SUBTITLE MONITOR */}
          <div className="flex-1 relative studio-grid flex items-center justify-center p-4 md:p-5 min-h-[360px] overflow-hidden">
            {!videoUrl ? (
              <div
                onClick={() => fileInputRef.current?.click()}
                className={`w-full max-w-xl rounded-2xl border-2 border-dashed p-10 text-center transition-all cursor-pointer ${
                  isDraggingOver
                    ? 'border-amber-400 bg-amber-500/10 scale-[1.01]'
                    : 'border-white/15 bg-[#0c0e16]/90 hover:border-amber-400/60 hover:bg-[#101320]'
                }`}
              >
                <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-amber-500/20 to-rose-500/20 border border-amber-400/30 flex items-center justify-center">
                  <Clapperboard className="w-7 h-7 text-amber-400" />
                </div>
                <h1 className="text-xl font-bold text-white mb-2">
                  Sifat 3D Visuals — Pro Bangla Shorts Studio
                </h1>
                <p className="text-sm text-zinc-400 max-w-md mx-auto mb-6">
                  Drop your <span className="text-white font-medium">3D Video</span> &{' '}
                  <span className="text-amber-300 font-medium">Bangla Voiceover</span> to sync audio,
                  add colored Bangla subtitles, export final video locally, or extract every frame as{' '}
                  <span className="text-cyan-300 font-mono">.JPG</span>.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <span className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 text-zinc-950 font-bold text-sm shadow-lg shadow-amber-500/25">
                    <Upload className="w-4 h-4" />
                    <span>Import Video</span>
                  </span>
                </div>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-[11px] text-zinc-500 font-mono">
                  <span>6 BANGLA FONTS</span>
                  <span>•</span>
                  <span>VOICEOVER SYNC</span>
                  <span>•</span>
                  <span>LOCAL VIDEO & JPG EXPORT</span>
                </div>
              </div>
            ) : (
              <div className="relative flex flex-col items-center justify-center w-full h-full">
                <div
                  className={`relative rounded-xl overflow-hidden bg-black shadow-2xl shadow-black/80 border border-white/12 ${
                    isVertical ? 'h-[50vh] max-h-[520px] aspect-[9/16]' : 'w-full max-w-3xl aspect-video'
                  }`}
                >
                  <video
                    ref={videoRef}
                    src={videoUrl}
                    playsInline
                    onTimeUpdate={(e) => {
                      const t = e.currentTarget.currentTime;
                      setCurrentTime(t);
                    }}
                    onEnded={() => {
                      setIsPlaying(false);
                      audioRef.current?.pause();
                    }}
                    onClick={togglePlay}
                    className="w-full h-full object-contain cursor-pointer"
                  />
                  {/* Real-time Colored Bangla Subtitle Canvas Overlay */}
                  <canvas
                    ref={overlayCanvasRef}
                    onClick={togglePlay}
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  />

                  {/* Top HUD */}
                  <div className="absolute top-3 left-3 flex items-center gap-1.5 pointer-events-none">
                    <div className="px-2 py-0.5 rounded bg-black/75 backdrop-blur border border-white/15 font-mono text-[11px] text-amber-300 font-semibold">
                      {formatTimecode(currentTime, fps)}
                    </div>
                    <div className="px-2 py-0.5 rounded bg-black/75 backdrop-blur border border-white/15 font-mono text-[10px] text-zinc-200">
                      {meta?.width}×{meta?.height} • {detectingFps ? '...' : `${fps}fps`}
                    </div>
                  </div>

                  {/* Export / Extraction Overlay */}
                  {isExportingVideo && (
                    <div className="absolute inset-0 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center p-5 text-center">
                      <div className="font-mono text-xs text-amber-300 mb-1">
                        RENDERING FINAL BANGLA VIDEO...
                      </div>
                      <div className="text-3xl font-bold font-mono text-white">
                        {exportPercent.toFixed(0)}%
                      </div>
                      <div className="text-xs font-mono text-zinc-400 mt-1">
                        {exportTime.toFixed(1)}s / {(meta?.duration || 0).toFixed(1)}s
                      </div>
                      <button
                        onClick={() => exportAbortRef.current?.abort()}
                        className="mt-4 px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-400/40 text-rose-200 text-xs font-semibold cursor-pointer"
                      >
                        Cancel Export
                      </button>
                    </div>
                  )}

                  {isExtracting && progress && (
                    <div className="absolute inset-0 bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center p-5 text-center">
                      {progress.previewUrl && (
                        <img
                          src={progress.previewUrl}
                          alt=""
                          className="h-32 rounded-lg border border-cyan-400/40 shadow-lg mb-3 object-contain"
                        />
                      )}
                      <div className="font-mono text-xs text-cyan-300 mb-1">
                        {isPaused ? 'PAUSED' : 'EXTRACTING JPG FRAMES...'}
                      </div>
                      <div className="text-2xl font-bold font-mono text-white">
                        {progress.current.toLocaleString()} / {progress.total.toLocaleString()}
                      </div>
                      <div className="text-xs font-mono text-zinc-400 mt-1">
                        {progress.currentFileName} • {progress.fpsRate.toFixed(1)} f/s
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* TRANSPORT + MULTI-TRACK TIMELINE */}
          <div className="shrink-0 border-t border-white/[0.08] bg-[#0a0c12] p-3 md:p-4 space-y-2.5">
            {/* Transport Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <button
                  onClick={() => seekTo(0)}
                  disabled={!meta || isBusy}
                  className="p-2 rounded-lg hover:bg-white/10 text-zinc-300 disabled:opacity-30 cursor-pointer"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                <button
                  onClick={() => stepFrame(-1)}
                  disabled={!meta || isBusy}
                  className="p-2 rounded-lg hover:bg-white/10 text-zinc-300 disabled:opacity-30 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  onClick={togglePlay}
                  disabled={!meta || isBusy}
                  className="px-4 py-2 rounded-lg bg-gradient-to-r from-amber-400 to-orange-500 hover:from-amber-300 hover:to-orange-400 text-zinc-950 font-bold flex items-center gap-1.5 disabled:opacity-30 cursor-pointer transition"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>
                <button
                  onClick={() => stepFrame(1)}
                  disabled={!meta || isBusy}
                  className="p-2 rounded-lg hover:bg-white/10 text-zinc-300 disabled:opacity-30 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  onClick={() => meta && seekTo(meta.duration)}
                  disabled={!meta || isBusy}
                  className="p-2 rounded-lg hover:bg-white/10 text-zinc-300 disabled:opacity-30 cursor-pointer"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              </div>

              {/* Speed + Audio Mute + Snap Frame */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center bg-white/[0.04] border border-white/10 rounded-lg p-0.5">
                  {SPEED_PRESETS.map((sp) => (
                    <button
                      key={sp}
                      onClick={() => setPlaybackRate(sp)}
                      className={`px-2 py-1 rounded text-[10px] font-mono cursor-pointer ${
                        playbackRate === sp ? 'bg-amber-400 text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {sp}x
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => setVideoVolume((v) => (v > 0 ? 0 : 1))}
                  disabled={!meta}
                  title="Mute / Unmute Original Video Audio"
                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] font-mono text-zinc-200 flex items-center gap-1 cursor-pointer disabled:opacity-30"
                >
                  {videoVolume > 0 ? <Volume2 className="w-3.5 h-3.5 text-cyan-400" /> : <VolumeX className="w-3.5 h-3.5 text-rose-400" />}
                  <span>Vid</span>
                </button>
                {mode === 'frames' && (
                  <>
                    <button
                      onClick={() => meta && setStartTime(Math.min(currentTime, Math.max(0, endTime - 0.1)))}
                      disabled={!meta || isBusy}
                      className="px-2 py-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-[11px] font-mono text-zinc-200 flex items-center gap-1 cursor-pointer"
                    >
                      <Scissors className="w-3 h-3 text-amber-400" /> IN
                    </button>
                    <button
                      onClick={() => meta && setEndTime(Math.max(currentTime, Math.min(meta.duration, startTime + 0.1)))}
                      disabled={!meta || isBusy}
                      className="px-2 py-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-[11px] font-mono text-zinc-200 flex items-center gap-1 cursor-pointer"
                    >
                      <Scissors className="w-3 h-3 text-amber-400" /> OUT
                    </button>
                    <button
                      onClick={() => meta && (setStartTime(0), setEndTime(meta.duration))}
                      disabled={!meta || isBusy}
                      className="p-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-zinc-300 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                <button
                  onClick={handleSnapCurrent}
                  disabled={!meta || isBusy}
                  className="px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/30 text-[11px] font-medium text-cyan-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-30"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Snap JPG</span>
                </button>
              </div>
            </div>

            {/* MULTI-TRACK NLE TIMELINE */}
            <div ref={timelineRef} onClick={handleTimelineClick} className="relative space-y-1.5 cursor-pointer select-none">
              {/* V1: VIDEO FILMSTRIP */}
              <div className="relative h-12 rounded-lg bg-[#12151f] border border-white/10 overflow-hidden">
                {timelineThumbs.length > 0 ? (
                  <div className="absolute inset-0 flex">
                    {timelineThumbs.map((src, i) => (
                      <img key={i} src={src} alt="" className="h-full flex-1 object-cover opacity-70 pointer-events-none" />
                    ))}
                  </div>
                ) : (
                  <div className="absolute inset-0 flex items-center justify-center text-[10px] font-mono text-zinc-500">
                    V1 • VIDEO TRACK
                  </div>
                )}
                <span className="absolute top-1 left-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-mono text-cyan-300">
                  V1 VIDEO
                </span>
              </div>

              {/* A1: BANGLA VOICEOVER WAVEFORM TRACK */}
              <div className="relative h-10 rounded-lg bg-[#11131d] border border-white/10 overflow-hidden flex items-center">
                {waveform.length > 0 && meta ? (
                  <div
                    className="h-full flex items-center gap-[1px] px-1"
                    style={{
                      marginLeft: `${(voiceOffset / Math.max(1, meta.duration)) * 100}%`,
                      width: `${Math.min(100, (voiceDuration / Math.max(1, meta.duration)) * 100)}%`,
                    }}
                  >
                    {waveform.map((pk, idx) => (
                      <div
                        key={idx}
                        className="flex-1 bg-amber-400/80 rounded-full min-w-[1px]"
                        style={{ height: `${Math.max(8, pk * 86)}%` }}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="w-full text-center text-[10px] font-mono text-zinc-500">
                    A1 • BANGLA VOICEOVER WAVEFORM (CLICK &ldquo;ADD VOICEOVER&rdquo;)
                  </div>
                )}
                <span className="absolute top-1 left-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-mono text-amber-300">
                  A1 VOICEOVER {voiceOffset !== 0 ? `(${voiceOffset > 0 ? '+' : ''}${voiceOffset.toFixed(2)}s)` : ''}
                </span>
              </div>

              {/* A2: SFX TRACK */}
              {mode === 'editor' && (
                <div className="relative h-7 rounded-lg bg-[#10121b] border border-white/10 overflow-hidden">
                  {sfxCues.length > 0 && meta ? (
                    sfxCues.map((c) => {
                      const left = (c.start / Math.max(0.1, meta.duration)) * 100;
                      const isSel = c.id === selectedSfxId;
                      return (
                        <div
                          key={c.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedSfxId(c.id);
                            setEditorTab('sfx');
                            seekTo(c.start);
                          }}
                          style={{ left: `${Math.min(94, left)}%` }}
                          className={`absolute top-0.5 bottom-0.5 px-1.5 rounded flex items-center text-[9px] font-mono whitespace-nowrap border transition ${
                            isSel
                              ? 'bg-fuchsia-500/40 border-fuchsia-300 text-white font-bold'
                              : 'bg-violet-500/25 border-violet-400/40 text-violet-100 hover:bg-violet-500/40'
                          }`}
                        >
                          ⚡ {c.name}
                        </div>
                      );
                    })
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-zinc-500">
                      A2 • SFX TRACK {bgmName ? `(BGM: ${bgmName})` : '(DROP SFX FROM INSPECTOR)'}
                    </div>
                  )}
                </div>
              )}

              {/* T1: BANGLA SUBTITLES TRACK */}
              {mode === 'editor' && (
                <div className="relative h-8 rounded-lg bg-[#10121b] border border-white/10 overflow-hidden">
                  {cues.length > 0 && meta ? (
                    cues.map((c) => {
                      const left = (c.start / Math.max(0.1, meta.duration)) * 100;
                      const width = Math.max(1.5, ((c.end - c.start) / Math.max(0.1, meta.duration)) * 100);
                      const isSel = c.id === selectedCueId;
                      return (
                        <div
                          key={c.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedCueId(c.id);
                            seekTo(c.start + 0.02);
                          }}
                          style={{ left: `${left}%`, width: `${width}%` }}
                          className={`absolute top-1 bottom-1 rounded px-1.5 flex items-center overflow-hidden text-[10px] truncate border transition ${
                            isSel
                              ? 'bg-amber-400/35 border-amber-300 text-white font-semibold'
                              : 'bg-emerald-500/20 border-emerald-400/40 text-emerald-100 hover:bg-emerald-500/35'
                          }`}
                        >
                          {c.text}
                        </div>
                      );
                    })
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-zinc-500">
                      T1 • BANGLA SUBTITLES TRACK
                    </div>
                  )}
                </div>
              )}

              {/* GLOBAL PLAYHEAD LINE */}
              {meta && meta.duration > 0 && (
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.95)] pointer-events-none z-20"
                  style={{ left: `${(currentTime / meta.duration) * 100}%` }}
                >
                  <div className="w-2.5 h-2.5 -ml-[4px] -mt-1 rounded-full bg-amber-400" />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT INSPECTOR PANEL */}
        <aside className="w-full lg:w-[390px] xl:w-[420px] shrink-0 bg-[#0b0d14] flex flex-col max-h-[calc(100vh-3.75rem)]">
          {mode === 'editor' ? (
            <>
              {/* Editor Inspector Tabs */}
              <div className="p-2 border-b border-white/[0.08] grid grid-cols-4 gap-1 bg-[#090b10]">
                {[
                  { id: 'voice', label: 'Voice', icon: AudioWaveform },
                  { id: 'sfx', label: 'SFX', icon: Music },
                  { id: 'subtitles', label: 'Subs', icon: Type },
                  { id: 'style', label: 'Font', icon: Palette },
                ].map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      onClick={() => setEditorTab(t.id as EditorTab)}
                      className={`py-2 px-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition cursor-pointer ${
                        editorTab === t.id
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-400/35'
                          : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Tab Body */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {editorTab === 'voice' && (
                  <>
                    <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3.5 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-zinc-200">Bangla Voiceover Track</span>
                        <button
                          onClick={() => voiceInputRef.current?.click()}
                          className="px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 text-[11px] font-semibold text-amber-200 cursor-pointer"
                        >
                          {voiceName ? 'Replace Audio' : 'Upload .WAV / .MP3'}
                        </button>
                      </div>
                      {voiceName ? (
                        <div className="text-xs font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2 flex items-center justify-between">
                          <span className="truncate max-w-[200px]">{voiceName}</span>
                          <span>{voiceDuration.toFixed(2)}s</span>
                        </div>
                      ) : (
                        <p className="text-xs text-zinc-500">
                          Upload your Gemini Bangla voiceover (.wav or .mp3) to sync directly with the 3D video.
                        </p>
                      )}
                    </div>

                    {/* Sync Offset Nudger */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-zinc-300 font-medium">Voiceover Sync Offset</span>
                        <span className="font-mono text-amber-300">
                          {voiceOffset >= 0 ? '+' : ''}
                          {voiceOffset.toFixed(2)}s
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-5}
                        max={5}
                        step={0.05}
                        value={voiceOffset}
                        onChange={(e) => setVoiceOffset(Number(e.target.value))}
                        className="w-full accent-amber-400 cursor-pointer"
                      />
                      <div className="grid grid-cols-5 gap-1">
                        {[-0.5, -0.1, 0, 0.1, 0.5].map((n) => (
                          <button
                            key={n}
                            onClick={() => setVoiceOffset((v) => (n === 0 ? 0 : Math.round((v + n) * 100) / 100))}
                            className="py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[10px] font-mono text-zinc-300 cursor-pointer"
                          >
                            {n === 0 ? 'Reset' : `${n > 0 ? '+' : ''}${n}s`}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Mixer Volumes */}
                    <div className="space-y-3 pt-2 border-t border-white/[0.06]">
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-zinc-300">Bangla Voiceover Volume</span>
                          <span className="font-mono text-amber-300">{Math.round(voiceVolume * 100)}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1.5}
                          step={0.05}
                          value={voiceVolume}
                          onChange={(e) => setVoiceVolume(Number(e.target.value))}
                          className="w-full accent-amber-400 cursor-pointer"
                        />
                      </div>
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-zinc-300">Original Video Audio</span>
                          <span className="font-mono text-cyan-300">{Math.round(videoVolume * 100)}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={videoVolume}
                          onChange={(e) => setVideoVolume(Number(e.target.value))}
                          className="w-full accent-cyan-400 cursor-pointer"
                        />
                      </div>
                    </div>
                  </>
                )}

                {editorTab === 'sfx' && (
                  <>
                    {/* Background Music (BGM) Card */}
                    <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                          <Music className="w-3.5 h-3.5 text-violet-400" /> Background Music (BGM)
                        </span>
                        {bgmUrl && (
                          <button
                            onClick={() => { setBgmUrl(null); setBgmName(null); bgmAudioRef.current?.pause(); }}
                            className="text-[10px] text-rose-400 hover:underline cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => {
                            setBgmUrl(STUDIO_BGM_PRESET.url);
                            setBgmName(STUDIO_BGM_PRESET.name);
                            setStatusBanner({ type: 'success', text: `Loaded "${STUDIO_BGM_PRESET.name}"` });
                          }}
                          className="flex-1 py-1.5 px-2 rounded-lg bg-violet-500/20 hover:bg-violet-500/30 border border-violet-400/35 text-[11px] font-semibold text-violet-200 cursor-pointer"
                        >
                          Zack D. Curious BGM
                        </button>
                        <button
                          onClick={() => bgmInputRef.current?.click()}
                          className="py-1.5 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] text-zinc-200 cursor-pointer"
                        >
                          Upload BGM
                        </button>
                      </div>
                      {bgmName && (
                        <div className="space-y-1 pt-1">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-violet-300 truncate max-w-[180px]">{bgmName}</span>
                            <span className="font-mono text-zinc-300">{Math.round(bgmVolume * 100)}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={0.6}
                            step={0.02}
                            value={bgmVolume}
                            onChange={(e) => setBgmVolume(Number(e.target.value))}
                            className="w-full accent-violet-400 cursor-pointer"
                          />
                        </div>
                      )}
                    </div>

                    {/* Built-in Studio SFX Soundboard (15 Zack D. & Medical WAVs) */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-zinc-200">Studio SFX Soundboard (15)</span>
                        <button
                          onClick={() => sfxInputRef.current?.click()}
                          className="px-2 py-1 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-[10px] text-amber-300 flex items-center gap-1 cursor-pointer"
                        >
                          <Upload className="w-3 h-3" /> Custom SFX
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 max-h-[210px] overflow-y-auto pr-1">
                        {STUDIO_SFX_LIBRARY.map((s) => (
                          <div
                            key={s.id}
                            className="flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg bg-white/[0.03] border border-white/10 hover:border-violet-400/40"
                          >
                            <button
                              title="Preview SFX"
                              onClick={() => {
                                const a = new Audio(s.url);
                                a.volume = 0.85;
                                a.play().catch(() => {});
                              }}
                              className="flex items-center gap-1 text-[11px] text-zinc-200 hover:text-amber-300 truncate cursor-pointer"
                            >
                              <Play className="w-2.5 h-2.5 shrink-0 text-violet-400" />
                              <span className="truncate">{s.label}</span>
                            </button>
                            <button
                              title="Drop at Playhead"
                              onClick={() => {
                                const nc: SfxCue = {
                                  id: `sfx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                                  name: s.label,
                                  url: s.url,
                                  start: Math.round(currentTime * 100) / 100,
                                  volume: 0.8,
                                };
                                setSfxCues((prev) => [...prev, nc].sort((a, b) => a.start - b.start));
                                setSelectedSfxId(nc.id);
                              }}
                              className="px-1.5 py-0.5 rounded bg-violet-500/25 hover:bg-violet-500/45 text-[10px] font-mono text-violet-100 cursor-pointer shrink-0"
                            >
                              +
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Placed SFX Timeline Cues */}
                    <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                      <div className="text-xs font-semibold text-zinc-300">
                        Placed SFX on Timeline ({sfxCues.length})
                      </div>
                      {sfxCues.length === 0 ? (
                        <p className="text-[11px] text-zinc-500">
                          Move the playhead to any moment and click &ldquo;+&rdquo; on any SFX above to drop it into your timeline.
                        </p>
                      ) : (
                        <div className="space-y-1.5 max-h-[180px] overflow-y-auto pr-1">
                          {sfxCues.map((c) => (
                            <div
                              key={c.id}
                              onClick={() => setSelectedSfxId(c.id)}
                              className={`rounded-lg p-2 border flex items-center justify-between gap-2 text-[11px] ${
                                c.id === selectedSfxId
                                  ? 'bg-violet-500/15 border-violet-400/50'
                                  : 'bg-white/[0.02] border-white/[0.08]'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="font-medium text-zinc-200 truncate">⚡ {c.name}</div>
                                <div className="flex items-center gap-1.5 mt-1 font-mono text-[10px]">
                                  <span className="text-zinc-500">@</span>
                                  <input
                                    type="number"
                                    step={0.1}
                                    value={c.start}
                                    onChange={(e) =>
                                      setSfxCues((prev) =>
                                        prev.map((x) => (x.id === c.id ? { ...x, start: Math.max(0, Number(e.target.value)) } : x))
                                      )
                                    }
                                    className="w-14 px-1 py-0.5 rounded bg-black/50 border border-white/10 text-amber-300"
                                  />
                                  <span className="text-zinc-500">s</span>
                                  <input
                                    type="range"
                                    min={0.1}
                                    max={1.5}
                                    step={0.05}
                                    value={c.volume}
                                    onChange={(e) =>
                                      setSfxCues((prev) =>
                                        prev.map((x) => (x.id === c.id ? { ...x, volume: Number(e.target.value) } : x))
                                      )
                                    }
                                    className="w-16 accent-violet-400 cursor-pointer"
                                  />
                                </div>
                              </div>
                              <button
                                onClick={() => setSfxCues((prev) => prev.filter((x) => x.id !== c.id))}
                                className="text-zinc-500 hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}

                {editorTab === 'subtitles' && (
                  <>
                    {/* Paste Bangla Script -> Auto Generate Timed Cues */}
                    <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-2.5">
                      <label className="text-xs font-semibold text-zinc-200 block">
                        Paste Bangla Script (Auto-Sync Subtitles)
                      </label>
                      <textarea
                        rows={3}
                        placeholder="এখানে আপনার বাংলা স্ক্রিপ্ট পেস্ট করুন..."
                        value={scriptDraft}
                        onChange={(e) => setScriptDraft(e.target.value)}
                        className="w-full rounded-lg bg-black/50 border border-white/10 p-2.5 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-400"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                          <span>Words/cue:</span>
                          {[2, 3, 4].map((w) => (
                            <button
                              key={w}
                              onClick={() => setWordsPerCue(w)}
                              className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                                wordsPerCue === w ? 'bg-amber-400 text-zinc-950 font-bold' : 'bg-white/5 text-zinc-300'
                              }`}
                            >
                              {w}
                            </button>
                          ))}
                        </div>
                        <button
                          onClick={handleAutoGenerateCues}
                          disabled={!scriptDraft.trim()}
                          className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-35"
                        >
                          <Wand2 className="w-3.5 h-3.5" />
                          <span>Auto-Sync</span>
                        </button>
                      </div>
                    </div>

                    {/* Cue List Header */}
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-zinc-300">
                        Timed Bangla Cues ({cues.length})
                      </span>
                      <button
                        onClick={addCueAtPlayhead}
                        className="px-2 py-1 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-[11px] text-amber-300 flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Add at Playhead
                      </button>
                    </div>

                    {/* Editable Cue List */}
                    <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                      {cues.map((c, idx) => (
                        <div
                          key={c.id}
                          onClick={() => setSelectedCueId(c.id)}
                          className={`rounded-lg p-2.5 border space-y-1.5 transition ${
                            c.id === selectedCueId
                              ? 'bg-amber-500/10 border-amber-400/45'
                              : 'bg-white/[0.02] border-white/[0.08] hover:border-white/15'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
                            <span className="text-zinc-500">#{idx + 1}</span>
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step={0.1}
                                value={c.start}
                                onChange={(e) => updateCue(c.id, { start: Math.max(0, Number(e.target.value)) })}
                                className="w-14 px-1.5 py-0.5 rounded bg-black/50 border border-white/10 text-amber-300"
                              />
                              <button
                                title="Set Start to Playhead"
                                onClick={() => updateCue(c.id, { start: Math.round(currentTime * 100) / 100 })}
                                className="px-1 py-0.5 rounded bg-white/10 text-[9px] text-zinc-200 cursor-pointer"
                              >
                                IN
                              </button>
                              <span className="text-zinc-500">→</span>
                              <input
                                type="number"
                                step={0.1}
                                value={c.end}
                                onChange={(e) => updateCue(c.id, { end: Math.max(c.start + 0.1, Number(e.target.value)) })}
                                className="w-14 px-1.5 py-0.5 rounded bg-black/50 border border-white/10 text-cyan-300"
                              />
                              <button
                                title="Set End to Playhead"
                                onClick={() => updateCue(c.id, { end: Math.max(c.start + 0.1, Math.round(currentTime * 100) / 100) })}
                                className="px-1 py-0.5 rounded bg-white/10 text-[9px] text-zinc-200 cursor-pointer"
                              >
                                OUT
                              </button>
                            </div>
                            <button onClick={() => deleteCue(c.id)} className="text-zinc-500 hover:text-rose-400 cursor-pointer">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <input
                            type="text"
                            value={c.text}
                            onChange={(e) => updateCue(c.id, { text: e.target.value })}
                            className="w-full px-2 py-1 rounded bg-black/40 border border-white/10 text-xs text-white focus:outline-none focus:border-amber-400"
                          />
                        </div>
                      ))}
                    </div>
                  </>
                )}

                {editorTab === 'style' && (
                  <>
                    {/* 6 Premium Bangla Fonts */}
                    <div className="space-y-2">
                      <label className="text-xs font-semibold text-zinc-200">Bangla Font Family</label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {BANGLA_FONTS.map((f) => (
                          <button
                            key={f.id}
                            onClick={() => setSubStyle((s) => ({ ...s, fontId: f.id }))}
                            className={`p-2 rounded-lg border text-left transition cursor-pointer ${
                              subStyle.fontId === f.id
                                ? 'bg-amber-500/20 border-amber-400 text-white'
                                : 'bg-white/[0.03] border-white/10 text-zinc-300 hover:bg-white/[0.07]'
                            }`}
                          >
                            <div className="text-[10px] font-mono text-zinc-400 truncate">{f.label}</div>
                            <div style={{ fontFamily: f.family, fontWeight: f.weight }} className="text-sm text-amber-200 mt-0.5 truncate">
                              {f.preview}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* 5 Viral Subtitle Animation Presets */}
                    <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                      <label className="text-xs font-semibold text-zinc-200">Subtitle Entrance Animation</label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {SUBTITLE_ANIMATIONS.map((a) => (
                          <button
                            key={a.id}
                            onClick={() => setSubStyle((s) => ({ ...s, animation: a.id }))}
                            className={`p-2 rounded-lg border text-left transition cursor-pointer ${
                              subStyle.animation === a.id
                                ? 'bg-amber-500/20 border-amber-400 text-white'
                                : 'bg-white/[0.03] border-white/10 text-zinc-300 hover:bg-white/[0.07]'
                            }`}
                          >
                            <div className="text-[11px] font-semibold text-amber-200 truncate">{a.label}</div>
                            <div className="text-[10px] text-zinc-400 truncate">{a.desc}</div>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Position Y + Size + Outline */}
                    <div className="space-y-3 pt-1">
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-zinc-300">Subtitle Position (Vertical Y)</span>
                          <span className="font-mono text-amber-300">{subStyle.yPercent}%</span>
                        </div>
                        <input
                          type="range"
                          min={12}
                          max={92}
                          value={subStyle.yPercent}
                          onChange={(e) => setSubStyle((s) => ({ ...s, yPercent: Number(e.target.value) }))}
                          className="w-full accent-amber-400 cursor-pointer"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-zinc-300">Font Size</span>
                          <span className="font-mono text-amber-300">{subStyle.fontSize}px</span>
                        </div>
                        <input
                          type="range"
                          min={34}
                          max={104}
                          value={subStyle.fontSize}
                          onChange={(e) => setSubStyle((s) => ({ ...s, fontSize: Number(e.target.value) }))}
                          className="w-full accent-amber-400 cursor-pointer"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-zinc-300">Outline Thickness</span>
                          <span className="font-mono text-amber-300">{subStyle.strokeWidth}px</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={18}
                          value={subStyle.strokeWidth}
                          onChange={(e) => setSubStyle((s) => ({ ...s, strokeWidth: Number(e.target.value) }))}
                          className="w-full accent-amber-400 cursor-pointer"
                        />
                      </div>
                    </div>

                    {/* Colors & Toggles */}
                    <div className="grid grid-cols-3 gap-2 pt-1">
                      <label className="text-[10px] text-zinc-400 flex flex-col gap-1">
                        <span>Base Color</span>
                        <input
                          type="color"
                          value={subStyle.fillColor}
                          onChange={(e) => setSubStyle((s) => ({ ...s, fillColor: e.target.value }))}
                          className="w-full h-7 rounded bg-transparent cursor-pointer"
                        />
                      </label>
                      <label className="text-[10px] text-zinc-400 flex flex-col gap-1">
                        <span>Active Pop</span>
                        <input
                          type="color"
                          value={subStyle.activeColor}
                          onChange={(e) => setSubStyle((s) => ({ ...s, activeColor: e.target.value }))}
                          className="w-full h-7 rounded bg-transparent cursor-pointer"
                        />
                      </label>
                      <label className="text-[10px] text-zinc-400 flex flex-col gap-1">
                        <span>Outline</span>
                        <input
                          type="color"
                          value={subStyle.strokeColor}
                          onChange={(e) => setSubStyle((s) => ({ ...s, strokeColor: e.target.value }))}
                          className="w-full h-7 rounded bg-transparent cursor-pointer"
                        />
                      </label>
                    </div>

                    <div className="flex items-center gap-3 text-xs pt-1">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={subStyle.wordPop}
                          onChange={(e) => setSubStyle((s) => ({ ...s, wordPop: e.target.checked }))}
                          className="accent-amber-400"
                        />
                        <span>Active Word Pop</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={subStyle.bgBox}
                          onChange={(e) => setSubStyle((s) => ({ ...s, bgBox: e.target.checked }))}
                          className="accent-amber-400"
                        />
                        <span>Dark Pill Box</span>
                      </label>
                    </div>

                    {/* Keyword Color Highlighters */}
                    <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                      <div className="text-xs font-semibold text-zinc-200">Colored Keyword Highlights</div>
                      <div className="space-y-1.5">
                        <input
                          type="text"
                          value={subStyle.goldWords}
                          onChange={(e) => setSubStyle((s) => ({ ...s, goldWords: e.target.value }))}
                          placeholder="Gold words (comma separated)"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-black/50 border border-amber-400/35 text-xs text-amber-300"
                        />
                        <input
                          type="text"
                          value={subStyle.cyanWords}
                          onChange={(e) => setSubStyle((s) => ({ ...s, cyanWords: e.target.value }))}
                          placeholder="Cyan words (comma separated)"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-black/50 border border-cyan-400/35 text-xs text-cyan-300"
                        />
                        <input
                          type="text"
                          value={subStyle.redWords}
                          onChange={(e) => setSubStyle((s) => ({ ...s, redWords: e.target.value }))}
                          placeholder="Red words (comma separated)"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-black/50 border border-rose-400/35 text-xs text-rose-300"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Sticky Final Video Export Footer */}
              <div className="p-4 border-t border-white/[0.08] bg-[#090b10] space-y-2">
                <button
                  disabled={!meta || isBusy}
                  onClick={handleExportFinalVideo}
                  className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500 hover:from-amber-300 hover:to-rose-400 text-zinc-950 font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 transition cursor-pointer disabled:opacity-35"
                >
                  <Download className="w-4 h-4 stroke-[2.5]" />
                  <span>Export & Save Final Video</span>
                </button>
                <div className="flex gap-2">
                  <button
                    disabled={cues.length === 0}
                    onClick={() => exportCuesToSrt(cues, `${meta?.baseName || 'subtitles'}_bn.srt`)}
                    className="flex-1 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] font-medium text-zinc-300 cursor-pointer disabled:opacity-35"
                  >
                    Download .SRT
                  </button>
                  <button
                    onClick={() => setMode('frames')}
                    className="flex-1 py-2 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-400/25 text-[11px] font-medium text-cyan-200 cursor-pointer"
                  >
                    Switch to Frame Extractor
                  </button>
                </div>
              </div>
            </>
          ) : (
            /* FRAME EXTRACTOR INSPECTOR (100% PRESERVED!) */
            <>
              <div className="p-4 border-b border-white/[0.07] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-cyan-400" />
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                    Frame Extractor Engine
                  </h2>
                </div>
                <span className="text-[10px] font-mono text-zinc-400">JPG / FULL-RES</span>
              </div>

              <div className="p-4 space-y-5 flex-1 overflow-y-auto">
                <div className="rounded-xl bg-gradient-to-br from-[#131725] to-[#0f121c] border border-white/10 p-4">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400 mb-1">
                    <span>TOTAL FRAMES TO EXTRACT</span>
                    <span className="font-mono text-cyan-300">{meta ? `${meta.width}×${meta.height}` : '—'}</span>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <div className="text-3xl font-bold font-mono text-white">
                      {meta ? totalFramesToExtract.toLocaleString() : '0'}
                    </div>
                    <div className="text-xs font-mono text-zinc-400">Est. {estSizeLabel}</div>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-zinc-300">Frame Rate (FPS)</label>
                    {meta && (
                      <button onClick={() => setFps(meta.detectedFps)} className="text-[11px] font-mono text-cyan-400 cursor-pointer">
                        Native: {meta.detectedFps} fps
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {FPS_PRESETS.map((p) => (
                      <button
                        key={p}
                        disabled={isBusy}
                        onClick={() => setFps(p)}
                        className={`py-1.5 rounded-lg text-xs font-mono border cursor-pointer ${
                          Math.abs(fps - p) < 0.05
                            ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200 font-semibold'
                            : 'bg-white/[0.03] border-white/10 text-zinc-400'
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-zinc-300">JPG Quality</span>
                    <span className="font-mono text-cyan-300">{Math.round(quality * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.7}
                    max={1}
                    step={0.01}
                    disabled={isBusy}
                    value={quality}
                    onChange={(e) => setQuality(Number(e.target.value))}
                    className="w-full accent-cyan-400 cursor-pointer"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Filename Prefix</label>
                  <input
                    type="text"
                    disabled={isBusy}
                    value={prefix}
                    onChange={(e) => setPrefix(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''))}
                    className="w-full px-3 py-1.5 rounded-lg bg-black/40 border border-white/10 font-mono text-xs text-white"
                  />
                </div>

                {progress && (
                  <div className="rounded-xl bg-black/40 border border-cyan-500/25 p-3 space-y-1.5">
                    <div className="flex justify-between text-xs font-mono">
                      <span className="text-cyan-300">{progress.percent.toFixed(1)}%</span>
                      <span>
                        {progress.current.toLocaleString()} / {progress.total.toLocaleString()}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400"
                        style={{ width: `${Math.min(100, progress.percent)}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  {!isExtracting ? (
                    <>
                      <button
                        disabled={!meta || !canDirectSave || isBusy}
                        onClick={() => startExtraction('folder')}
                        className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 text-zinc-950 font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-35"
                      >
                        <FolderOutput className="w-4 h-4 stroke-[2.5]" />
                        <span>Save All Frames to Local Folder</span>
                      </button>
                      <p className="text-[11px] text-zinc-400 text-center flex items-center justify-center gap-1">
                        <Zap className="w-3 h-3 text-amber-400" />
                        <span>Direct disk streaming (0 RAM limit)</span>
                      </p>
                      <button
                        disabled={!meta || isBusy}
                        onClick={() => startExtraction('zip')}
                        className="w-full py-2.5 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/12 text-white font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-35"
                      >
                        <Download className="w-4 h-4 text-cyan-400" />
                        <span>Download All Frames as .ZIP</span>
                      </button>
                    </>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => {
                          pausedRef.current = !pausedRef.current;
                          setIsPaused(pausedRef.current);
                        }}
                        className="py-2.5 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-200 font-semibold text-xs cursor-pointer"
                      >
                        {isPaused ? 'Resume' : 'Pause'}
                      </button>
                      <button
                        onClick={() => abortRef.current?.abort()}
                        className="py-2.5 rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-200 font-semibold text-xs flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Square className="w-3.5 h-3.5" /> Cancel
                      </button>
                    </div>
                  )}
                </div>

                <div className="rounded-lg bg-white/[0.02] border border-white/[0.05] p-3 text-[11px] text-zinc-500 space-y-1">
                  <div className="font-medium text-zinc-400 flex items-center gap-1.5">
                    <Sparkles className="w-3 h-3 text-amber-400" />
                    <span>Studio Shortcuts</span>
                  </div>
                  <div className="flex justify-between"><span>Play / Pause</span><kbd className="font-mono text-zinc-300">Space</kbd></div>
                  <div className="flex justify-between"><span>Step ±1 Frame</span><kbd className="font-mono text-zinc-300">← / →</kbd></div>
                  <div className="flex justify-between"><span>Snap Frame JPG</span><kbd className="font-mono text-zinc-300">S</kbd></div>
                </div>
              </div>
            </>
          )}
        </aside>
      </div>

      {/* EXTRACTED FRAMES FILMSTRIP DRAWER */}
      {previews.length > 0 && mode === 'frames' && (
        <section className="shrink-0 border-t border-white/[0.07] bg-[#0a0c12] px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-300 mb-2">
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            <span>Extracted Frames Preview ({previews.length} sampled)</span>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {previews.map((p) => (
              <button
                key={p.index}
                onClick={() => setLightbox(p)}
                className="shrink-0 relative rounded-lg overflow-hidden border border-white/10 hover:border-cyan-400 cursor-pointer bg-black"
              >
                <img src={p.thumbUrl} alt={p.fileName} className="h-20 w-auto object-cover" />
                <div className="absolute bottom-0 inset-x-0 bg-black/80 px-1.5 py-0.5 text-[10px] font-mono text-zinc-200 text-left">
                  #{p.index}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* LIGHTBOX */}
      {lightbox && (
        <div onClick={() => setLightbox(null)} className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-6">
          <div onClick={(e) => e.stopPropagation()} className="max-w-2xl w-full rounded-2xl bg-[#10131d] border border-white/15 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="font-mono text-xs text-cyan-300">{lightbox.fileName}</div>
              <button onClick={() => setLightbox(null)} className="p-1 hover:bg-white/10 rounded-lg cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <img src={lightbox.thumbUrl} alt={lightbox.fileName} className="max-h-[70vh] mx-auto rounded-lg" />
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
