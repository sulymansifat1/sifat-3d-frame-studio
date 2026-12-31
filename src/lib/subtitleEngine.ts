export interface BanglaFontOption {
  id: string;
  label: string;
  family: string;
  weight: number;
  preview: string;
}

export const BANGLA_FONTS: BanglaFontOption[] = [
  { id: 'hind', label: 'Hind Siliguri Bold', family: '"Hind Siliguri", sans-serif', weight: 700, preview: 'সেলাই যেভাবে কাজ করে' },
  { id: 'baloo', label: 'Baloo Da 2 ExtraBold', family: '"Baloo Da 2", sans-serif', weight: 800, preview: 'সেলাই যেভাবে কাজ করে' },
  { id: 'anek', label: 'Anek Bangla Bold', family: '"Anek Bangla", sans-serif', weight: 800, preview: 'সেলাই যেভাবে কাজ করে' },
  { id: 'noto', label: 'Noto Sans Bengali', family: '"Noto Sans Bengali", sans-serif', weight: 800, preview: 'সেলাই যেভাবে কাজ করে' },
  { id: 'tiro', label: 'Tiro Bangla Editorial', family: '"Tiro Bangla", serif', weight: 400, preview: 'সেলাই যেভাবে কাজ করে' },
  { id: 'galada', label: 'Galada Display', family: '"Galada", cursive', weight: 400, preview: 'সেলাই যেভাবে কাজ করে' },
];

export interface SubtitleCue {
  id: string;
  start: number; // seconds
  end: number;   // seconds
  text: string;
}

export type SubtitleAnimationId = 'pop-bounce' | 'word-reveal' | 'pill-box' | 'slide-snap' | 'zoom-slam';

export interface SubtitleAnimationOption {
  id: SubtitleAnimationId;
  label: string;
  desc: string;
}

export const SUBTITLE_ANIMATIONS: SubtitleAnimationOption[] = [
  { id: 'pop-bounce', label: 'Spring Pop', desc: 'Fast viral bounce-in' },
  { id: 'word-reveal', label: 'Word Pop-In', desc: 'Words pop one-by-one' },
  { id: 'pill-box', label: 'Highlight Pill', desc: 'CapCut active pill box' },
  { id: 'slide-snap', label: 'Snappy Slide', desc: 'Crisp slide-up reveal' },
  { id: 'zoom-slam', label: 'Impact Slam', desc: 'Punchy zoom-in hook' },
];

export interface SubtitleStyle {
  fontId: string;
  animation: SubtitleAnimationId;
  fontSize: number;      // px at 1080 width
  yPercent: number;      // 10..92 (% from top)
  fillColor: string;
  activeColor: string;
  strokeColor: string;
  strokeWidth: number;
  bgBox: boolean;
  bgColor: string;
  wordPop: boolean;
  goldWords: string;     // comma-separated Bangla/English words
  cyanWords: string;
  redWords: string;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  fontId: 'baloo',
  animation: 'word-reveal',
  fontSize: 66,
  yPercent: 78,
  fillColor: '#FFFFFF',
  activeColor: '#FFE033',
  strokeColor: '#0E1015',
  strokeWidth: 10,
  bgBox: false,
  bgColor: 'rgba(8, 10, 16, 0.72)',
  wordPop: true,
  goldWords: 'সেলাই, কোলাজেন, রক্তনালী, ওয়ার্ল্ড রেকর্ড',
  cyanWords: 'নতুন কোষগুলো, কানেক্টিভ টিস্যু, চামড়া',
  redWords: 'ক্ষতের, ফুলে লাল, কেটে খুলে',
};

/**
 * Decodes an uploaded voiceover audio file into normalized amplitude peaks (for visual NLE waveform).
 */
export async function decodeAudioWaveform(file: File, buckets = 240): Promise<{
  duration: number;
  peaks: number[];
}> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const arr = await file.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arr);
    const ch = audioBuf.getChannelData(0);
    const step = Math.max(1, Math.floor(ch.length / buckets));
    const peaks: number[] = [];
    let maxPeak = 0.001;
    for (let i = 0; i < buckets; i++) {
      let peak = 0;
      const start = i * step;
      const end = Math.min(ch.length, start + step);
      for (let j = start; j < end; j++) {
        const v = Math.abs(ch[j]);
        if (v > peak) peak = v;
      }
      peaks.push(peak);
      if (peak > maxPeak) maxPeak = peak;
    }
    return {
      duration: audioBuf.duration,
      peaks: peaks.map((p) => p / maxPeak),
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

/**
 * Splits a Bangla/English script into crisp 3-4 word viral Shorts subtitle cues
 * weighted by character length across the target audio/video duration.
 */
export function autoGenerateCues(
  script: string,
  totalDuration: number,
  wordsPerCue = 3,
  startOffset = 0.1
): SubtitleCue[] {
  const clean = script
    .replace(/\r?\n+/g, ' ')
    .replace(/\.\.\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];

  // Split into natural clauses first, then chunk each clause into 2-4 word viral pieces
  const rawWords = clean.split(' ').filter(Boolean);
  const chunks: string[] = [];
  let buf: string[] = [];

  for (const w of rawWords) {
    buf.push(w);
    const endsClause = /[।,?!;—–-]$/.test(w);
    if (buf.length >= wordsPerCue || (endsClause && buf.length >= 2)) {
      chunks.push(buf.join(' '));
      buf = [];
    }
  }
  if (buf.length) chunks.push(buf.join(' '));

  const usable = Math.max(1, totalDuration - startOffset - 0.15);
  const weights = chunks.map((c) => Math.max(4, c.replace(/\s+/g, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  let cursor = startOffset;
  return chunks.map((text, idx) => {
    const dur = (weights[idx] / totalWeight) * usable;
    const start = Math.round(cursor * 100) / 100;
    cursor += dur;
    const end = Math.round(Math.min(totalDuration, cursor) * 100) / 100;
    return {
      id: `cue_${idx + 1}_${Date.now()}`,
      start,
      end: Math.max(start + 0.15, end),
      text,
    };
  });
}

function parseKeywordList(csv: string): string[] {
  return csv
    .split(/[,।\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function pickWordColor(word: string, style: SubtitleStyle, isActive: boolean): string {
  const clean = word.replace(/[।,.!?;:"'()—–-]+/g, '').toLowerCase();
  const reds = parseKeywordList(style.redWords);
  const golds = parseKeywordList(style.goldWords);
  const cyans = parseKeywordList(style.cyanWords);

  if (reds.some((k) => clean.includes(k) || k.includes(clean) && clean.length >= 3)) return '#FF5449';
  if (golds.some((k) => clean.includes(k) || k.includes(clean) && clean.length >= 3)) return '#FFE033';
  if (cyans.some((k) => clean.includes(k) || k.includes(clean) && clean.length >= 3)) return '#5CF2FF';
  return isActive && style.wordPop ? style.activeColor : style.fillColor;
}

function easeOutBack(x: number): number {
  const c1 = 2.1;
  const c3 = c1 + 1;
  const t = Math.max(0, Math.min(1, x));
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function easeOutCubic(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Draws the active Bangla subtitle cue onto any 2D canvas (live preview OR full-res export)
 * with snappy, modern viral Shorts kinetic animations.
 */
export function renderSubtitleOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  cues: SubtitleCue[],
  style: SubtitleStyle
) {
  const cue = cues.find((c) => time >= c.start && time <= c.end);
  if (!cue || !cue.text.trim()) return;

  const font = BANGLA_FONTS.find((f) => f.id === style.fontId) ?? BANGLA_FONTS[0];
  const anim: SubtitleAnimationId = style.animation || 'word-reveal';
  const scale = width / 1080;
  let fs = Math.round(style.fontSize * scale);
  ctx.save();
  ctx.font = `${font.weight} ${fs}px ${font.family}`;

  const words = cue.text.trim().split(/\s+/);
  const maxLineW = width * 0.88;
  const fullW = ctx.measureText(cue.text.trim()).width;
  if (fullW > maxLineW) {
    fs = Math.max(18, Math.floor((fs * maxLineW) / fullW));
    ctx.font = `${font.weight} ${fs}px ${font.family}`;
  }

  const spW = ctx.measureText(' ').width;
  const widths = words.map((w) => ctx.measureText(w).width);
  const totalW = widths.reduce((a, b) => a + b, 0) + spW * Math.max(0, words.length - 1);

  const centerY = (height * style.yPercent) / 100;
  const elapsed = Math.max(0, time - cue.start);
  const cueDur = Math.max(0.08, cue.end - cue.start);
  const cueProgress = Math.max(0, Math.min(0.999, elapsed / cueDur));
  const activeIdx = Math.floor(cueProgress * words.length);
  const wordDur = cueDur / Math.max(1, words.length);
  const wordElapsed = Math.max(0, elapsed - activeIdx * wordDur);

  // Fast, punchy cue-level entrance transforms (90ms - 115ms)
  let groupScale = 1;
  let groupOffsetY = 0;
  let groupAlpha = 1;

  if (anim === 'pop-bounce') {
    const p = Math.min(1, elapsed / 0.105);
    groupScale = 0.62 + 0.38 * easeOutBack(p);
    groupOffsetY = (1 - easeOutCubic(p)) * 18 * scale;
    groupAlpha = Math.min(1, elapsed / 0.045);
  } else if (anim === 'slide-snap') {
    const p = Math.min(1, elapsed / 0.11);
    const e = easeOutCubic(p);
    groupOffsetY = (1 - e) * 30 * scale;
    groupAlpha = e;
  } else if (anim === 'zoom-slam') {
    const p = Math.min(1, elapsed / 0.09);
    const e = easeOutCubic(p);
    groupScale = 1.28 - 0.28 * e;
    groupAlpha = Math.min(1, elapsed / 0.04);
  } else if (anim === 'pill-box') {
    const p = Math.min(1, elapsed / 0.085);
    groupScale = 0.88 + 0.12 * easeOutBack(p);
    groupAlpha = Math.min(1, elapsed / 0.04);
  }

  ctx.globalAlpha = groupAlpha;
  ctx.translate(width / 2, centerY + groupOffsetY);
  ctx.scale(groupScale, groupScale);
  ctx.translate(-width / 2, -centerY);

  if (style.bgBox) {
    const padX = 26 * scale;
    const padY = 14 * scale;
    const boxW = totalW + padX * 2;
    const boxH = fs * 1.4 + padY;
    const bx = (width - boxW) / 2;
    const by = centerY - boxH / 2;
    ctx.fillStyle = style.bgColor;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 18 * scale);
    ctx.fill();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  let curX = (width - totalW) / 2;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const cx = curX + widths[i] / 2;
    const isAct = i === activeIdx;

    // Word-by-word dynamic pop-in: hide unspoken words, pop spoken words crisply in 85ms!
    let wordScale = 1;
    let wordAlpha = 1;
    let wordOffY = 0;
    if (anim === 'word-reveal') {
      const wStart = i * wordDur;
      if (elapsed < wStart - 0.01) {
        curX += widths[i] + spW;
        continue;
      }
      const wp = Math.min(1, Math.max(0, elapsed - wStart) / 0.085);
      wordScale = 0.58 + 0.42 * easeOutBack(wp);
      wordOffY = (1 - easeOutCubic(wp)) * 12 * scale;
      wordAlpha = Math.min(1, Math.max(0, elapsed - wStart) / 0.04);
    }

    if (isAct && style.wordPop) {
      const actP = Math.min(1, wordElapsed / 0.08);
      wordScale *= 1 + 0.09 * easeOutBack(actP);
    }

    const fill = pickWordColor(w, style, isAct);

    ctx.save();
    ctx.globalAlpha = groupAlpha * wordAlpha;
    ctx.translate(cx, centerY + wordOffY);
    ctx.scale(wordScale, wordScale);

    // CapCut-style vibrant rounded highlight pill behind the active spoken word
    if (anim === 'pill-box' && isAct) {
      const pPadX = 16 * scale;
      const pPadY = 8 * scale;
      const pw = widths[i] + pPadX * 2;
      const ph = fs * 1.24 + pPadY;
      ctx.fillStyle = style.activeColor;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 12 * scale;
      ctx.shadowOffsetY = 4 * scale;
      ctx.beginPath();
      ctx.roundRect(-pw / 2, -ph / 2, pw, ph, 14 * scale);
      ctx.fill();
      ctx.shadowColor = 'transparent';
    }

    ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
    ctx.shadowBlur = 14 * scale;
    ctx.shadowOffsetY = 4 * scale;

    if (style.strokeWidth > 0) {
      ctx.strokeStyle = style.strokeColor;
      ctx.lineWidth = style.strokeWidth * scale;
      ctx.strokeText(w, 0, 0);
    }
    ctx.shadowColor = 'transparent';
    // Inside bright pill-box, draw dark crisp text for contrast
    ctx.fillStyle = anim === 'pill-box' && isAct ? '#0B0D12' : fill;
    ctx.fillText(w, 0, 0);
    ctx.restore();

    curX += widths[i] + spW;
  }

  ctx.restore();
}

function fmtSrtTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sc = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  const p = (n: number, d = 2) => String(n).padStart(d, '0');
  return `${p(h)}:${p(m)}:${p(sc)},${p(ms, 3)}`;
}

export function exportCuesToSrt(cues: SubtitleCue[], fileName: string) {
  const lines = cues.map(
    (c, i) => `${i + 1}\n${fmtSrtTime(c.start)} --> ${fmtSrtTime(c.end)}\n${c.text}\n`
  );
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export interface SfxPreset {
  id: string;
  label: string;
  category: 'medical' | 'cinematic';
  url: string;
}

export const STUDIO_SFX_LIBRARY: SfxPreset[] = [
  { id: 'needle_stitch', label: 'Needle Stitch', category: 'medical', url: '/sfx/needle_stitch.wav' },
  { id: 'thread_pull', label: 'Thread Pull', category: 'medical', url: '/sfx/thread_pull.wav' },
  { id: 'scissors_snip', label: 'Scissors Snip', category: 'medical', url: '/sfx/scissors_snip.wav' },
  { id: 'thread_tighten', label: 'Thread Tighten', category: 'medical', url: '/sfx/thread_tighten.wav' },
  { id: 'flesh_swell', label: 'Flesh Swell', category: 'medical', url: '/sfx/flesh_swell.wav' },
  { id: 'wet_squish', label: 'Wet Squish', category: 'medical', url: '/sfx/wet_squish.wav' },
  { id: 'collagen_grow', label: 'Collagen Grow', category: 'medical', url: '/sfx/collagen_grow.wav' },
  { id: 'vessel_pulse', label: 'Vessel Pulse', category: 'medical', url: '/sfx/vessel_pulse.wav' },
  { id: 'heal_shimmer', label: 'Heal Shimmer', category: 'medical', url: '/sfx/heal_shimmer.wav' },
  { id: 'stitch_pop', label: 'Stitch Pop', category: 'medical', url: '/sfx/stitch_pop.wav' },
  { id: 'whoosh', label: 'Camera Whoosh', category: 'cinematic', url: '/sfx/whoosh.wav' },
  { id: 'thud', label: 'Impact Thud', category: 'cinematic', url: '/sfx/thud.wav' },
  { id: 'crack', label: 'Snap / Crack', category: 'cinematic', url: '/sfx/crack.wav' },
  { id: 'zap', label: 'Nerve Zap', category: 'cinematic', url: '/sfx/zap.wav' },
  { id: 'heartbeat', label: 'Heartbeat', category: 'cinematic', url: '/sfx/heartbeat.wav' },
];

export const STUDIO_BGM_PRESET = {
  name: 'Zack D. Curious Pluck (Loop)',
  url: '/sfx/zack_curious_bgm.wav',
};

export interface SfxCue {
  id: string;
  name: string;
  url: string;
  start: number;  // seconds on video timeline
  volume: number; // 0..1.5
}

export interface VideoExportOptions {
  videoUrl: string;
  voiceUrl: string | null;
  videoVolume: number;
  voiceVolume: number;
  voiceOffset: number;
  bgmUrl: string | null;
  bgmVolume: number;
  sfxCues: SfxCue[];
  duration: number;
  width: number;
  height: number;
  cues: SubtitleCue[];
  style: SubtitleStyle;
  baseName: string;
  signal: AbortSignal;
  onProgress: (percent: number, timeSec: number) => void;
}

/**
 * Renders the final composited video (Original Video + Burned-in Colored Bangla Subtitles + Synced Bangla Voiceover Audio)
 * entirely in the browser at full native resolution and downloads/saves locally.
 */
export async function exportEditedVideo(opts: VideoExportOptions): Promise<{ fileName: string; sizeBytes: number }> {
  const canvas = document.createElement('canvas');
  canvas.width = opts.width;
  canvas.height = opts.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const video = document.createElement('video');
  video.src = opts.videoUrl;
  video.crossOrigin = 'anonymous';
  video.playsInline = true;
  video.muted = false;
  video.volume = 1;

  await new Promise<void>((res, rej) => {
    video.onloadeddata = () => res();
    video.onerror = () => rej(new Error('Failed to load video for export'));
  });

  // Set up Web Audio graph to mix original video audio + synced Bangla voiceover
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  const dest = audioCtx.createMediaStreamDestination();

  const vidSrc = audioCtx.createMediaElementSource(video);
  const vidGain = audioCtx.createGain();
  vidGain.gain.value = opts.videoVolume;
  vidSrc.connect(vidGain).connect(dest);

  let voiceBufferSource: AudioBufferSourceNode | null = null;
  let voiceEndTime = 0;
  if (opts.voiceUrl) {
    const resp = await fetch(opts.voiceUrl);
    const arr = await resp.arrayBuffer();
    const decoded = await audioCtx.decodeAudioData(arr);
    voiceBufferSource = audioCtx.createBufferSource();
    voiceBufferSource.buffer = decoded;
    const vGain = audioCtx.createGain();
    vGain.gain.value = opts.voiceVolume;
    voiceBufferSource.connect(vGain).connect(dest);
    voiceEndTime = Math.max(0, decoded.duration + opts.voiceOffset);
  }

  // Optional looped Background Music (BGM)
  let bgmSource: AudioBufferSourceNode | null = null;
  if (opts.bgmUrl && opts.bgmVolume > 0.001) {
    try {
      const resp = await fetch(opts.bgmUrl);
      const arr = await resp.arrayBuffer();
      const decoded = await audioCtx.decodeAudioData(arr);
      bgmSource = audioCtx.createBufferSource();
      bgmSource.buffer = decoded;
      bgmSource.loop = true;
      const bGain = audioCtx.createGain();
      bGain.gain.value = opts.bgmVolume;
      bgmSource.connect(bGain).connect(dest);
    } catch {}
  }

  // Decode & prepare all placed SFX cues at their exact timestamps!
  const sfxNodes: { src: AudioBufferSourceNode; start: number }[] = [];
  const sfxBufCache = new Map<string, AudioBuffer>();
  for (const cue of opts.sfxCues || []) {
    try {
      let buf = sfxBufCache.get(cue.url);
      if (!buf) {
        const resp = await fetch(cue.url);
        const arr = await resp.arrayBuffer();
        buf = await audioCtx.decodeAudioData(arr);
        sfxBufCache.set(cue.url, buf);
      }
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      const g = audioCtx.createGain();
      g.gain.value = cue.volume;
      src.connect(g).connect(dest);
      sfxNodes.push({ src, start: Math.max(0, cue.start) });
    } catch {}
  }

  const canvasStream = canvas.captureStream(30);
  const combined = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  // Prefer MP4 H.264 if Chrome supports it, otherwise crisp high-bitrate VP9 WebM
  const mimeCandidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
  const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';

  const recorder = new MediaRecorder(combined, {
    mimeType,
    videoBitsPerSecond: 12_000_000,
    audioBitsPerSecond: 192_000,
  });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const recDone = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
    recorder.onerror = (ev) => reject(ev);
  });

  await audioCtx.resume();
  video.currentTime = 0;
  recorder.start(250);
  await video.play();

  // Start audio sources AFTER video.play() resolves so audio & video start dead-locked together!
  const baseNow = audioCtx.currentTime;
  if (voiceBufferSource) {
    if (opts.voiceOffset >= 0) {
      voiceBufferSource.start(baseNow + opts.voiceOffset);
    } else {
      voiceBufferSource.start(baseNow, Math.abs(opts.voiceOffset));
    }
  }
  if (bgmSource) {
    bgmSource.start(baseNow);
  }
  for (const item of sfxNodes) {
    item.src.start(baseNow + item.start);
  }

  // Wait for BOTH video AND full voiceover tail (+0.2s safety margin) so the last words NEVER cut off!
  const targetDur = Math.max(0.5, opts.duration, voiceEndTime + 0.22);
  let rafId = 0;

  await new Promise<void>((resolve, reject) => {
    const stopAll = () => {
      cancelAnimationFrame(rafId);
      video.pause();
      try { voiceBufferSource?.stop(); } catch {}
      try { bgmSource?.stop(); } catch {}
      for (const item of sfxNodes) { try { item.src.stop(); } catch {} }
      if (recorder.state !== 'inactive') recorder.stop();
    };

    const onAbort = () => {
      stopAll();
      reject(new DOMException('Export cancelled', 'AbortError'));
    };
    opts.signal.addEventListener('abort', onAbort, { once: true });

    const drawLoop = () => {
      if (opts.signal.aborted) return;
      const audioElapsed = Math.max(0, audioCtx.currentTime - baseNow);
      const t = video.ended ? audioElapsed : Math.max(video.currentTime, audioElapsed * 0.995);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      renderSubtitleOnCanvas(ctx, canvas.width, canvas.height, audioElapsed, opts.cues, opts.style);
      opts.onProgress(Math.min(99, (audioElapsed / targetDur) * 100), audioElapsed);

      if (audioElapsed >= targetDur && (video.ended || t >= opts.duration - 0.04)) {
        opts.signal.removeEventListener('abort', onAbort);
        stopAll();
        opts.onProgress(100, targetDur);
        resolve();
        return;
      }
      rafId = requestAnimationFrame(drawLoop);
    };
    rafId = requestAnimationFrame(drawLoop);
  });

  const finalBlob = await recDone;
  await audioCtx.close().catch(() => {});
  video.removeAttribute('src');
  video.load();

  const fileName = `${opts.baseName}_sifat3d_bangla.${ext}`;

  // Try native Save File Picker so user can save directly into their chosen folder, else auto-download
  const w = window as unknown as {
    showSaveFilePicker?: (o: unknown) => Promise<{
      createWritable: () => Promise<{ write: (b: Blob) => Promise<void>; close: () => Promise<void> }>;
    }>;
  };
  if (typeof w.showSaveFilePicker === 'function') {
    try {
      const handle = await w.showSaveFilePicker({
        suggestedName: fileName,
        types: [
          {
            description: ext === 'mp4' ? 'MP4 Video' : 'WebM Video',
            accept: { [ext === 'mp4' ? 'video/mp4' : 'video/webm']: [`.${ext}`] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(finalBlob);
      await writable.close();
      return { fileName, sizeBytes: finalBlob.size };
    } catch (e: unknown) {
      if ((e as { name?: string })?.name === 'AbortError') {
        // Fallback to normal browser download if user dismissed picker? No, let them save via download
      }
    }
  }

  const dlUrl = URL.createObjectURL(finalBlob);
  const a = document.createElement('a');
  a.href = dlUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(dlUrl), 6000);

  return { fileName, sizeBytes: finalBlob.size };
}
