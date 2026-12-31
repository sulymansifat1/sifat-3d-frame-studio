import { Zip, ZipPassThrough } from 'fflate';

export interface VideoMeta {
  name: string;
  baseName: string;
  sizeBytes: number;
  duration: number;
  width: number;
  height: number;
  detectedFps: number;
}

export interface ExtractedPreview {
  index: number;
  time: number;
  fileName: string;
  thumbUrl: string;
}

export interface ExtractionProgress {
  current: number;
  total: number;
  percent: number;
  fpsRate: number;
  etaSeconds: number;
  currentFileName: string;
  previewUrl?: string;
}

export interface ExtractionOptions {
  videoUrl: string;
  baseName: string;
  fps: number;
  quality: number; // 0.5 - 1.0
  startTime: number;
  endTime: number;
  prefix: string;
  signal: AbortSignal;
  isPaused: () => boolean;
  onProgress: (p: ExtractionProgress) => void;
  onPreviewFrame?: (frame: ExtractedPreview) => void;
}

// Type augmentation for File System Access API (Chrome / Edge / Opera)
declare global {
  interface Window {
    showDirectoryPicker?: (options?: {
      id?: string;
      mode?: 'read' | 'readwrite';
      startIn?: string;
    }) => Promise<FileSystemDirectoryHandle>;
  }
}

export function supportsDirectFolderSave(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

export function sanitizeBaseName(fileName: string): string {
  return fileName
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'video';
}

export function formatTimecode(seconds: number, fps = 30): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const frames = Math.floor((safe - Math.floor(safe)) * fps);
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0
    ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`
    : `${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function snapStandardFps(rawFps: number): number {
  const standards = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
  let best = 30;
  let minDiff = Infinity;
  for (const s of standards) {
    const diff = Math.abs(rawFps - s);
    if (diff < minDiff) {
      minDiff = diff;
      best = s;
    }
  }
  return minDiff < 1.8 ? best : Math.round(rawFps * 100) / 100;
}

/**
 * Probes native FPS of a video file using requestVideoFrameCallback.
 */
export async function detectVideoFps(videoUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.src = videoUrl;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    let settled = false;
    const finish = (fps: number) => {
      if (settled) return;
      settled = true;
      video.pause();
      video.removeAttribute('src');
      video.load();
      resolve(fps);
    };

    const timeout = window.setTimeout(() => finish(30), 2500);

    const hasRvfc = typeof (video as HTMLVideoElement & { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback === 'function';
    if (!hasRvfc) {
      window.clearTimeout(timeout);
      finish(30);
      return;
    }

    const deltas: number[] = [];
    let lastMediaTime: number | null = null;

    const onFrame = (_now: number, meta: { mediaTime: number }) => {
      if (settled) return;
      if (lastMediaTime !== null) {
        const dt = meta.mediaTime - lastMediaTime;
        if (dt > 0.005 && dt < 0.2) {
          deltas.push(dt);
        }
      }
      lastMediaTime = meta.mediaTime;
      if (deltas.length >= 12) {
        deltas.sort((a, b) => a - b);
        const median = deltas[Math.floor(deltas.length / 2)];
        window.clearTimeout(timeout);
        finish(snapStandardFps(1 / median));
        return;
      }
      (video as HTMLVideoElement & { requestVideoFrameCallback: (cb: typeof onFrame) => void }).requestVideoFrameCallback(onFrame);
    };

    video.onloadeddata = () => {
      (video as HTMLVideoElement & { requestVideoFrameCallback: (cb: typeof onFrame) => void }).requestVideoFrameCallback(onFrame);
      video.play().catch(() => {
        window.clearTimeout(timeout);
        finish(30);
      });
    };

    video.onerror = () => {
      window.clearTimeout(timeout);
      finish(30);
    };
  });
}

function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const clamped = Math.max(0, Math.min(time, Math.max(0, video.duration - 0.001)));
    if (Math.abs(video.currentTime - clamped) < 0.0005 && video.readyState >= 2) {
      resolve();
      return;
    }

    let done = false;
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    const onSeeked = () => {
      if (done) return;
      done = true;
      cleanup();
      resolve();
    };
    const onError = () => {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error('Video seek failed'));
    };

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = clamped;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode JPG frame'));
      },
      'image/jpeg',
      quality
    );
  });
}

async function waitWhilePaused(isPaused: () => boolean, signal: AbortSignal) {
  while (isPaused()) {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    await new Promise((r) => setTimeout(r, 120));
  }
}

export async function generateTimelineThumbnails(
  videoUrl: string,
  duration: number,
  count = 18
): Promise<string[]> {
  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error('Could not load video for timeline'));
  });

  const aspect = video.videoWidth / Math.max(1, video.videoHeight);
  const thumbH = 56;
  const thumbW = Math.max(32, Math.round(thumbH * aspect));
  const canvas = document.createElement('canvas');
  canvas.width = thumbW;
  canvas.height = thumbH;
  const ctx = canvas.getContext('2d');
  const urls: string[] = [];

  if (ctx) {
    for (let i = 0; i < count; i++) {
      const t = (duration * (i + 0.5)) / count;
      await seekVideo(video, t);
      ctx.drawImage(video, 0, 0, thumbW, thumbH);
      urls.push(canvas.toDataURL('image/jpeg', 0.65));
    }
  }

  video.removeAttribute('src');
  video.load();
  return urls;
}

export async function captureSingleFrame(
  video: HTMLVideoElement,
  fileName: string,
  quality = 0.95
): Promise<void> {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const blob = await canvasToBlob(canvas, quality);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function runFrameLoop(
  opts: ExtractionOptions,
  onFrameBlob: (fileName: string, blob: Blob, frameIndex: number) => Promise<void>
): Promise<{ savedCount: number }> {
  const video = document.createElement('video');
  video.src = opts.videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error('Failed to load video for extraction'));
  });

  const width = video.videoWidth;
  const height = video.videoHeight;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('2D Canvas context unavailable');

  // Small thumbnail canvas for live filmstrip gallery (keeps memory tiny)
  const thumbCanvas = document.createElement('canvas');
  const thumbH = 140;
  const thumbW = Math.max(60, Math.round((width / Math.max(1, height)) * thumbH));
  thumbCanvas.width = thumbW;
  thumbCanvas.height = thumbH;
  const thumbCtx = thumbCanvas.getContext('2d', { alpha: false });

  const span = Math.max(0.001, opts.endTime - opts.startTime);
  const totalFrames = Math.max(1, Math.floor(span * opts.fps) + 1);
  const padWidth = Math.max(5, String(totalFrames).length);
  const previewStride = Math.max(1, Math.ceil(totalFrames / 90));

  const startedAt = performance.now();
  let savedCount = 0;

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (opts.signal.aborted) {
        throw new DOMException('Extraction cancelled', 'AbortError');
      }
      await waitWhilePaused(opts.isPaused, opts.signal);

      const targetTime = Math.min(opts.endTime, opts.startTime + i / opts.fps);
      await seekVideo(video, targetTime);

      ctx.drawImage(video, 0, 0, width, height);
      const blob = await canvasToBlob(canvas, opts.quality);
      const frameNum = i + 1;
      const fileName = `${opts.prefix}${String(frameNum).padStart(padWidth, '0')}.jpg`;

      await onFrameBlob(fileName, blob, frameNum);
      savedCount = frameNum;

      let previewUrl: string | undefined;
      if (thumbCtx && (i % previewStride === 0 || i === totalFrames - 1)) {
        thumbCtx.drawImage(video, 0, 0, thumbW, thumbH);
        previewUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);
        opts.onPreviewFrame?.({
          index: frameNum,
          time: targetTime,
          fileName,
          thumbUrl: previewUrl,
        });
      }

      const elapsedSec = Math.max(0.001, (performance.now() - startedAt) / 1000);
      const fpsRate = frameNum / elapsedSec;
      const remaining = totalFrames - frameNum;
      const etaSeconds = remaining / Math.max(0.1, fpsRate);

      opts.onProgress({
        current: frameNum,
        total: totalFrames,
        percent: (frameNum / totalFrames) * 100,
        fpsRate,
        etaSeconds,
        currentFileName: fileName,
        previewUrl,
      });
    }
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }

  return { savedCount };
}

/**
 * Streams EVERY frame directly to a local folder on disk (O(1) RAM — handles 10,000+ frames).
 */
export async function extractFramesToLocalFolder(
  opts: ExtractionOptions
): Promise<{ savedCount: number; folderName: string }> {
  if (!window.showDirectoryPicker) {
    throw new Error('Your browser does not support direct local folder saving. Use Chrome or Edge, or use ZIP Export.');
  }

  const rootHandle = await window.showDirectoryPicker({
    id: 'sifat-frame-studio-export',
    mode: 'readwrite',
  });

  const subFolderName = `${opts.baseName}_frames`;
  const targetDir = await rootHandle.getDirectoryHandle(subFolderName, { create: true });

  const { savedCount } = await runFrameLoop(opts, async (fileName, blob) => {
    const fileHandle = await targetDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
  });

  return { savedCount, folderName: `${rootHandle.name}/${subFolderName}` };
}

/**
 * Packs EVERY frame into an uncompressed ZIP (zero quality loss, ultra-fast) and downloads locally.
 */
export async function extractFramesToZip(
  opts: ExtractionOptions
): Promise<{ savedCount: number; zipName: string }> {
  const chunks: Uint8Array[] = [];
  let zipError: unknown = null;

  const zip = new Zip((err, data) => {
    if (err) {
      zipError = err;
      return;
    }
    if (data && data.length > 0) {
      chunks.push(data);
    }
  });

  const { savedCount } = await runFrameLoop(opts, async (fileName, blob) => {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const entry = new ZipPassThrough(`${opts.baseName}_frames/${fileName}`);
    zip.add(entry);
    entry.push(buf, true);
    if (zipError) throw zipError;
  });

  zip.end();
  if (zipError) throw zipError;

  const zipBlob = new Blob(chunks as BlobPart[], { type: 'application/zip' });
  const zipName = `${opts.baseName}_frames_${savedCount}f.zip`;
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = zipName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);

  return { savedCount, zipName };
}
