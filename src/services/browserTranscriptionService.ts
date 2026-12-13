import type { EditingSettings, TranscriptSegment } from '../types/project';
import { generateId } from '../utils/formatters';
import type { TranscribedChunk, WhisperModelId } from '../workers/whisperWorker';
import { extractAudio16kWithFFmpeg } from './browserExportService';
import { analyzeSegmentsAgainstScriptInBrowser } from './browserScriptMatcher';

export type { WhisperModelId };

export interface BrowserWhisperModelOption {
  id: WhisperModelId;
  label: string;
  sizeNote: string;
  languageNote: string;
}

export const BROWSER_WHISPER_MODELS: BrowserWhisperModelOption[] = [
  {
    id: 'onnx-community/whisper-tiny.en',
    label: 'Whisper Tiny (English · Fastest)',
    sizeNote: '~40 MB one-time cache',
    languageNote: 'English',
  },
  {
    id: 'onnx-community/whisper-tiny',
    label: 'Whisper Tiny (Multilingual)',
    sizeNote: '~40 MB one-time cache',
    languageNote: '99 languages',
  },
  {
    id: 'onnx-community/whisper-base.en',
    label: 'Whisper Base (English · Higher Accuracy)',
    sizeNote: '~75 MB one-time cache',
    languageNote: 'English',
  },
  {
    id: 'onnx-community/whisper-base',
    label: 'Whisper Base (Multilingual · Higher Accuracy)',
    sizeNote: '~75 MB one-time cache',
    languageNote: '99 languages',
  },
];

export interface BrowserAnalysisProgress {
  phase: 'decoding-audio' | 'loading-model' | 'transcribing' | 'matching-script';
  percent: number;
  message: string;
  detail?: string;
}

export interface BrowserAnalysisResult {
  segments: TranscriptSegment[];
  audioDurationSeconds: number;
  device: 'webgpu' | 'wasm';
  modelId: WhisperModelId;
  warnings: string[];
}

const TARGET_SAMPLE_RATE = 16000;

let activeWorker: Worker | null = null;
let currentAbortReject: ((err: Error) => void) | null = null;

function getOrCreateWorker(): Worker {
  if (!activeWorker) {
    activeWorker = new Worker(new URL('../workers/whisperWorker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return activeWorker;
}

export function cancelBrowserAnalysis(): void {
  if (activeWorker) {
    activeWorker.terminate();
    activeWorker = null;
  }
  if (currentAbortReject) {
    currentAbortReject(new Error('Analysis cancelled by user.'));
    currentAbortReject = null;
  }
}

/**
 * Downmixes and linearly resamples a decoded AudioBuffer to 16 kHz mono Float32Array
 * directly in-memory without allocating an OfflineAudioContext duplicate buffer.
 */
function downmixAndResampleTo16k(buffer: AudioBuffer): Float32Array {
  const numChannels = buffer.numberOfChannels;
  const sourceRate = buffer.sampleRate;
  const sourceLength = buffer.length;

  const targetLength = Math.max(1, Math.round((sourceLength * TARGET_SAMPLE_RATE) / sourceRate));
  const output = new Float32Array(targetLength);

  if (numChannels === 0 || sourceLength === 0) {
    return output;
  }

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  const ratio = sourceRate / TARGET_SAMPLE_RATE;
  const invChannels = 1 / numChannels;

  for (let i = 0; i < targetLength; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(sourceLength - 1, idx0 + 1);
    const frac = srcPos - idx0;

    let sample0 = 0;
    let sample1 = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const data = channels[ch];
      sample0 += data[idx0];
      sample1 += data[idx1];
    }

    output[i] = (sample0 + (sample1 - sample0) * frac) * invChannels;
  }

  return output;
}

/**
 * Decodes a local video/audio File to 16 kHz mono Float32Array for Whisper.
 * Uses native Web Audio API first (fast, zero-copy buffer pass), falling back to
 * in-browser FFmpeg.wasm if the browser cannot natively decode the container/codec.
 */
async function decodeVideoToMono16k(
  videoFile: File,
  onProgress?: (progress: BrowserAnalysisProgress) => void
): Promise<{ audio: Float32Array; durationSeconds: number; usedFfmpegFallback: boolean }> {
  onProgress?.({
    phase: 'decoding-audio',
    percent: 6,
    message: `Extracting audio from ${videoFile.name}...`,
    detail: 'Decoding locally in your browser (Web Audio API)',
  });

  // Try native Web Audio API first (avoiding .slice(0) which doubles RAM)
  let webAudioError: string | null = null;
  try {
    const arrayBuffer = await videoFile.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    if (!AudioCtx) {
      throw new Error('Web Audio API is unavailable in this browser.');
    }

    const decodeCtx = new AudioCtx();
    let decodedBuffer: AudioBuffer;
    try {
      decodedBuffer = await decodeCtx.decodeAudioData(arrayBuffer);
    } finally {
      await decodeCtx.close().catch(() => {});
    }

    onProgress?.({
      phase: 'decoding-audio',
      percent: 15,
      message: 'Resampling audio to 16 kHz mono for Whisper...',
    });

    const mono16k = downmixAndResampleTo16k(decodedBuffer);

    onProgress?.({
      phase: 'decoding-audio',
      percent: 20,
      message: 'Audio track ready (16 kHz mono).',
    });

    return {
      audio: mono16k,
      durationSeconds: decodedBuffer.duration,
      usedFfmpegFallback: false,
    };
  } catch (err) {
    webAudioError = err instanceof Error ? err.message : String(err);
  }

  // Fallback to FFmpeg.wasm audio extraction for containers/codecs Web Audio rejects
  try {
    onProgress?.({
      phase: 'decoding-audio',
      percent: 10,
      message: 'Using in-browser FFmpeg to extract audio track...',
      detail: 'Native audio decode skipped — extracting 16 kHz PCM locally',
    });

    const audio = await extractAudio16kWithFFmpeg(videoFile, (pct) => {
      onProgress?.({
        phase: 'decoding-audio',
        percent: Math.min(20, 10 + Math.round(pct * 0.1)),
        message: `Extracting audio track via FFmpeg (${pct}%)...`,
      });
    });

    return {
      audio,
      durationSeconds: audio.length / TARGET_SAMPLE_RATE,
      usedFfmpegFallback: true,
    };
  } catch (ffmpegErr) {
    const ffmpegMsg = ffmpegErr instanceof Error ? ffmpegErr.message : String(ffmpegErr);
    throw new Error(
      `Could not extract audio from "${videoFile.name}". Web Audio error: ${
        webAudioError || 'unsupported format'
      }. FFmpeg fallback error: ${ffmpegMsg}`
    );
  }
}

function chunksToSegments(
  chunks: TranscribedChunk[],
  scriptText: string,
  settings: EditingSettings,
  durationSeconds: number
): TranscriptSegment[] {
  const rawSegments: TranscriptSegment[] = chunks.map((chunk) => ({
    id: generateId('seg'),
    startTime: chunk.startTime,
    endTime: chunk.endTime,
    text: chunk.text,
    status: 'keep',
    source: 'whisper',
  }));

  if (rawSegments.length === 0) return [];

  return analyzeSegmentsAgainstScriptInBrowser(
    rawSegments,
    scriptText,
    settings,
    durationSeconds
  );
}

/**
 * Full 100% browser-based video analysis pipeline:
 * 1. Extract 16 kHz mono audio locally.
 * 2. Transcribe with open-source ONNX Whisper in a Web Worker (chunk-by-chunk with live updates).
 * 3. Compare transcript against pasted script + detect repeated takes, false starts & long pauses.
 */
export async function analyzeVideoInBrowser(params: {
  videoFile: File;
  scriptText: string;
  settings: EditingSettings;
  modelId: WhisperModelId;
  onProgress?: (progress: BrowserAnalysisProgress) => void;
  onPartialSegments?: (segments: TranscriptSegment[]) => void;
}): Promise<BrowserAnalysisResult> {
  const { videoFile, scriptText, settings, modelId, onProgress, onPartialSegments } = params;
  const warnings: string[] = [];

  if (videoFile.size > 800 * 1024 * 1024) {
    warnings.push(
      'Large video file detected (>800 MB). If your browser tab runs low on memory, consider splitting the recording or using the optional local backend.'
    );
  }

  const { audio, durationSeconds, usedFfmpegFallback } = await decodeVideoToMono16k(
    videoFile,
    onProgress
  );

  if (usedFfmpegFallback) {
    warnings.push('Audio was extracted via in-browser FFmpeg for container compatibility.');
  }

  // Check if audio is completely silent
  let peak = 0;
  for (let i = 0; i < audio.length; i += 64) {
    const abs = Math.abs(audio[i]);
    if (abs > peak) peak = abs;
  }
  if (peak < 0.0005) {
    warnings.push(
      'The audio track appears completely silent — no spoken words could be detected.'
    );
  }

  const worker = getOrCreateWorker();

  const workerResult = await new Promise<{
    chunks: TranscribedChunk[];
    device: 'webgpu' | 'wasm';
  }>((resolve, reject) => {
    currentAbortReject = reject;

    const handleMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'status') {
        if (msg.phase === 'loading-model') {
          onProgress?.({
            phase: 'loading-model',
            percent: 24,
            message: msg.message || 'Loading open-source Whisper model...',
            detail: msg.detail || 'Downloaded once and cached in your browser',
          });
        } else if (msg.phase === 'transcribing') {
          onProgress?.({
            phase: 'transcribing',
            percent: 45,
            message: msg.message || 'Transcribing speech locally...',
            detail: msg.detail || 'Runs 100% on your device (no cloud upload)',
          });
        }
      } else if (msg.type === 'model-progress') {
        const pct = typeof msg.progress === 'number' ? msg.progress : 0;
        const scaled = 22 + Math.round(pct * 0.22); // 22%..44%
        const shortFile =
          typeof msg.file === 'string' && msg.file ? msg.file.split('/').pop() : 'model weights';
        onProgress?.({
          phase: 'loading-model',
          percent: scaled,
          message: `Downloading Whisper weights (${pct}%)...`,
          detail: `Caching ${shortFile} locally for offline reuse`,
        });
      } else if (msg.type === 'transcribe-progress') {
        const pct = typeof msg.progress === 'number' ? msg.progress : 0;
        const scaled = 45 + Math.round(pct * 0.48); // 45%..93%
        const done = msg.processedChunks ?? 1;
        const total = msg.totalChunksEstimate ?? 1;
        onProgress?.({
          phase: 'transcribing',
          percent: scaled,
          message: `Transcribing speech — window ${done} of ${total} (${pct}%)...`,
          detail: `${
            Array.isArray(msg.partialChunks) ? msg.partialChunks.length : 0
          } transcript segment(s) detected so far`,
        });

        // Stream live matched segments into the UI as each window finishes on longer videos
        if (
          onPartialSegments &&
          Array.isArray(msg.partialChunks) &&
          msg.partialChunks.length > 0 &&
          done < total
        ) {
          const liveMatched = chunksToSegments(
            msg.partialChunks as TranscribedChunk[],
            scriptText,
            settings,
            durationSeconds
          );
          if (liveMatched.length > 0) {
            onPartialSegments(liveMatched);
          }
        }
      } else if (msg.type === 'complete') {
        cleanup();
        resolve({
          chunks: Array.isArray(msg.chunks) ? msg.chunks : [],
          device: msg.device === 'webgpu' ? 'webgpu' : 'wasm',
        });
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.message || 'In-browser Whisper transcription failed.'));
      }
    };

    const handleError = (err: ErrorEvent) => {
      cleanup();
      // Reset broken worker instance so the next retry starts fresh
      if (activeWorker) {
        activeWorker.terminate();
        activeWorker = null;
      }
      reject(
        new Error(
          err.message ||
            'Whisper Web Worker encountered a WebAssembly/runtime error. Please retry or try Whisper Tiny.'
        )
      );
    };

    const cleanup = () => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      if (currentAbortReject === reject) {
        currentAbortReject = null;
      }
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    worker.postMessage(
      {
        type: 'transcribe',
        audio,
        modelId,
        durationSeconds,
      },
      [audio.buffer]
    );
  });

  onProgress?.({
    phase: 'matching-script',
    percent: 96,
    message: 'Comparing transcript with script & generating Keep, Review, and Remove cuts...',
  });

  const analyzedSegments = chunksToSegments(
    workerResult.chunks,
    scriptText,
    settings,
    durationSeconds
  );

  if (analyzedSegments.length === 0) {
    warnings.push(
      'Whisper finished scanning the audio but did not detect clear spoken words. Verify the video has audible speech or switch to the Multilingual Whisper model.'
    );
  }

  return {
    segments: analyzedSegments,
    audioDurationSeconds: durationSeconds,
    device: workerResult.device,
    modelId,
    warnings,
  };
}
