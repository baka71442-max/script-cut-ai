import type {
  EditingSettings,
  ExportConfig,
  PipelineEndpointSpec,
  TranscriptSegment,
  VideoRotationDegrees,
} from '../types/project';

const rawEnvUrl =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_BACKEND_URL
    ? String(import.meta.env.VITE_BACKEND_URL).trim()
    : '';

export const BACKEND_BASE_URL = (rawEnvUrl || 'http://127.0.0.1:8000').replace(/\/+$/, '');

export interface BackendHealthState {
  status: 'checking' | 'connected' | 'offline';
  ffmpegAvailable: boolean;
  ffmpegVersion?: string | null;
  whisperModel?: string;
  device?: string;
  computeType?: string;
  modelLoaded?: boolean;
  message: string;
}

export interface AnalyzeVideoPayload {
  videoFile: File;
  scriptText: string;
  rotation: VideoRotationDegrees;
  settings: EditingSettings;
}

export interface AnalyzeVideoResponse {
  segments: TranscriptSegment[];
  detectedLanguage: string | null;
  audioDurationSeconds: number;
  rotationApplied: VideoRotationDegrees;
  warnings: string[];
}

export interface ExportMp4Payload {
  videoFile: File;
  keepSegments: TranscriptSegment[];
  rotation: VideoRotationDegrees;
  exportConfig: ExportConfig;
}

export interface ExportMp4Result {
  blob: Blob;
  fileName: string;
}

/**
 * Local Python FastAPI + faster-whisper + RapidFuzz + FFmpeg endpoints.
 */
export const FUTURE_PIPELINE_ENDPOINTS: PipelineEndpointSpec[] = [
  {
    id: 'health',
    method: 'GET',
    path: '/health',
    engine: 'FastAPI',
    summary: 'Verify local Python backend connection, FFmpeg availability, and faster-whisper CPU int8 configuration.',
  },
  {
    id: 'analyze',
    method: 'POST',
    path: '/analyze',
    engine: 'Whisper',
    summary: 'Extract audio with FFmpeg, transcribe with faster-whisper timestamps, and suggest Keep, Review, or Remove cuts using RapidFuzz.',
  },
  {
    id: 'export',
    method: 'POST',
    path: '/export',
    engine: 'FFmpeg',
    summary: 'Trim only user-approved Keep segments, apply video rotation, and return the rendered MP4 file locally.',
  },
];

async function extractErrorDetail(response: Response): Promise<string> {
  try {
    const data = await response.json();
    if (typeof data?.detail === 'string' && data.detail.trim()) {
      return data.detail;
    }
    if (typeof data?.message === 'string' && data.message.trim()) {
      return data.message;
    }
  } catch {
    // Fallback to plain text if error body is not JSON
  }
  try {
    const text = await response.text();
    if (text.trim()) return text.slice(0, 300);
  } catch {
    // Ignore read error
  }
  return `Backend responded with HTTP ${response.status}.`;
}

function parseFilenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = header.match(/filename\*?=(?:UTF-8''|")?([^";\n]+)"?/i);
  if (match && match[1]) {
    return decodeURIComponent(match[1].trim());
  }
  return fallback;
}

export const pipelineService = {
  async checkBackendHealth(): Promise<BackendHealthState> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);

    try {
      const response = await fetch(`${BACKEND_BASE_URL}/health`, {
        method: 'GET',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) {
        return {
          status: 'offline',
          ffmpegAvailable: false,
          message: `Local backend at ${BACKEND_BASE_URL} returned HTTP ${response.status}.`,
        };
      }

      const data = await response.json();
      return {
        status: 'connected',
        ffmpegAvailable: Boolean(data.ffmpegAvailable),
        ffmpegVersion: data.ffmpegVersion ?? null,
        whisperModel: data.whisperModel ?? 'base',
        device: data.device ?? 'cpu',
        computeType: data.computeType ?? 'int8',
        modelLoaded: Boolean(data.modelLoaded),
        message:
          typeof data.message === 'string'
            ? data.message
            : 'Connected to local ScriptCut AI backend.',
      };
    } catch {
      return {
        status: 'offline',
        ffmpegAvailable: false,
        message: `Local backend offline (${BACKEND_BASE_URL}). Start backend/run-backend.bat on your computer.`,
      };
    } finally {
      window.clearTimeout(timer);
    }
  },

  async analyzeVideoWithBackend(payload: AnalyzeVideoPayload): Promise<AnalyzeVideoResponse> {
    const formData = new FormData();
    formData.append('video', payload.videoFile, payload.videoFile.name);
    formData.append('script_text', payload.scriptText);
    formData.append('rotation', String(payload.rotation));
    formData.append('settings_json', JSON.stringify(payload.settings));

    let response: Response;
    try {
      response = await fetch(`${BACKEND_BASE_URL}/analyze`, {
        method: 'POST',
        body: formData,
      });
    } catch {
      throw new Error(
        `Could not reach local backend at ${BACKEND_BASE_URL}. Make sure backend/run-backend.bat is running and you opened the local frontend.`
      );
    }

    if (!response.ok) {
      const detail = await extractErrorDetail(response);
      throw new Error(detail);
    }

    const data = (await response.json()) as AnalyzeVideoResponse;
    return {
      segments: Array.isArray(data.segments) ? data.segments : [],
      detectedLanguage: data.detectedLanguage ?? null,
      audioDurationSeconds: Number(data.audioDurationSeconds) || 0,
      rotationApplied: data.rotationApplied ?? payload.rotation,
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
    };
  },

  async exportMp4WithBackend(payload: ExportMp4Payload): Promise<ExportMp4Result> {
    // Strictly send only user-approved Keep segments
    const keepOnly = payload.keepSegments
      .filter((seg) => seg.status === 'keep' && seg.endTime > seg.startTime)
      .map((seg) => ({
        id: seg.id,
        startTime: seg.startTime,
        endTime: seg.endTime,
        status: 'keep' as const,
      }));

    if (keepOnly.length === 0) {
      throw new Error('Mark at least one segment as Keep before exporting an MP4.');
    }

    const formData = new FormData();
    formData.append('video', payload.videoFile, payload.videoFile.name);
    formData.append('segments_json', JSON.stringify(keepOnly));
    formData.append('rotation', String(payload.rotation));
    formData.append('export_config_json', JSON.stringify(payload.exportConfig));

    let response: Response;
    try {
      response = await fetch(`${BACKEND_BASE_URL}/export`, {
        method: 'POST',
        body: formData,
      });
    } catch {
      throw new Error(
        `Could not reach local backend at ${BACKEND_BASE_URL}. Start backend/run-backend.bat to export MP4 locally.`
      );
    }

    if (!response.ok) {
      const detail = await extractErrorDetail(response);
      throw new Error(detail);
    }

    const blob = await response.blob();
    const fallbackName = `${
      payload.exportConfig.outputFileName.trim().replace(/\.mp4$/i, '') || 'scriptcut-edit'
    }.mp4`;
    const fileName = parseFilenameFromDisposition(
      response.headers.get('Content-Disposition'),
      fallbackName
    );

    return { blob, fileName };
  },
};
