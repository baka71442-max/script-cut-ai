import { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Film,
  HardDrive,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import type {
  Project,
  ProjectStage,
  VideoMetadata,
  VideoRotationDegrees,
} from '../types/project';
import { formatFileSize, formatTimecode } from '../utils/formatters';
import { RotatableMediaViewport } from './RotatableMediaViewport';

interface VideoStageProps {
  project: Project;
  videoUrl: string | null;
  onAttachVideo: (file: File, meta: Omit<VideoMetadata, 'addedAt'>) => void;
  onRemoveVideo: () => void;
  onUpdateVideoRotation: (rotation: VideoRotationDegrees) => void;
  onNavigateStage: (stage: ProjectStage) => void;
  onTranscribeNow?: () => void;
  onNotify: (title: string, description?: string, variant?: 'default' | 'success' | 'warning' | 'error') => void;
}

function readVideoMetadata(file: File): Promise<{
  durationSeconds: number;
  width: number;
  height: number;
}> {
  return new Promise((resolve, reject) => {
    const tempUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';

    const cleanup = () => {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(tempUrl);
    };

    video.onloadedmetadata = () => {
      const durationSeconds = Number.isFinite(video.duration) ? video.duration : 0;
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;
      cleanup();
      resolve({ durationSeconds, width, height });
    };

    video.onerror = () => {
      cleanup();
      reject(
        new Error(
          'Your browser could not decode metadata for this video file. Ensure it is an H.264/HEVC MP4 or QuickTime MOV.'
        )
      );
    };

    video.src = tempUrl;
  });
}

export function VideoStage({
  project,
  videoUrl,
  onAttachVideo,
  onRemoveVideo,
  onUpdateVideoRotation,
  onNavigateStage,
  onTranscribeNow,
  onNotify,
}: VideoStageProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [demoImageFailed, setDemoImageFailed] = useState(false);

  const meta = project.videoMeta;
  const rotation = project.videoRotation ?? 0;
  const needsRelink = Boolean(meta && !meta.isDemoSample && !videoUrl);

  const handleRotateLeft = () => {
    const next = (((rotation - 90) + 360) % 360) as VideoRotationDegrees;
    onUpdateVideoRotation(next);
  };

  const handleRotateRight = () => {
    const next = ((rotation + 90) % 360) as VideoRotationDegrees;
    onUpdateVideoRotation(next);
  };

  const handleResetRotation = () => {
    if (rotation !== 0) onUpdateVideoRotation(0);
  };

  const handleVideoFile = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);

    const lower = file.name.toLowerCase();
    const isSupportedExt = lower.endsWith('.mp4') || lower.endsWith('.mov');
    const isSupportedMime =
      file.type === 'video/mp4' ||
      file.type === 'video/quicktime' ||
      (file.type === '' && isSupportedExt);

    if (!isSupportedExt && !isSupportedMime) {
      setUploadError('Unsupported format. Please select an MP4 (.mp4) or QuickTime (.mov) file.');
      return;
    }

    setIsReading(true);
    try {
      const extracted = await readVideoMetadata(file);
      onAttachVideo(file, {
        fileName: file.name,
        fileSizeBytes: file.size,
        mimeType: file.type || (lower.endsWith('.mov') ? 'video/quicktime' : 'video/mp4'),
        durationSeconds: extracted.durationSeconds,
        width: extracted.width,
        height: extracted.height,
      });
      onNotify(
        'Local video ready',
        `${file.name} (${formatTimecode(extracted.durationSeconds)}) loaded locally.`,
        'success'
      );
    } catch (err) {
      // Even if a MOV codec cannot preview natively in Chrome/Firefox, allow attaching metadata honestly
      const fallbackMessage =
        err instanceof Error ? err.message : 'Unable to inspect video metadata in this browser.';
      setUploadError(fallbackMessage);
    } finally {
      setIsReading(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    void handleVideoFile(e.dataTransfer.files?.[0]);
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-7 sm:px-8">
      {/* Stage Header */}
      <div className="flex flex-col gap-4 border-b border-[#262A33] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#71717A]">Stage 2 of 5</p>
          <h1 className="mt-1 text-2xl font-semibold text-[#F4F4F5]">Raw Video Recording</h1>
          <p className="mt-1.5 text-sm text-[#A1A1AA]">
            Load your raw <span className="font-mono text-[#F4F4F5]">MP4</span> or{' '}
            <span className="font-mono text-[#F4F4F5]">MOV</span> video directly in the browser.
            Files remain 100% local on your machine—nothing is uploaded to external servers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp4,.mov,video/mp4,video/quicktime"
            className="hidden"
            onChange={(e) => {
              void handleVideoFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          {meta ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg border border-[#343946] bg-[#1A1D23] px-3.5 py-2 text-sm font-medium text-[#F4F4F5] transition-colors hover:bg-[#21252D] whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-4 w-4 text-[#A1A1AA]" />
              {needsRelink ? 'Re-link Local Video' : 'Replace Video'}
            </button>
          ) : null}
          {videoUrl && onTranscribeNow ? (
            <button
              type="button"
              onClick={onTranscribeNow}
              className="inline-flex items-center gap-2 rounded-lg border border-[#38BDF8]/60 bg-[#38BDF8]/15 px-3.5 py-2 text-sm font-semibold text-[#F4F4F5] transition-colors hover:bg-[#38BDF8]/25 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-4 w-4 text-[#38BDF8]" />
              Transcribe &amp; Match Script
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onNavigateStage('settings')}
            className="inline-flex items-center gap-2 rounded-lg bg-[#F4F4F5] px-4 py-2 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-white whitespace-nowrap shrink-0"
          >
            Next: Editing Settings
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {uploadError ? (
        <div
          role="alert"
          className="mt-5 flex items-start gap-3 rounded-lg border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-3 text-sm text-[#FDA4AF]"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#F43F5E]" />
          <p>{uploadError}</p>
        </div>
      ) : null}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Video Preview / Dropzone */}
        <div className="lg:col-span-8">
          {videoUrl ? (
            <div className="overflow-hidden rounded-xl border border-[#262A33] bg-[#131519]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262A33] px-4 py-2.5">
                <span className="text-xs font-medium text-[#A1A1AA]">
                  Local Video Preview · Orientation{' '}
                  <span className="font-mono tabular-nums text-[#F4F4F5]">{rotation}°</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleRotateLeft}
                    className="inline-flex items-center gap-1 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#1A1D23] whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-[#A1A1AA]" />
                    Rotate Left 90°
                  </button>
                  <button
                    type="button"
                    onClick={handleRotateRight}
                    className="inline-flex items-center gap-1 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#1A1D23] whitespace-nowrap shrink-0"
                  >
                    <RotateCw className="h-3.5 w-3.5 text-[#A1A1AA]" />
                    Rotate Right 90°
                  </button>
                  <button
                    type="button"
                    onClick={handleResetRotation}
                    disabled={rotation === 0}
                    className="inline-flex items-center gap-1 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-xs font-medium text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    Reset Rotation
                  </button>
                </div>
              </div>
              <RotatableMediaViewport rotation={rotation} className="aspect-video w-full">
                <video
                  key={videoUrl}
                  src={videoUrl}
                  controls
                  playsInline
                  className="h-full w-full bg-black object-contain"
                />
              </RotatableMediaViewport>
            </div>
          ) : meta?.isDemoSample ? (
            <div className="overflow-hidden rounded-xl border border-[#262A33] bg-[#131519]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262A33] px-4 py-2.5">
                <span className="text-xs font-medium text-[#A1A1AA]">
                  Demo Preview · Orientation{' '}
                  <span className="font-mono tabular-nums text-[#F4F4F5]">{rotation}°</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleRotateLeft}
                    className="inline-flex items-center gap-1 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#1A1D23] whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-[#A1A1AA]" />
                    Rotate Left 90°
                  </button>
                  <button
                    type="button"
                    onClick={handleRotateRight}
                    className="inline-flex items-center gap-1 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#1A1D23] whitespace-nowrap shrink-0"
                  >
                    <RotateCw className="h-3.5 w-3.5 text-[#A1A1AA]" />
                    Rotate Right 90°
                  </button>
                  <button
                    type="button"
                    onClick={handleResetRotation}
                    disabled={rotation === 0}
                    className="inline-flex items-center gap-1 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-xs font-medium text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    Reset Rotation
                  </button>
                </div>
              </div>
              <div className="relative aspect-video w-full overflow-hidden bg-[#0B0C0E]">
                <RotatableMediaViewport rotation={rotation} className="h-full w-full">
                  {meta.demoPreviewImage && !demoImageFailed ? (
                    <img
                      src={meta.demoPreviewImage}
                      alt="Demo creator talking-head studio frame"
                      referrerPolicy="no-referrer"
                      onError={() => setDemoImageFailed(true)}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center bg-[#131519] text-[#71717A]">
                      <Film className="h-10 w-10" />
                      <p className="mt-2 text-sm text-[#A1A1AA]">Demo Studio Preview Frame</p>
                    </div>
                  )}
                </RotatableMediaViewport>
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-5 pb-4 pt-12">
                  <p className="text-xs font-medium text-[#38BDF8]">
                    Sample Demo Reference · Not an uploaded MP4
                  </p>
                  <p className="mt-0.5 text-sm text-[#F4F4F5]">
                    Explore the simulated demo timeline in the Editing Workspace, or upload your own
                    local MP4/MOV file above to replace it.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`flex min-h-[340px] flex-col items-center justify-center rounded-xl border border-dashed px-6 py-12 text-center transition-colors ${
                isDragging
                  ? 'border-[#38BDF8] bg-[#38BDF8]/10'
                  : 'border-[#343946] bg-[#131519]'
              }`}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#262A33] bg-[#1A1D23]">
                <Upload className="h-5 w-5 text-[#F4F4F5]" />
              </div>

              <h2 className="mt-4 text-base font-semibold text-[#F4F4F5]">
                {needsRelink
                  ? `Re-link "${meta?.fileName}" for local playback`
                  : isReading
                  ? 'Inspecting local video metadata...'
                  : 'Drop your MP4 or MOV recording here'}
              </h2>
              <p className="mt-1.5 max-w-md text-sm text-[#A1A1AA]">
                {needsRelink
                  ? 'Browsers do not persist raw local video files across page refreshes for privacy. Re-select the file from your computer to resume instant local preview; your script and cut timestamps are safely intact.'
                  : 'Supports MP4 and QuickTime MOV files. Metadata and video preview run directly on your device with zero server upload.'}
              </p>

              <button
                type="button"
                disabled={isReading}
                onClick={() => fileInputRef.current?.click()}
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#F4F4F5] px-4 py-2.5 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-white disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <Film className="h-4 w-4" />
                {needsRelink ? 'Select Local Video File' : 'Choose MP4 or MOV File'}
              </button>
            </div>
          )}
        </div>

        {/* Right: Real Extracted File Metadata */}
        <aside className="lg:col-span-4 flex flex-col gap-5">
          <div className="rounded-xl border border-[#262A33] bg-[#131519] p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#F4F4F5]">Media Inspector</h2>
              {meta && !meta.isDemoSample ? (
                <button
                  type="button"
                  onClick={() => {
                    onRemoveVideo();
                    onNotify('Video detached from project');
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#71717A] transition-colors hover:text-[#F43F5E]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove
                </button>
              ) : null}
            </div>

            {meta ? (
              <dl className="mt-4 divide-y divide-[#262A33] text-sm">
                <div className="py-2.5">
                  <dt className="text-xs text-[#71717A]">Filename</dt>
                  <dd className="mt-0.5 break-all font-mono text-xs text-[#F4F4F5]">
                    {meta.fileName}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-[#A1A1AA]">Duration</dt>
                  <dd className="font-mono font-medium tabular-nums text-[#F4F4F5]">
                    {formatTimecode(meta.durationSeconds, true)}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-[#A1A1AA]">File size</dt>
                  <dd className="font-mono font-medium tabular-nums text-[#F4F4F5]">
                    {formatFileSize(meta.fileSizeBytes)}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-[#A1A1AA]">Resolution</dt>
                  <dd className="font-mono font-medium tabular-nums text-[#F4F4F5]">
                    {meta.width > 0 && meta.height > 0 ? `${meta.width} × ${meta.height}` : 'Unknown'}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-[#A1A1AA]">Format</dt>
                  <dd className="font-mono text-xs text-[#F4F4F5]">
                    {meta.fileName.toLowerCase().endsWith('.mov') ? 'MOV (QuickTime)' : 'MP4'}
                  </dd>
                </div>
                <div className="flex items-center justify-between pt-2.5">
                  <dt className="text-[#A1A1AA]">Rotation</dt>
                  <dd className="font-mono font-medium tabular-nums text-[#F4F4F5]">
                    {rotation}°
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="mt-4 text-sm text-[#71717A]">
                No video selected yet. Load a local MP4 or MOV file to inspect its duration, size,
                and resolution.
              </p>
            )}
          </div>

          <div className="rounded-xl border border-[#262A33] bg-[#131519] p-5">
            <div className="flex items-start gap-3">
              <HardDrive className="h-4 w-4 text-[#38BDF8] shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-[#F4F4F5]">Local-First Processing</h3>
                <p className="mt-1 text-xs leading-relaxed text-[#A1A1AA]">
                  Your raw footage is read directly from disk using browser object URLs—never
                  uploaded to any cloud server. Transcription, script comparison, rotation, and MP4
                  export all run locally right inside your browser.
                </p>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
