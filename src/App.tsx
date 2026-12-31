import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  FolderOutput,
  HardDrive,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Square,
  Upload,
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

const FPS_PRESETS = [24, 29.97, 30, 60];

export function App() {
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [meta, setMeta] = useState<VideoMeta | null>(null);
  const [detectingFps, setDetectingFps] = useState(false);

  // Playback & timeline state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [startTime, setStartTime] = useState(0);
  const [endTime, setEndTime] = useState(0);
  const [timelineThumbs, setTimelineThumbs] = useState<string[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  // Export settings
  const [fps, setFps] = useState<number>(30);
  const [quality, setQuality] = useState<number>(0.95);
  const [prefix, setPrefix] = useState<string>('frame_');

  // Extraction state
  const [isExtracting, setIsExtracting] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const pausedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<ExtractionProgress | null>(null);
  const [previews, setPreviews] = useState<ExtractedPreview[]>([]);
  const [lightbox, setLightbox] = useState<ExtractedPreview | null>(null);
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

  const currentFrameNumber = useMemo(() => {
    return Math.floor(currentTime * fps) + 1;
  }, [currentTime, fps]);

  const estSizeLabel = useMemo(() => {
    if (!meta) return '—';
    // Typical full-HD JPG frame at 0.95 quality is ~220-380 KB depending on resolution
    const megapixels = (meta.width * meta.height) / 1_000_000;
    const bytesPerFrame = megapixels * (90_000 + quality * 130_000);
    return `~${formatBytes(bytesPerFrame * totalFramesToExtract)}`;
  }, [meta, quality, totalFramesToExtract]);

  // Clean up object URL on replace/unmount
  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  const handleLoadFile = useCallback(async (file: File) => {
    if (!file.type.startsWith('video/') && !/\.(mp4|mov|webm|mkv|m4v)$/i.test(file.name)) {
      setStatusBanner({
        type: 'error',
        text: 'Please upload a valid video file (MP4, MOV, WebM).',
      });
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

    // Probe metadata cleanly
    const probe = document.createElement('video');
    probe.src = url;
    probe.muted = true;
    probe.preload = 'metadata';

    await new Promise<void>((resolve, reject) => {
      probe.onloadedmetadata = () => resolve();
      probe.onerror = () => reject(new Error('Could not read video metadata'));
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

    // Detect real FPS + build timeline filmstrip in parallel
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

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      setIsPlaying(true);
    } else {
      v.pause();
      setIsPlaying(false);
    }
  }, []);

  const stepFrame = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v || !meta) return;
      v.pause();
      setIsPlaying(false);
      const next = Math.max(0, Math.min(meta.duration, v.currentTime + delta / fps));
      v.currentTime = next;
      setCurrentTime(next);
    },
    [fps, meta]
  );

  const seekTo = useCallback(
    (t: number) => {
      const v = videoRef.current;
      if (!v || !meta) return;
      const clamped = Math.max(0, Math.min(meta.duration, t));
      v.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [meta]
  );

  const handleSnapCurrent = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !meta) return;
    const fileName = `${meta.baseName}_${prefix}${String(currentFrameNumber).padStart(5, '0')}.jpg`;
    await captureSingleFrame(v, fileName, quality);
    setStatusBanner({
      type: 'info',
      text: `Saved current frame as ${fileName} (${meta.width}×${meta.height})`,
    });
  }, [meta, prefix, currentFrameNumber, quality]);

  // Keyboard shortcuts (Space, Left/Right, I/O, S)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!meta || isExtracting) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepFrame(e.shiftKey ? -10 : -1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepFrame(e.shiftKey ? 10 : 1);
      } else if (e.key.toLowerCase() === 'i') {
        setStartTime(Math.min(currentTime, Math.max(0, endTime - 0.1)));
      } else if (e.key.toLowerCase() === 'o') {
        setEndTime(Math.max(currentTime, Math.min(meta.duration, startTime + 0.1)));
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSnapCurrent();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [meta, isExtracting, togglePlay, stepFrame, currentTime, startTime, endTime, handleSnapCurrent]);

  const startExtraction = async (mode: 'folder' | 'zip') => {
    if (!videoUrl || !meta || isExtracting) return;

    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
      setIsPlaying(false);
    }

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
      onPreviewFrame: (frame: ExtractedPreview) =>
        setPreviews((prev) => [...prev.slice(-119), frame]),
    };

    try {
      if (mode === 'folder') {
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
        setStatusBanner({
          type: 'error',
          text: e?.message || 'Frame extraction failed.',
        });
      }
    } finally {
      setIsExtracting(false);
      setIsPaused(false);
      pausedRef.current = false;
      abortRef.current = null;
    }
  };

  const togglePauseExtraction = () => {
    pausedRef.current = !pausedRef.current;
    setIsPaused(pausedRef.current);
  };

  const cancelExtraction = () => {
    abortRef.current?.abort();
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
    if (file) handleLoadFile(file);
  };

  const isVertical = meta ? meta.height > meta.width : false;

  return (
    <div
      className="min-h-screen flex flex-col bg-[#08090d] text-zinc-100"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={() => setIsDraggingOver(false)}
      onDrop={onDrop}
    >
      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm,.mkv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleLoadFile(f);
          e.target.value = '';
        }}
      />

      {/* TOP STUDIO HEADER */}
      <header className="h-14 shrink-0 border-b border-white/[0.07] bg-[#0c0e14]/95 backdrop-blur px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-400 to-blue-600 flex items-center justify-center shadow-lg shadow-cyan-500/20">
            <Film className="w-4 h-4 text-zinc-950 stroke-[2.5]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold tracking-tight text-sm text-white">
                SIFAT 3D <span className="text-cyan-400">FRAME STUDIO</span>
              </span>
              <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/25">
                NLE v1.0
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 leading-none mt-0.5">
              Lossless Client-Side Frame-by-Frame JPG Extractor
            </p>
          </div>
        </div>

        {/* Active Video Metadata Pill */}
        {meta && (
          <div className="hidden md:flex items-center gap-3 px-3 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs font-mono">
            <span className="text-zinc-200 max-w-[200px] truncate">{meta.name}</span>
            <span className="text-zinc-600">|</span>
            <span className="text-cyan-300">
              {meta.width}×{meta.height}
            </span>
            <span className="text-zinc-600">|</span>
            <span className="text-amber-300">
              {detectingFps ? 'Detecting FPS...' : `${meta.detectedFps} fps`}
            </span>
            <span className="text-zinc-600">|</span>
            <span className="text-zinc-300">{meta.duration.toFixed(2)}s</span>
          </div>
        )}

        <div className="flex items-center gap-2">
          <div className="hidden lg:flex items-center gap-1.5 text-[11px] text-emerald-400/90 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-md">
            <HardDrive className="w-3.5 h-3.5" />
            <span>100% Local Processing</span>
          </div>
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isExtracting}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-white transition cursor-pointer disabled:opacity-40"
          >
            <Upload className="w-3.5 h-3.5 text-cyan-400" />
            <span>{meta ? 'Open Video' : 'Import Video'}</span>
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
              : 'bg-cyan-500/12 border-cyan-500/25 text-cyan-200'
          }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusBanner.text}</span>
          </div>
          <button
            onClick={() => setStatusBanner(null)}
            className="p-0.5 hover:bg-white/10 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* MAIN NLE WORKSPACE */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* LEFT + CENTER: MONITOR + TIMELINE */}
        <div className="flex-1 flex flex-col min-w-0 border-r border-white/[0.06]">
          {/* MONITOR STAGE */}
          <div className="flex-1 relative studio-grid flex items-center justify-center p-4 md:p-6 min-h-[380px] overflow-hidden">
            {!videoUrl ? (
              <div
                onClick={() => fileInputRef.current?.click()}
                className={`w-full max-w-xl rounded-2xl border-2 border-dashed p-10 text-center transition-all cursor-pointer ${
                  isDraggingOver
                    ? 'border-cyan-400 bg-cyan-500/10 scale-[1.01]'
                    : 'border-white/15 bg-[#0d1018]/90 hover:border-cyan-400/60 hover:bg-[#101420]'
                }`}
              >
                <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-cyan-500/20 to-blue-600/20 border border-cyan-400/30 flex items-center justify-center">
                  <Upload className="w-7 h-7 text-cyan-400" />
                </div>
                <h1 className="text-xl font-semibold text-white mb-2">
                  Drop your Video or YouTube Short here
                </h1>
                <p className="text-sm text-zinc-400 max-w-md mx-auto mb-6">
                  Extract <span className="text-cyan-300 font-medium">every single frame</span> as
                  full-resolution <span className="text-white font-mono">.JPG</span> directly to
                  your local folder—unlimited frames, zero upload wait, 100% private.
                </p>
                <div className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-semibold text-sm transition shadow-lg shadow-cyan-500/25">
                  <Film className="w-4 h-4" />
                  <span>Select Video File</span>
                </div>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-[11px] text-zinc-500 font-mono">
                  <span>MP4 / MOV / WEBM</span>
                  <span>•</span>
                  <span>9:16 SHORTS & 16:9 4K</span>
                  <span>•</span>
                  <span>DIRECT DISK STREAMING</span>
                </div>
              </div>
            ) : (
              <div className="relative flex flex-col items-center justify-center w-full h-full">
                {/* Video Frame Container */}
                <div
                  className={`relative rounded-xl overflow-hidden bg-black shadow-2xl shadow-black/80 border border-white/10 ${
                    isVertical ? 'h-[52vh] max-h-[540px] aspect-[9/16]' : 'w-full max-w-3xl aspect-video'
                  }`}
                >
                  <video
                    ref={videoRef}
                    src={videoUrl}
                    playsInline
                    onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                    onEnded={() => setIsPlaying(false)}
                    onClick={togglePlay}
                    className="w-full h-full object-contain cursor-pointer"
                  />

                  {/* Top-Left Timecode HUD */}
                  <div className="absolute top-3 left-3 flex items-center gap-2 pointer-events-none">
                    <div className="px-2.5 py-1 rounded-md bg-black/75 backdrop-blur border border-white/15 font-mono text-xs text-cyan-300 font-semibold">
                      {formatTimecode(currentTime, fps)}
                    </div>
                    <div className="px-2 py-1 rounded-md bg-black/75 backdrop-blur border border-white/15 font-mono text-[11px] text-zinc-200">
                      F {currentFrameNumber} / {Math.max(1, Math.floor((meta?.duration || 0) * fps) + 1)}
                    </div>
                  </div>

                  {/* Live Extraction Overlay */}
                  {isExtracting && progress && (
                    <div className="absolute inset-0 bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center p-5 text-center">
                      {progress.previewUrl && (
                        <img
                          src={progress.previewUrl}
                          alt="Current extracted frame"
                          className="h-36 rounded-lg border border-cyan-400/40 shadow-lg mb-3 object-contain"
                        />
                      )}
                      <div className="font-mono text-xs text-cyan-300 mb-1">
                        {isPaused ? 'PAUSED' : 'EXTRACTING FRAMES TO LOCAL DISK...'}
                      </div>
                      <div className="text-2xl font-bold font-mono text-white">
                        {progress.current.toLocaleString()} / {progress.total.toLocaleString()}
                      </div>
                      <div className="text-xs font-mono text-zinc-400 mt-1">
                        {progress.currentFileName} • {progress.fpsRate.toFixed(1)} f/s • ETA{' '}
                        {Math.ceil(progress.etaSeconds)}s
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* TRANSPORT BAR + VISUAL TIMELINE */}
          <div className="shrink-0 border-t border-white/[0.07] bg-[#0b0d13] p-3 md:p-4">
            {/* Transport Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-1">
                <button
                  onClick={() => seekTo(startTime)}
                  disabled={!meta || isExtracting}
                  title="Jump to In Point"
                  className="p-2 rounded-lg hover:bg-white/10 text-zinc-300 disabled:opacity-30 cursor-pointer"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                <button
                  onClick={() => stepFrame(-1)}
                  disabled={!meta || isExtracting}
                  title="Previous Frame (←)"
                  className="p-2 rounded-lg hover:bg-white/10 text-zinc-300 disabled:opacity-30 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  onClick={togglePlay}
                  disabled={!meta || isExtracting}
                  title="Play / Pause (Space)"
                  className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-semibold flex items-center gap-1.5 disabled:opacity-30 cursor-pointer transition"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>
                <button
                  onClick={() => stepFrame(1)}
                  disabled={!meta || isExtracting}
                  title="Next Frame (→)"
                  className="p-2 rounded-lg hover:bg-white/10 text-zinc-300 disabled:opacity-30 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  onClick={() => seekTo(endTime)}
                  disabled={!meta || isExtracting}
                  title="Jump to Out Point"
                  className="p-2 rounded-lg hover:bg-white/10 text-zinc-300 disabled:opacity-30 cursor-pointer"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              </div>

              {/* Trim In / Out + Snap Current Frame */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() =>
                    meta && setStartTime(Math.min(currentTime, Math.max(0, endTime - 0.1)))
                  }
                  disabled={!meta || isExtracting}
                  title="Set In Point (I)"
                  className="px-2.5 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] font-mono text-zinc-200 flex items-center gap-1 disabled:opacity-30 cursor-pointer"
                >
                  <Scissors className="w-3 h-3 text-amber-400" />
                  <span>IN {formatTimecode(startTime, fps)}</span>
                </button>
                <button
                  onClick={() =>
                    meta &&
                    setEndTime(Math.max(currentTime, Math.min(meta.duration, startTime + 0.1)))
                  }
                  disabled={!meta || isExtracting}
                  title="Set Out Point (O)"
                  className="px-2.5 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] font-mono text-zinc-200 flex items-center gap-1 disabled:opacity-30 cursor-pointer"
                >
                  <Scissors className="w-3 h-3 text-amber-400" />
                  <span>OUT {formatTimecode(endTime, fps)}</span>
                </button>
                <button
                  onClick={() => {
                    if (!meta) return;
                    setStartTime(0);
                    setEndTime(meta.duration);
                  }}
                  disabled={!meta || isExtracting}
                  title="Reset to Full Video"
                  className="p-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-zinc-300 disabled:opacity-30 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={handleSnapCurrent}
                  disabled={!meta || isExtracting}
                  title="Save Current Frame as JPG (S)"
                  className="px-2.5 py-1.5 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/30 text-[11px] font-medium text-cyan-200 flex items-center gap-1.5 disabled:opacity-30 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Snap Frame (.JPG)</span>
                </button>
              </div>
            </div>

            {/* Filmstrip Timeline Track */}
            <div
              ref={timelineRef}
              onClick={handleTimelineClick}
              className="relative h-14 rounded-lg bg-[#12151f] border border-white/10 overflow-hidden cursor-pointer select-none"
            >
              {/* Thumbnails Strip */}
              {timelineThumbs.length > 0 ? (
                <div className="absolute inset-0 flex">
                  {timelineThumbs.map((src, i) => (
                    <img
                      key={i}
                      src={src}
                      alt=""
                      className="h-full flex-1 object-cover opacity-65 pointer-events-none"
                    />
                  ))}
                </div>
              ) : (
                <div className="absolute inset-0 flex items-center justify-center text-[11px] font-mono text-zinc-600">
                  {meta ? 'Building filmstrip...' : 'TIMELINE — IMPORT A VIDEO TO SCRUB FRAMES'}
                </div>
              )}

              {/* Active Range Highlight */}
              {meta && meta.duration > 0 && (
                <>
                  {/* Left Dim */}
                  <div
                    className="absolute top-0 bottom-0 left-0 bg-black/70 pointer-events-none"
                    style={{ width: `${(startTime / meta.duration) * 100}%` }}
                  />
                  {/* Right Dim */}
                  <div
                    className="absolute top-0 bottom-0 right-0 bg-black/70 pointer-events-none"
                    style={{ width: `${((meta.duration - endTime) / meta.duration) * 100}%` }}
                  />
                  {/* Active Border */}
                  <div
                    className="absolute top-0 bottom-0 border-y-2 border-amber-400/80 pointer-events-none"
                    style={{
                      left: `${(startTime / meta.duration) * 100}%`,
                      width: `${((endTime - startTime) / meta.duration) * 100}%`,
                    }}
                  />
                  {/* Playhead */}
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-cyan-400 shadow-[0_0_10px_rgba(34,211,238,0.9)] pointer-events-none"
                    style={{ left: `${(currentTime / meta.duration) * 100}%` }}
                  >
                    <div className="w-2.5 h-2.5 -ml-[4px] -mt-0.5 rounded-full bg-cyan-400" />
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT INSPECTOR: FRAME EXTRACTION ENGINE */}
        <aside className="w-full lg:w-[360px] xl:w-[390px] shrink-0 bg-[#0c0e15] flex flex-col">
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
            {/* Summary Counter Card */}
            <div className="rounded-xl bg-gradient-to-br from-[#131725] to-[#0f121c] border border-white/10 p-4">
              <div className="flex items-center justify-between text-[11px] text-zinc-400 mb-1">
                <span>TOTAL FRAMES TO EXTRACT</span>
                <span className="font-mono text-cyan-300">
                  {meta ? `${meta.width}×${meta.height}` : '—'}
                </span>
              </div>
              <div className="flex items-baseline justify-between">
                <div className="text-3xl font-bold font-mono text-white tracking-tight">
                  {meta ? totalFramesToExtract.toLocaleString() : '0'}
                </div>
                <div className="text-xs font-mono text-zinc-400">Est. {estSizeLabel}</div>
              </div>
              <div className="mt-2 pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-zinc-400">
                <span>Range: {meta ? `${(endTime - startTime).toFixed(2)}s` : '0.00s'}</span>
                <span className="text-emerald-400 font-medium">Unlimited Frame Mode</span>
              </div>
            </div>

            {/* FPS Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-zinc-300">Extraction Frame Rate (FPS)</label>
                {meta && (
                  <button
                    onClick={() => setFps(meta.detectedFps)}
                    className="text-[11px] font-mono text-cyan-400 hover:text-cyan-300 cursor-pointer"
                  >
                    Native: {meta.detectedFps} fps
                  </button>
                )}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {FPS_PRESETS.map((p) => (
                  <button
                    key={p}
                    disabled={isExtracting}
                    onClick={() => setFps(p)}
                    className={`py-1.5 rounded-lg text-xs font-mono border transition cursor-pointer ${
                      Math.abs(fps - p) < 0.05
                        ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200 font-semibold'
                        : 'bg-white/[0.03] border-white/10 text-zinc-400 hover:text-white hover:bg-white/[0.07]'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-zinc-400">Custom FPS:</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  step={0.01}
                  disabled={isExtracting}
                  value={fps}
                  onChange={(e) => setFps(Math.max(1, Math.min(120, Number(e.target.value) || 30)))}
                  className="w-24 px-2.5 py-1 rounded-md bg-black/40 border border-white/10 font-mono text-xs text-white focus:outline-none focus:border-cyan-400"
                />
              </div>
            </div>

            {/* JPG Quality */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-zinc-300">JPG Quality</label>
                <span className="font-mono text-cyan-300">{Math.round(quality * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.7}
                max={1}
                step={0.01}
                disabled={isExtracting}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="w-full accent-cyan-400 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-zinc-500 font-mono">
                <span>70% Smaller</span>
                <span>95% Recommended</span>
                <span>100% Max</span>
              </div>
            </div>

            {/* Filename Prefix */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Filename Pattern</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  disabled={isExtracting}
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''))}
                  className="flex-1 px-3 py-1.5 rounded-lg bg-black/40 border border-white/10 font-mono text-xs text-white focus:outline-none focus:border-cyan-400"
                />
                <span className="text-[11px] font-mono text-zinc-400">
                  {prefix || 'frame_'}00001.jpg
                </span>
              </div>
            </div>

            {/* Live Progress Bar */}
            {progress && (
              <div className="rounded-xl bg-black/40 border border-cyan-500/25 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-cyan-300 font-semibold">
                    {progress.percent.toFixed(1)}%
                  </span>
                  <span className="text-zinc-300">
                    {progress.current.toLocaleString()} / {progress.total.toLocaleString()}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-150"
                    style={{ width: `${Math.min(100, progress.percent)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
                  <span className="truncate max-w-[160px]">{progress.currentFileName}</span>
                  <span>
                    {progress.fpsRate.toFixed(1)} f/s • {Math.ceil(progress.etaSeconds)}s left
                  </span>
                </div>
              </div>
            )}

            {/* PRIMARY EXPORT ACTIONS */}
            <div className="space-y-2.5 pt-1">
              {!isExtracting ? (
                <>
                  <button
                    disabled={!meta || !canDirectSave}
                    onClick={() => startExtraction('folder')}
                    className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 hover:from-cyan-300 hover:to-emerald-300 text-zinc-950 font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/20 transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <FolderOutput className="w-4 h-4 stroke-[2.5]" />
                    <span>Save All Frames to Local Folder</span>
                  </button>
                  {canDirectSave ? (
                    <p className="text-[11px] text-zinc-400 text-center flex items-center justify-center gap-1">
                      <Zap className="w-3 h-3 text-amber-400" />
                      <span>Streams every JPG straight to disk (0 RAM limit)</span>
                    </p>
                  ) : (
                    <p className="text-[11px] text-amber-400/90 text-center">
                      Direct folder save works in Chrome/Edge. Use ZIP below for this browser.
                    </p>
                  )}

                  <button
                    disabled={!meta}
                    onClick={() => startExtraction('zip')}
                    className="w-full py-2.5 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/12 text-white font-semibold text-xs flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-35"
                  >
                    <Download className="w-4 h-4 text-cyan-400" />
                    <span>Extract & Download All as .ZIP</span>
                  </button>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={togglePauseExtraction}
                    className="py-2.5 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    <span>{isPaused ? 'Resume' : 'Pause'}</span>
                  </button>
                  <button
                    onClick={cancelExtraction}
                    className="py-2.5 px-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                </div>
              )}
            </div>

            {/* Keyboard Shortcuts Hint */}
            <div className="rounded-lg bg-white/[0.02] border border-white/[0.05] p-3 text-[11px] text-zinc-500 space-y-1">
              <div className="font-medium text-zinc-400 flex items-center gap-1.5 mb-1">
                <Sparkles className="w-3 h-3 text-cyan-400" />
                <span>Studio Shortcuts</span>
              </div>
              <div className="flex justify-between">
                <span>Play / Pause</span>
                <kbd className="font-mono text-zinc-300">Space</kbd>
              </div>
              <div className="flex justify-between">
                <span>Step ±1 Frame (±10 w/ Shift)</span>
                <kbd className="font-mono text-zinc-300">← / →</kbd>
              </div>
              <div className="flex justify-between">
                <span>Set In / Out Trim</span>
                <kbd className="font-mono text-zinc-300">I / O</kbd>
              </div>
              <div className="flex justify-between">
                <span>Snap Current Frame (.JPG)</span>
                <kbd className="font-mono text-zinc-300">S</kbd>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* BOTTOM EXTRACTED FRAMES PREVIEW FILMSTRIP */}
      {previews.length > 0 && (
        <section className="shrink-0 border-t border-white/[0.07] bg-[#0a0c12] px-4 py-3">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
              <Layers className="w-3.5 h-3.5 text-cyan-400" />
              <span>Extracted Frames Preview ({previews.length} sampled)</span>
            </div>
            <span className="text-[11px] text-zinc-500">Click any frame to inspect</span>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {previews.map((p) => (
              <button
                key={p.index}
                onClick={() => setLightbox(p)}
                className="shrink-0 group relative rounded-lg overflow-hidden border border-white/10 hover:border-cyan-400 transition cursor-pointer bg-black"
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

      {/* LIGHTBOX MODAL */}
      {lightbox && (
        <div
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-2xl w-full rounded-2xl bg-[#10131d] border border-white/15 p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="font-mono text-xs text-cyan-300">
                {lightbox.fileName} • {formatTimecode(lightbox.time, fps)}
              </div>
              <button
                onClick={() => setLightbox(null)}
                className="p-1 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightbox.thumbUrl}
              alt={lightbox.fileName}
              className="max-h-[70vh] mx-auto rounded-lg border border-white/10"
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
