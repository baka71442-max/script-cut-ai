import { env, pipeline } from '@huggingface/transformers';

// Ensure Whisper models load remotely from Hugging Face Hub and cache locally in CacheStorage
env.allowLocalModels = false;
env.useBrowserCache = true;

// Point ONNX Runtime Web WASM binaries to our locally served /ort-wasm/ assets so initialization
// never hangs or fails on external CDN requests, and stay single-threaded when SharedArrayBuffer
// (crossOriginIsolated) is unavailable.
const origin =
  typeof self !== 'undefined' && self.location?.origin && self.location.origin !== 'null'
    ? self.location.origin
    : '';

if (env.backends?.onnx?.wasm) {
  if (origin) {
    env.backends.onnx.wasm.wasmPaths = {
      mjs: `${origin}/ort-wasm/ort-wasm-simd-threaded.asyncify.mjs`,
      wasm: `${origin}/ort-wasm/ort-wasm-simd-threaded.asyncify.wasm`,
    };
  }
  env.backends.onnx.wasm.proxy = false;
  if (!self.crossOriginIsolated) {
    env.backends.onnx.wasm.numThreads = 1;
  }
}

export type WhisperModelId =
  | 'onnx-community/whisper-tiny.en'
  | 'onnx-community/whisper-tiny'
  | 'onnx-community/whisper-base.en'
  | 'onnx-community/whisper-base';

interface TranscribeRequest {
  type: 'transcribe';
  audio: Float32Array;
  modelId: WhisperModelId;
  durationSeconds: number;
}

interface RawWhisperChunk {
  text?: string;
  timestamp?: [number | null, number | null];
}

export interface TranscribedChunk {
  startTime: number;
  endTime: number;
  text: string;
}

const SAMPLE_RATE = 16000;
const FRAME_MS = 50;
const FRAME_SAMPLES = (SAMPLE_RATE * FRAME_MS) / 1000; // 800 samples per 50ms frame
const MAX_SPEECH_WINDOW_SECONDS = 24;

// Whisper hallucination strings emitted on pure silence / background hiss
const HALLUCINATION_PATTERN =
  /^(\[.*\]|\(.*\)|you\.?|thank you\.?|thanks for watching\.?|bye\.?|♪+|\.+|\s*)$/i;

let cachedModelId: string | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedTranscriber: any = null;
let cachedDevice: 'wasm' | 'webgpu' = 'wasm';

async function getTranscriber(modelId: WhisperModelId) {
  if (cachedTranscriber && cachedModelId === modelId) {
    return { transcriber: cachedTranscriber, device: cachedDevice };
  }

  const device: 'wasm' = 'wasm';

  self.postMessage({
    type: 'status',
    phase: 'loading-model',
    device,
    message: `Loading open-source Whisper (${modelId.split('/').pop()})...`,
    detail: 'First run caches weights locally in your browser for offline reuse',
  });

  const transcriber = await pipeline('automatic-speech-recognition', modelId, {
    device,
    dtype: 'q8',
    progress_callback: (info: Record<string, unknown>) => {
      const status = typeof info.status === 'string' ? info.status : '';
      const file = typeof info.file === 'string' ? info.file : '';
      const progress = typeof info.progress === 'number' ? info.progress : undefined;

      if (status === 'progress' || status === 'download' || status === 'initiate') {
        self.postMessage({
          type: 'model-progress',
          file,
          progress: typeof progress === 'number' ? Math.round(progress) : 0,
          device,
        });
      }
    },
  });

  cachedModelId = modelId;
  cachedTranscriber = transcriber;
  cachedDevice = device;
  return { transcriber, device };
}

/**
 * Energy-based Voice Activity Detection (VAD) on 16 kHz mono audio.
 * Splits recordings cleanly on real pauses (>= 0.75s) so Whisper never terminates early
 * across silent gaps between creator takes, while subdividing nonstop speech > 24s at
 * low-energy word boundaries.
 */
function segmentSpeechWindows(
  audio: Float32Array
): Array<{ startSample: number; endSample: number }> {
  const numFrames = Math.floor(audio.length / FRAME_SAMPLES);
  if (numFrames <= 0) {
    return audio.length > 0 ? [{ startSample: 0, endSample: audio.length }] : [];
  }

  const frameRms = new Float32Array(numFrames);
  let peakRms = 0;

  for (let f = 0; f < numFrames; f++) {
    const start = f * FRAME_SAMPLES;
    let sumSq = 0;
    for (let i = start; i < start + FRAME_SAMPLES; i++) {
      const v = audio[i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / FRAME_SAMPLES);
    frameRms[f] = rms;
    if (rms > peakRms) peakRms = rms;
  }

  // Entire recording is virtually silent
  if (peakRms < 0.001) {
    return [];
  }

  // Estimate ambient noise floor from 15th percentile RMS
  const sorted = Float32Array.from(frameRms).sort();
  const noiseFloor = sorted[Math.floor(numFrames * 0.15)] ?? 0;

  // Adaptive speech energy threshold (sensitive enough for soft speech, above ambient room hum)
  const threshold = Math.max(0.004, Math.max(noiseFloor * 2.4, peakRms * 0.04));

  const minSilenceFrames = Math.round(750 / FRAME_MS); // 0.75s real pause splits takes
  const minSpeechFrames = Math.round(200 / FRAME_MS); // 0.2s minimum speech burst
  const padFrames = Math.round(250 / FRAME_MS); // 0.25s pre/post padding around speech

  const rawRegions: Array<{ startFrame: number; endFrame: number }> = [];
  let inSpeech = false;
  let regionStart = 0;
  let lastSpeechFrame = 0;
  let silentRun = 0;

  for (let f = 0; f < numFrames; f++) {
    const isVoice = frameRms[f] >= threshold;
    if (isVoice) {
      if (!inSpeech) {
        inSpeech = true;
        regionStart = f;
      }
      lastSpeechFrame = f;
      silentRun = 0;
    } else if (inSpeech) {
      silentRun += 1;
      if (silentRun >= minSilenceFrames) {
        if (lastSpeechFrame - regionStart + 1 >= minSpeechFrames) {
          rawRegions.push({ startFrame: regionStart, endFrame: lastSpeechFrame + 1 });
        }
        inSpeech = false;
        silentRun = 0;
      }
    }
  }

  if (inSpeech && lastSpeechFrame - regionStart + 1 >= minSpeechFrames) {
    rawRegions.push({ startFrame: regionStart, endFrame: lastSpeechFrame + 1 });
  }

  // Fallback for constant-noise recordings where VAD cannot separate silence cleanly
  if (rawRegions.length === 0) {
    const fallbackWindows: Array<{ startSample: number; endSample: number }> = [];
    const winLen = MAX_SPEECH_WINDOW_SECONDS * SAMPLE_RATE;
    const stepLen = (MAX_SPEECH_WINDOW_SECONDS - 2) * SAMPLE_RATE;
    for (let s = 0; s < audio.length; s += stepLen) {
      const e = Math.min(audio.length, s + winLen);
      fallbackWindows.push({ startSample: s, endSample: e });
      if (e >= audio.length) break;
    }
    return fallbackWindows;
  }

  // Apply gentle padding and merge regions that touch after padding
  const padded: Array<{ startFrame: number; endFrame: number }> = [];
  for (const reg of rawRegions) {
    const s = Math.max(0, reg.startFrame - padFrames);
    const e = Math.min(numFrames, reg.endFrame + padFrames);
    if (padded.length > 0 && s <= padded[padded.length - 1].endFrame) {
      padded[padded.length - 1].endFrame = Math.max(padded[padded.length - 1].endFrame, e);
    } else {
      padded.push({ startFrame: s, endFrame: e });
    }
  }

  // Subdivide any long uninterrupted monologue (> 24s) at the quietest local frame
  const maxFramesPerWindow = Math.round((MAX_SPEECH_WINDOW_SECONDS * 1000) / FRAME_MS);
  const minSplitOffsetFrames = Math.round((16 * 1000) / FRAME_MS);
  const finalWindows: Array<{ startSample: number; endSample: number }> = [];

  for (const reg of padded) {
    let cursor = reg.startFrame;
    while (reg.endFrame - cursor > maxFramesPerWindow) {
      const searchStart = cursor + minSplitOffsetFrames;
      const searchEnd = Math.min(reg.endFrame - 1, cursor + maxFramesPerWindow);
      let quietestFrame = searchEnd;
      let minVal = Infinity;
      for (let f = searchStart; f <= searchEnd; f++) {
        if (frameRms[f] < minVal) {
          minVal = frameRms[f];
          quietestFrame = f;
        }
      }
      finalWindows.push({
        startSample: cursor * FRAME_SAMPLES,
        endSample: Math.min(audio.length, quietestFrame * FRAME_SAMPLES),
      });
      cursor = quietestFrame;
    }

    if (reg.endFrame > cursor) {
      finalWindows.push({
        startSample: cursor * FRAME_SAMPLES,
        endSample: Math.min(audio.length, reg.endFrame * FRAME_SAMPLES),
      });
    }
  }

  return finalWindows;
}

function normalizeWindowChunks(
  rawChunks: RawWhisperChunk[],
  windowOffsetSeconds: number,
  windowDurationSeconds: number,
  totalDurationSeconds: number
): TranscribedChunk[] {
  const normalized: TranscribedChunk[] = [];

  for (let i = 0; i < rawChunks.length; i++) {
    const chunk = rawChunks[i];
    const text = (chunk.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text || HALLUCINATION_PATTERN.test(text)) continue;

    const rawStart = chunk.timestamp?.[0];
    const rawEnd = chunk.timestamp?.[1];

    const localPrevEnd =
      normalized.length > 0 ? normalized[normalized.length - 1].endTime - windowOffsetSeconds : 0;

    const localStart =
      typeof rawStart === 'number' && Number.isFinite(rawStart)
        ? Math.max(0, Math.min(windowDurationSeconds, rawStart))
        : Math.max(0, localPrevEnd);

    let localEnd =
      typeof rawEnd === 'number' && Number.isFinite(rawEnd) && rawEnd > localStart
        ? Math.min(windowDurationSeconds, rawEnd)
        : Math.min(
            windowDurationSeconds,
            localStart + Math.max(1.2, text.split(/\s+/).length * 0.4)
          );

    if (localEnd <= localStart) {
      localEnd = Math.min(windowDurationSeconds, localStart + 0.5);
    }

    const startTime = Math.min(totalDurationSeconds, windowOffsetSeconds + localStart);
    const endTime = Math.min(totalDurationSeconds, windowOffsetSeconds + localEnd);
    if (endTime - startTime < 0.12) continue;

    const duration = endTime - startTime;
    const sentences = text
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !HALLUCINATION_PATTERN.test(s));

    if (duration > 9 && sentences.length > 1) {
      const totalChars = sentences.reduce((sum, s) => sum + s.length, 0) || 1;
      let cursor = startTime;
      for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
        const sentence = sentences[sIdx];
        const share = (sentence.length / totalChars) * duration;
        const segEnd = sIdx === sentences.length - 1 ? endTime : Math.min(endTime, cursor + share);
        if (segEnd - cursor >= 0.15) {
          normalized.push({
            startTime: Math.round(cursor * 100) / 100,
            endTime: Math.round(segEnd * 100) / 100,
            text: sentence,
          });
        }
        cursor = segEnd;
      }
    } else {
      normalized.push({
        startTime: Math.round(startTime * 100) / 100,
        endTime: Math.round(endTime * 100) / 100,
        text,
      });
    }
  }

  return normalized;
}

function appendDeduplicatedChunks(
  target: TranscribedChunk[],
  incoming: TranscribedChunk[]
): void {
  for (const seg of incoming) {
    if (target.length === 0) {
      target.push(seg);
      continue;
    }

    const prev = target[target.length - 1];
    const normPrev = prev.text.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
    const normCurr = seg.text.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();

    // Only deduplicate overlapping window edges (actual repeated takes separated by pauses stay distinct!)
    if (seg.startTime < prev.endTime + 0.15) {
      if (normCurr === normPrev || (normCurr.length > 8 && normPrev.endsWith(normCurr))) {
        continue;
      }
    }

    const adjustedStart = seg.startTime < prev.endTime ? prev.endTime : seg.startTime;
    if (seg.endTime - adjustedStart >= 0.15) {
      target.push({
        startTime: Math.round(adjustedStart * 100) / 100,
        endTime: seg.endTime,
        text: seg.text,
      });
    }
  }
}

self.addEventListener('message', async (event: MessageEvent<TranscribeRequest>) => {
  const payload = event.data;
  if (!payload || payload.type !== 'transcribe') return;

  try {
    const { transcriber, device } = await getTranscriber(payload.modelId);
    const isEnglishOnly = payload.modelId.endsWith('.en');
    const audio = payload.audio;
    const totalDuration =
      payload.durationSeconds > 0 ? payload.durationSeconds : audio.length / SAMPLE_RATE;

    const windows = segmentSpeechWindows(audio);

    if (windows.length === 0) {
      self.postMessage({
        type: 'complete',
        chunks: [],
        device,
        modelId: payload.modelId,
      });
      return;
    }

    self.postMessage({
      type: 'status',
      phase: 'transcribing',
      device,
      message: `Transcribing ${windows.length} detected speech segment${
        windows.length === 1 ? '' : 's'
      } locally...`,
      detail: 'Running 100% in your browser — segments appear live as each section finishes',
    });

    const allChunks: TranscribedChunk[] = [];

    for (let idx = 0; idx < windows.length; idx++) {
      const win = windows[idx];
      const slice = audio.subarray(win.startSample, win.endSample);
      const offsetSec = win.startSample / SAMPLE_RATE;
      const winDurSec = slice.length / SAMPLE_RATE;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const options: Record<string, any> = {
        return_timestamps: true,
      };
      if (!isEnglishOnly) {
        options.task = 'transcribe';
      }

      const output = await transcriber(slice, options);
      const rawChunks: RawWhisperChunk[] = Array.isArray(output?.chunks)
        ? output.chunks
        : output?.text
        ? [{ text: String(output.text), timestamp: [0, winDurSec] }]
        : [];

      const windowNormalized = normalizeWindowChunks(
        rawChunks,
        offsetSec,
        winDurSec,
        totalDuration
      );
      appendDeduplicatedChunks(allChunks, windowNormalized);

      const pct = Math.min(95, Math.round(((idx + 1) / windows.length) * 100));
      self.postMessage({
        type: 'transcribe-progress',
        progress: pct,
        processedChunks: idx + 1,
        totalChunksEstimate: windows.length,
        partialChunks: allChunks,
      });
    }

    self.postMessage({
      type: 'complete',
      chunks: allChunks,
      device,
      modelId: payload.modelId,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'In-browser Whisper transcription failed. Check browser console or try Whisper Tiny.';
    self.postMessage({
      type: 'error',
      message,
    });
  }
});
