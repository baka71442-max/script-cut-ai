import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import type { ExportConfig, TranscriptSegment, VideoRotationDegrees } from '../types/project';

export interface BrowserExportProgress {
  phase: 'loading-ffmpeg' | 'preparing' | 'rendering' | 'finalizing';
  percent: number;
  message: string;
}

export interface BrowserExportPayload {
  videoFile: File;
  segments: TranscriptSegment[];
  rotation: VideoRotationDegrees;
  exportConfig: ExportConfig;
  onProgress?: (progress: BrowserExportProgress) => void;
}

export interface BrowserExportResult {
  blob: Blob;
  fileName: string;
  warnings: string[];
}

export const BROWSER_EXPORT_SOFT_LIMIT_BYTES = 350 * 1024 * 1024; // 350 MB advisory
export const BROWSER_EXPORT_HARD_LIMIT_BYTES = 1200 * 1024 * 1024; // 1.2 GB 32-bit WASM cap

let ffmpegSingleton: FFmpeg | null = null;
let ffmpegLoaded = false;

async function loadFFmpegCore(
  ffmpeg: FFmpeg,
  onProgress?: (progress: BrowserExportProgress) => void
): Promise<void> {
  if (ffmpegLoaded) return;

  onProgress?.({
    phase: 'loading-ffmpeg',
    percent: 5,
    message: 'Loading open-source FFmpeg WebAssembly engine...',
  });

  // Prefer local bundled /ffmpeg-core/ assets (zero external CDN dependency),
  // with automatic jsDelivr fallback if a static host omits /ffmpeg-core/.
  const localBase = `${window.location.origin}/ffmpeg-core`;
  const cdnBase = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm';

  try {
    const coreURL = await toBlobURL(`${localBase}/ffmpeg-core.js`, 'text/javascript');
    const wasmURL = await toBlobURL(`${localBase}/ffmpeg-core.wasm`, 'application/wasm');
    await ffmpeg.load({ coreURL, wasmURL });
    ffmpegLoaded = true;
    return;
  } catch {
    // Fallback to CDN if local /ffmpeg-core/ is unavailable
  }

  const coreURL = await toBlobURL(`${cdnBase}/ffmpeg-core.js`, 'text/javascript');
  const wasmURL = await toBlobURL(`${cdnBase}/ffmpeg-core.wasm`, 'application/wasm');
  await ffmpeg.load({ coreURL, wasmURL });
  ffmpegLoaded = true;
}

async function getFFmpegInstance(
  onProgress?: (progress: BrowserExportProgress) => void
): Promise<FFmpeg> {
  if (!ffmpegSingleton) {
    ffmpegSingleton = new FFmpeg();
    ffmpegLoaded = false;
  }
  await loadFFmpegCore(ffmpegSingleton, onProgress);
  return ffmpegSingleton;
}

export function cancelBrowserFFmpeg(): void {
  if (ffmpegSingleton) {
    try {
      ffmpegSingleton.terminate();
    } catch {
      // Ignore termination errors
    }
    ffmpegSingleton = null;
    ffmpegLoaded = false;
  }
}

function getFileExtension(fileName: string): string {
  const match = fileName.toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  return match ? match[1] : 'mp4';
}

function buildRotationFilter(rotation: VideoRotationDegrees): string | null {
  if (rotation === 90) return 'transpose=1';
  if (rotation === 180) return 'transpose=2,transpose=2';
  if (rotation === 270) return 'transpose=2';
  return null;
}

function buildResolutionFilter(resolution: ExportConfig['resolution']): string | null {
  if (resolution === '1080p') {
    // Preserve aspect ratio for both landscape and rotated portrait footage, ensuring even dimensions for H.264
    return "scale='if(gte(iw,ih),min(1920,iw),-2)':'if(gte(iw,ih),-2,min(1920,ih))'";
  }
  if (resolution === '4k') {
    return "scale='if(gte(iw,ih),min(3840,iw),-2)':'if(gte(iw,ih),-2,min(3840,ih))'";
  }
  // Ensure even dimensions when rotating/encoding H.264
  return 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
}

function getCrfValue(qualityPreset: ExportConfig['qualityPreset']): string {
  if (qualityPreset === 'high') return '20';
  if (qualityPreset === 'draft') return '28';
  return '23';
}

function buildFilterComplex(
  segments: TranscriptSegment[],
  rotation: VideoRotationDegrees,
  exportConfig: ExportConfig,
  includeAudio: boolean
): string {
  const parts: string[] = [];
  const concatInputs: string[] = [];

  const rotFilter = buildRotationFilter(rotation);
  const scaleFilter = buildResolutionFilter(exportConfig.resolution);
  const fpsFilter =
    exportConfig.frameRate !== 'source' ? `fps=${exportConfig.frameRate}` : null;

  segments.forEach((seg, index) => {
    const start = Math.max(0, seg.startTime).toFixed(3);
    const end = Math.max(seg.startTime + 0.05, seg.endTime).toFixed(3);

    const vChain = [`trim=start=${start}:end=${end}`, 'setpts=PTS-STARTPTS'];
    if (rotFilter) vChain.push(rotFilter);
    if (scaleFilter) vChain.push(scaleFilter);
    if (fpsFilter) vChain.push(fpsFilter);

    parts.push(`[0:v]${vChain.join(',')}[v${index}]`);

    if (includeAudio) {
      parts.push(`[0:a]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS[a${index}]`);
      concatInputs.push(`[v${index}][a${index}]`);
    } else {
      concatInputs.push(`[v${index}]`);
    }
  });

  if (includeAudio) {
    if (exportConfig.normalizeAudio) {
      parts.push(`${concatInputs.join('')}concat=n=${segments.length}:v=1:a=1[outv][rawa]`);
      parts.push('[rawa]loudnorm=I=-14:TP=-1.5:LRA=11[outa]');
    } else {
      parts.push(`${concatInputs.join('')}concat=n=${segments.length}:v=1:a=1[outv][outa]`);
    }
  } else {
    parts.push(`${concatInputs.join('')}concat=n=${segments.length}:v=1:a=0[outv]`);
  }

  return parts.join(';');
}

/**
 * Extracts 16 kHz mono Float32 PCM audio via FFmpeg.wasm as a fallback
 * when the browser's native AudioContext cannot decode a .mov/container directly.
 */
export async function extractAudio16kWithFFmpeg(
  videoFile: File,
  onProgress?: (percent: number) => void
): Promise<Float32Array> {
  if (videoFile.size > BROWSER_EXPORT_HARD_LIMIT_BYTES) {
    throw new Error(
      `Video file (${Math.round(videoFile.size / (1024 * 1024))} MB) exceeds the browser WebAssembly memory limit (~1.2 GB).`
    );
  }

  const ffmpeg = await getFFmpegInstance();
  const ext = getFileExtension(videoFile.name);
  const inputName = `audio_in_${Date.now()}.${ext}`;
  const outputName = `audio_out_${Date.now()}.f32`;

  const progressHandler = ({ progress }: { progress: number }) => {
    if (typeof progress === 'number' && Number.isFinite(progress)) {
      onProgress?.(Math.min(99, Math.max(0, Math.round(progress * 100))));
    }
  };
  ffmpeg.on('progress', progressHandler);

  try {
    const fileData = await fetchFile(videoFile);
    await ffmpeg.writeFile(inputName, fileData);

    const exitCode = await ffmpeg.exec([
      '-i',
      inputName,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-f',
      'f32le',
      outputName,
    ]);

    if (exitCode !== 0) {
      throw new Error('FFmpeg could not extract an audio track from this video file.');
    }

    const rawBytes = await ffmpeg.readFile(outputName);
    if (!(rawBytes instanceof Uint8Array) || rawBytes.byteLength < 4) {
      throw new Error('No audio track was found in this video file.');
    }

    const alignedLength = Math.floor(rawBytes.byteLength / 4);
    const copy = new Uint8Array(alignedLength * 4);
    copy.set(rawBytes.subarray(0, alignedLength * 4));
    return new Float32Array(copy.buffer);
  } finally {
    ffmpeg.off('progress', progressHandler);
    await ffmpeg.deleteFile(inputName).catch(() => {});
    await ffmpeg.deleteFile(outputName).catch(() => {});
  }
}

/**
 * Renders approved segments + saved rotation into a real downloadable MP4
 * completely inside the browser using single-threaded FFmpeg.wasm.
 */
export async function exportMp4InBrowser(
  payload: BrowserExportPayload
): Promise<BrowserExportResult> {
  const { videoFile, segments, rotation, exportConfig, onProgress } = payload;
  const warnings: string[] = [];

  if (videoFile.size > BROWSER_EXPORT_HARD_LIMIT_BYTES) {
    throw new Error(
      `This file is ${Math.round(videoFile.size / (1024 * 1024))} MB, which exceeds browser WebAssembly RAM (~1.2 GB). Download the FFmpeg Script (.sh) or CMX 3600 EDL on the right for fast desktop rendering.`
    );
  }

  const validSegments = segments
    .filter((seg) => seg.endTime > seg.startTime + 0.04)
    .sort((a, b) => a.startTime - b.startTime);

  if (validSegments.length === 0) {
    throw new Error('Select at least one valid Keep segment before exporting MP4.');
  }

  if (exportConfig.codec === 'h265') {
    warnings.push(
      'In-browser FFmpeg uses H.264 for wide browser compatibility and speed; download the FFmpeg script for native desktop H.265/HEVC.'
    );
  }

  const ffmpeg = await getFFmpegInstance(onProgress);
  const ext = getFileExtension(videoFile.name);
  const jobTag = `${Date.now()}`;
  const inputName = `input_${jobTag}.${ext}`;
  const outputName = `output_${jobTag}.mp4`;

  onProgress?.({
    phase: 'preparing',
    percent: 12,
    message: `Loading ${videoFile.name} into local browser memory...`,
  });

  const logs: string[] = [];
  const logHandler = ({ message }: { message: string }) => {
    if (message) {
      logs.push(message);
      if (logs.length > 40) logs.shift();
    }
  };
  const progressHandler = ({ progress }: { progress: number }) => {
    if (typeof progress === 'number' && Number.isFinite(progress)) {
      const scaled = 18 + Math.min(1, Math.max(0, progress)) * 78;
      onProgress?.({
        phase: 'rendering',
        percent: Math.round(scaled),
        message: `Encoding ${validSegments.length} clip${validSegments.length === 1 ? '' : 's'}${
          rotation !== 0 ? ` (${rotation}° rotated)` : ''
        } to MP4...`,
      });
    }
  };

  ffmpeg.on('log', logHandler);
  ffmpeg.on('progress', progressHandler);

  try {
    const fileData = await fetchFile(videoFile);
    await ffmpeg.writeFile(inputName, fileData);

    const crf = getCrfValue(exportConfig.qualityPreset);
    const preset = exportConfig.qualityPreset === 'high' ? 'veryfast' : 'ultrafast';

    onProgress?.({
      phase: 'rendering',
      percent: 18,
      message: `Cutting and encoding ${validSegments.length} approved segment(s)...`,
    });

    const runEncode = async (includeAudio: boolean): Promise<number> => {
      const filterComplex = buildFilterComplex(validSegments, rotation, exportConfig, includeAudio);
      const args = [
        '-y',
        '-i',
        inputName,
        '-filter_complex',
        filterComplex,
        '-map',
        '[outv]',
      ];

      if (includeAudio) {
        args.push('-map', '[outa]');
      }

      args.push(
        '-c:v',
        'libx264',
        '-preset',
        preset,
        '-crf',
        crf,
        '-pix_fmt',
        'yuv420p'
      );

      if (includeAudio) {
        args.push('-c:a', 'aac', '-b:a', '192k');
      } else {
        args.push('-an');
      }

      args.push('-movflags', '+faststart', outputName);
      return ffmpeg.exec(args);
    };

    let exitCode = await runEncode(true);

    // If the video has no audio stream, retry cleanly in video-only mode
    if (exitCode !== 0) {
      const combinedLog = logs.join('\n').toLowerCase();
      if (
        combinedLog.includes('matches no streams') ||
        combinedLog.includes('stream specifier') ||
        combinedLog.includes('0:a')
      ) {
        warnings.push('No audio track detected in source video — exported video-only MP4.');
        exitCode = await runEncode(false);
      }
    }

    if (exitCode !== 0) {
      const tailError = logs.slice(-4).join(' | ');
      throw new Error(
        tailError
          ? `FFmpeg export failed: ${tailError}`
          : 'FFmpeg failed to render the MP4. For very large or unusual codec files, download the FFmpeg Script (.sh) instead.'
      );
    }

    onProgress?.({
      phase: 'finalizing',
      percent: 98,
      message: 'Finalizing MP4 file for download...',
    });

    const outputData = await ffmpeg.readFile(outputName);
    if (!(outputData instanceof Uint8Array) || outputData.byteLength === 0) {
      throw new Error('Rendered MP4 output was empty.');
    }

    const bytesCopy = new Uint8Array(outputData.byteLength);
    bytesCopy.set(outputData);
    const blob = new Blob([bytesCopy.buffer], { type: 'video/mp4' });

    const cleanBase =
      exportConfig.outputFileName
        .trim()
        .replace(/\.mp4$/i, '')
        .replace(/[^a-zA-Z0-9._-]+/g, '-') || 'scriptcut-edit';

    return {
      blob,
      fileName: `${cleanBase}.mp4`,
      warnings,
    };
  } finally {
    ffmpeg.off('log', logHandler);
    ffmpeg.off('progress', progressHandler);
    await ffmpeg.deleteFile(inputName).catch(() => {});
    await ffmpeg.deleteFile(outputName).catch(() => {});
  }
}
