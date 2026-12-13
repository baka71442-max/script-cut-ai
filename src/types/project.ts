export type ProjectStage = 'script' | 'video' | 'settings' | 'workspace' | 'export';

export type CutStatus = 'keep' | 'review' | 'remove';

export type SegmentSource = 'manual' | 'demo' | 'whisper';

export type VideoRotationDegrees = 0 | 90 | 180 | 270;

export interface TranscriptWord {
  word: string;
  startTime: number;
  endTime: number;
  confidence?: number;
}

export interface ScriptData {
  content: string;
  fileName: string | null;
  updatedAt: string | null;
}

export interface VideoMetadata {
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  durationSeconds: number;
  width: number;
  height: number;
  isDemoSample?: boolean;
  demoPreviewImage?: string;
  addedAt: string;
}

export interface EditingSettings {
  detectRepeatedDialogues: boolean;
  repeatedDialogueSensitivity: 'conservative' | 'balanced' | 'aggressive';
  detectIncorrectTakes: boolean;
  incorrectTakeStrictness: 'relaxed' | 'standard' | 'strict';
  matchSpokenWordsWithScript: boolean;
  scriptMatchMode: 'exact-phrases' | 'semantic-meaning';
  detectLongPauses: boolean;
  longPauseThresholdSeconds: number;
  allowReviewBeforeExport: boolean;
}

export interface TranscriptSegment {
  id: string;
  startTime: number;
  endTime: number;
  text: string;
  status: CutStatus;
  reason?: string;
  scriptLineIndex?: number | null;
  source: SegmentSource;
  /** Prepared for future local Whisper word-level timestamp output */
  words?: TranscriptWord[];
}

export interface ExportConfig {
  format: 'mp4';
  resolution: 'source' | '1080p' | '4k';
  frameRate: 'source' | '24' | '30' | '60';
  codec: 'h264' | 'h265';
  qualityPreset: 'high' | 'balanced' | 'draft';
  normalizeAudio: boolean;
  includeReviewSegments: boolean;
  outputFileName: string;
}

export interface Project {
  id: string;
  title: string;
  notes: string;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
  script: ScriptData;
  videoMeta: VideoMetadata | null;
  videoRotation?: VideoRotationDegrees;
  settings: EditingSettings;
  segments: TranscriptSegment[];
  exportConfig: ExportConfig;
}

export interface PipelineEndpointSpec {
  id: string;
  method: 'GET' | 'POST';
  path: string;
  engine: 'FastAPI' | 'Whisper' | 'Python NLP' | 'FFmpeg';
  summary: string;
}

export interface PipelineJobManifest {
  schemaVersion: '1.0.0';
  generatedAt: string;
  projectId: string;
  projectTitle: string;
  pipelineTarget: {
    transcriptionEngine: 'whisper-local';
    alignmentEngine: 'python-script-diff';
    renderEngine: 'ffmpeg-local';
  };
  sourceMedia: {
    fileName: string | null;
    durationSeconds: number;
    resolution: string | null;
    fileSizeBytes: number;
    rotationDegrees: VideoRotationDegrees;
  };
  script: {
    fileName: string | null;
    wordCount: number;
    paragraphs: string[];
  };
  editingSettings: EditingSettings;
  segments: TranscriptSegment[];
  exportConfig: ExportConfig;
}

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant?: 'default' | 'success' | 'warning' | 'error';
}
