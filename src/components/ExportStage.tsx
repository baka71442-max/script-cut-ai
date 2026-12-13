import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Cpu,
  Download,
  FileCode2,
  Film,
  Info,
  Loader2,
  PlayCircle,
  Sliders,
} from 'lucide-react';
import {
  BROWSER_EXPORT_HARD_LIMIT_BYTES,
  BROWSER_EXPORT_SOFT_LIMIT_BYTES,
  cancelBrowserFFmpeg,
  exportMp4InBrowser,
  type BrowserExportProgress,
} from '../services/browserExportService';
import { pipelineService, type BackendHealthState } from '../services/pipelineService';
import type { ExportConfig, Project, ProjectStage } from '../types/project';
import {
  computeCutStats,
  downloadTextFile,
  generateCmx3600Edl,
  generateFFmpegScript,
  generatePipelineJobJson,
} from '../utils/exportGenerators';
import { formatFileSize, formatTimecode, slugifyFilename } from '../utils/formatters';
import { saveBlobFile } from '../utils/mobileDownload';

interface ExportStageProps {
  project: Project;
  videoFile: File | null;
  backendHealth: BackendHealthState;
  onRefreshBackend: () => void;
  onUpdateExportConfig: (patch: Partial<ExportConfig>) => void;
  onNavigateStage: (stage: ProjectStage) => void;
  onNotify: (
    title: string,
    description?: string,
    variant?: 'default' | 'success' | 'warning' | 'error'
  ) => void;
}

type DeliverableTab = 'ffmpeg' | 'edl' | 'json';

export function ExportStage({
  project,
  videoFile,
  backendHealth,
  onUpdateExportConfig,
  onNavigateStage,
  onNotify,
}: ExportStageProps) {
  const [activeTab, setActiveTab] = useState<DeliverableTab>('ffmpeg');
  const [copiedTab, setCopiedTab] = useState<DeliverableTab | null>(null);
  const [isExportingMp4, setIsExportingMp4] = useState(false);
  const [exportProgress, setExportProgress] = useState<BrowserExportProgress | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [useDesktopBackend, setUseDesktopBackend] = useState(false);
  const [exportedMp4, setExportedMp4] = useState<{
    blob: Blob;
    url: string;
    fileName: string;
    sizeBytes: number;
    clipCount: number;
  } | null>(null);

  const { exportConfig } = project;
  const stats = useMemo(() => computeCutStats(project), [project]);

  const ffmpegScript = useMemo(() => generateFFmpegScript(project), [project]);
  const edlContent = useMemo(() => generateCmx3600Edl(project), [project]);
  const jobJson = useMemo(() => generatePipelineJobJson(project), [project]);

  // Revoke previous exported MP4 object URL on change/unmount
  useEffect(() => {
    return () => {
      if (exportedMp4?.url) {
        URL.revokeObjectURL(exportedMp4.url);
      }
    };
  }, [exportedMp4?.url]);

  const activeOutputText =
    activeTab === 'ffmpeg' ? ffmpegScript : activeTab === 'edl' ? edlContent : jobJson;

  const baseFileName =
    exportConfig.outputFileName.trim().replace(/\.mp4$/i, '') ||
    `${slugifyFilename(project.title)}-edited`;

  const desktopReady = backendHealth.status === 'connected' && backendHealth.ffmpegAvailable;
  const isFileLarge = Boolean(videoFile && videoFile.size > BROWSER_EXPORT_SOFT_LIMIT_BYTES);
  const isFileTooLargeForWasm = Boolean(
    videoFile && videoFile.size > BROWSER_EXPORT_HARD_LIMIT_BYTES
  );

  const triggerBlobDownload = async (blob: Blob, url: string, fileName: string) => {
    try {
      await saveBlobFile(blob, fileName, url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save exported MP4.';
      onNotify('Save error', msg, 'error');
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeOutputText);
      setCopiedTab(activeTab);
      setTimeout(() => setCopiedTab(null), 1800);
      onNotify(
        'Copied to clipboard',
        activeTab === 'ffmpeg'
          ? 'FFmpeg render script copied.'
          : activeTab === 'edl'
          ? 'CMX 3600 EDL copied.'
          : 'Pipeline Job JSON copied.',
        'success'
      );
    } catch {
      onNotify('Copy failed', 'Use the Download button to save the file locally.', 'warning');
    }
  };

  const handleDownloadActive = () => {
    if (activeTab === 'ffmpeg') {
      downloadTextFile(
        `${baseFileName}-render.sh`,
        ffmpegScript,
        'text/x-shellscript;charset=utf-8'
      );
      onNotify('FFmpeg script downloaded', `Saved ${baseFileName}-render.sh`, 'success');
    } else if (activeTab === 'edl') {
      downloadTextFile(`${baseFileName}.edl`, edlContent, 'text/plain;charset=utf-8');
      onNotify('EDL timeline downloaded', `Saved ${baseFileName}.edl`, 'success');
    } else {
      downloadTextFile(`${baseFileName}-job.json`, jobJson, 'application/json;charset=utf-8');
      onNotify('Pipeline manifest downloaded', `Saved ${baseFileName}-job.json`, 'success');
    }
  };

  const handleDirectMp4Export = async () => {
    setExportError(null);

    if (!videoFile) {
      onNotify(
        'Upload your local video file first',
        'Select or re-link your MP4/MOV recording in Stage 2 (Video) before exporting MP4.',
        'warning'
      );
      onNavigateStage('video');
      return;
    }

    if (stats.exportClips.length === 0) {
      onNotify(
        'No segments selected for export',
        'Mark at least one segment as Keep in the Editing Workspace before exporting.',
        'warning'
      );
      return;
    }

    setIsExportingMp4(true);
    setExportProgress({
      phase: 'loading-ffmpeg',
      percent: 4,
      message:
        useDesktopBackend && desktopReady
          ? 'Sending approved cuts to optional desktop FFmpeg engine...'
          : 'Starting in-browser FFmpeg WebAssembly engine...',
    });

    try {
      let blob: Blob;
      let fileName: string;
      let warnings: string[] = [];

      if (useDesktopBackend && desktopReady) {
        const result = await pipelineService.exportMp4WithBackend({
          videoFile,
          keepSegments: stats.exportClips.map((seg) => ({ ...seg, status: 'keep' })),
          rotation: project.videoRotation ?? 0,
          exportConfig,
        });
        blob = result.blob;
        fileName = result.fileName;
      } else {
        const result = await exportMp4InBrowser({
          videoFile,
          segments: stats.exportClips,
          rotation: project.videoRotation ?? 0,
          exportConfig,
          onProgress: (p) => setExportProgress(p),
        });
        blob = result.blob;
        fileName = result.fileName;
        warnings = result.warnings;
      }

      if (exportedMp4?.url) {
        URL.revokeObjectURL(exportedMp4.url);
      }

      const downloadUrl = URL.createObjectURL(blob);
      setExportedMp4({
        blob,
        url: downloadUrl,
        fileName,
        sizeBytes: blob.size,
        clipCount: stats.exportClips.length,
      });

      await triggerBlobDownload(blob, downloadUrl, fileName);

      onNotify(
        'MP4 export complete',
        warnings.length > 0
          ? `${fileName} downloaded. Note: ${warnings[0]}`
          : `Downloaded ${fileName} (${stats.exportClips.length} clips, ${project.videoRotation ?? 0}° rotation).`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MP4 export failed.';
      if (!msg.toLowerCase().includes('terminated')) {
        setExportError(msg);
        onNotify('Export failed', msg, 'error');
      } else {
        onNotify('Export cancelled', 'Stopped in-browser MP4 render.');
      }
    } finally {
      setIsExportingMp4(false);
      setExportProgress(null);
    }
  };

  const handleCancelExport = () => {
    cancelBrowserFFmpeg();
    setIsExportingMp4(false);
    setExportProgress(null);
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-7 sm:px-8">
      {/* Stage Header */}
      <div className="flex flex-col gap-4 border-b border-[#262A33] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#71717A]">Stage 5 of 5</p>
          <h1 className="mt-1 text-2xl font-semibold text-[#F4F4F5]">Export Final MP4 & Cut Lists</h1>
          <p className="mt-1.5 text-sm text-[#A1A1AA]">
            Render and download your edited MP4 directly inside your browser using open-source
            FFmpeg WebAssembly, or export an FFmpeg script and CMX 3600 EDL for huge 4K projects.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateStage('workspace')}
            className="rounded-lg border border-[#343946] bg-[#1A1D23] px-3.5 py-2 text-sm font-medium text-[#F4F4F5] transition-colors hover:bg-[#21252D] whitespace-nowrap shrink-0"
          >
            Back to Workspace
          </button>
          <button
            type="button"
            disabled={isExportingMp4 || stats.exportClips.length === 0}
            onClick={() => void handleDirectMp4Export()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#F4F4F5] px-4 py-2 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isExportingMp4 ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {isExportingMp4 ? 'Rendering MP4...' : 'Export MP4'}
          </button>
        </div>
      </div>

      {/* Real-time Cutdown Metrics Strip */}
      <section
        aria-label="Export cut summary"
        className="mt-6 grid grid-cols-2 gap-5 rounded-xl border border-[#262A33] bg-[#131519] px-6 py-5 sm:grid-cols-4"
      >
        <div>
          <p className="text-xs text-[#71717A]">Source Duration</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F4F4F5]">
            {formatTimecode(stats.totalSourceDuration)}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#71717A]">Edited Output</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#10B981]">
            {formatTimecode(stats.exportDuration)}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#71717A]">Time Trimmed</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F4F4F5]">
            {formatTimecode(stats.savedDuration)}{' '}
            <span className="text-xs font-normal text-[#A1A1AA]">({stats.savedPercent}%)</span>
          </p>
        </div>
        <div>
          <p className="text-xs text-[#71717A]">Clips Included</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F4F4F5]">
            {stats.exportClips.length}
            <span className="ml-1.5 text-xs font-normal text-[#71717A]">
              / {project.segments.length}
            </span>
          </p>
        </div>
      </section>

      {/* Main Export Grid */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left (5 cols): MP4 Export Settings & Browser Renderer */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          <div className="rounded-xl border border-[#262A33] bg-[#131519] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#A1A1AA]" />
              <h2 className="text-sm font-semibold text-[#F4F4F5]">MP4 Export Settings</h2>
            </div>

            <div>
              <label htmlFor="export-filename" className="block text-xs text-[#A1A1AA]">
                Output filename
              </label>
              <div className="mt-1 flex items-center rounded-lg border border-[#262A33] bg-[#0B0C0E] focus-within:border-[#38BDF8]">
                <input
                  id="export-filename"
                  type="text"
                  value={exportConfig.outputFileName}
                  onChange={(e) => onUpdateExportConfig({ outputFileName: e.target.value })}
                  className="w-full bg-transparent px-3 py-2 font-mono text-xs text-[#F4F4F5] focus:outline-none"
                />
                <span className="border-l border-[#262A33] px-3 py-2 font-mono text-xs text-[#71717A]">
                  .mp4
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="export-resolution" className="block text-xs text-[#A1A1AA]">
                  Resolution
                </label>
                <select
                  id="export-resolution"
                  value={exportConfig.resolution}
                  onChange={(e) =>
                    onUpdateExportConfig({
                      resolution: e.target.value as ExportConfig['resolution'],
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3 py-2 text-xs text-[#F4F4F5]"
                >
                  <option value="source">Match Source</option>
                  <option value="1080p">1080p (Full HD)</option>
                  <option value="4k">4K (2160p UHD)</option>
                </select>
              </div>

              <div>
                <label htmlFor="export-fps" className="block text-xs text-[#A1A1AA]">
                  Frame rate
                </label>
                <select
                  id="export-fps"
                  value={exportConfig.frameRate}
                  onChange={(e) =>
                    onUpdateExportConfig({
                      frameRate: e.target.value as ExportConfig['frameRate'],
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3 py-2 text-xs text-[#F4F4F5]"
                >
                  <option value="source">Match Source</option>
                  <option value="24">24 fps</option>
                  <option value="30">30 fps</option>
                  <option value="60">60 fps</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="export-codec" className="block text-xs text-[#A1A1AA]">
                  Video codec
                </label>
                <select
                  id="export-codec"
                  value={exportConfig.codec}
                  onChange={(e) =>
                    onUpdateExportConfig({
                      codec: e.target.value as ExportConfig['codec'],
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3 py-2 text-xs text-[#F4F4F5]"
                >
                  <option value="h264">H.264 (YouTube Standard)</option>
                  <option value="h265">H.265 / HEVC (Desktop Script)</option>
                </select>
              </div>

              <div>
                <label htmlFor="export-quality" className="block text-xs text-[#A1A1AA]">
                  Quality preset
                </label>
                <select
                  id="export-quality"
                  value={exportConfig.qualityPreset}
                  onChange={(e) =>
                    onUpdateExportConfig({
                      qualityPreset: e.target.value as ExportConfig['qualityPreset'],
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3 py-2 text-xs text-[#F4F4F5]"
                >
                  <option value="high">High Quality (Slower)</option>
                  <option value="balanced">Balanced (Recommended)</option>
                  <option value="draft">Fast Draft</option>
                </select>
              </div>
            </div>

            <div className="space-y-3 border-t border-[#262A33] pt-4">
              <div className="flex items-center justify-between rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3 py-2.5 text-xs">
                <div>
                  <span className="block font-medium text-[#F4F4F5]">Video Rotation</span>
                  <span className="text-[11px] text-[#71717A]">
                    {(project.videoRotation ?? 0) === 0
                      ? 'Original orientation'
                      : 'Applied directly during MP4 render'}
                  </span>
                </div>
                <span className="font-mono font-semibold tabular-nums text-[#38BDF8]">
                  {project.videoRotation ?? 0}°
                </span>
              </div>

              <label className="flex items-start justify-between gap-3 cursor-pointer">
                <div>
                  <span className="block text-xs font-medium text-[#F4F4F5]">
                    Normalize audio to YouTube loudness (-14 LUFS)
                  </span>
                  <span className="block text-[11px] text-[#71717A]">
                    Applies FFmpeg loudnorm filter to keep spoken voice levels consistent.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={exportConfig.normalizeAudio}
                  onChange={(e) => onUpdateExportConfig({ normalizeAudio: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded border-[#343946] bg-[#0B0C0E] accent-[#38BDF8]"
                />
              </label>

              <label className="flex items-start justify-between gap-3 cursor-pointer">
                <div>
                  <span className="block text-xs font-medium text-[#F4F4F5]">
                    Include Review segments in export
                  </span>
                  <span className="block text-[11px] text-[#71717A]">
                    Currently {stats.reviewCount} segment(s) marked Review. Leave unchecked to
                    export Keep segments only.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={exportConfig.includeReviewSegments}
                  onChange={(e) =>
                    onUpdateExportConfig({ includeReviewSegments: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 rounded border-[#343946] bg-[#0B0C0E] accent-[#38BDF8]"
                />
              </label>
            </div>

            {/* Browser FFmpeg Export Controls */}
            <div className="border-t border-[#262A33] pt-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 text-[#A1A1AA]">
                  <Cpu className="h-3.5 w-3.5 text-[#38BDF8]" />
                  Export Engine:{' '}
                  <span className="font-medium text-[#F4F4F5]">
                    {useDesktopBackend && desktopReady
                      ? 'Local Desktop FFmpeg'
                      : 'In-Browser FFmpeg (Free)'}
                  </span>
                </span>
                {desktopReady ? (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[#10B981] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useDesktopBackend}
                      onChange={(e) => setUseDesktopBackend(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#10B981]"
                    />
                    Desktop Mode
                  </label>
                ) : null}
              </div>

              {isFileLarge && !(useDesktopBackend && desktopReady) ? (
                <div className="flex items-start gap-2 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2.5 text-[11px] leading-relaxed text-[#FDE68A]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#F59E0B]" />
                  <span>
                    {isFileTooLargeForWasm
                      ? `This video is ${formatFileSize(videoFile!.size)}, which exceeds browser WebAssembly RAM (~1.2 GB). Download the FFmpeg Script (.sh) or EDL on the right for desktop rendering.`
                      : `Large recording (${formatFileSize(videoFile!.size)}). In-browser MP4 encoding may be slow or approach browser tab memory limits—for fastest results on multi-GB files, you can also download the FFmpeg Script (.sh) on the right.`}
                  </span>
                </div>
              ) : null}

              <button
                type="button"
                disabled={
                  isExportingMp4 ||
                  stats.exportClips.length === 0 ||
                  (isFileTooLargeForWasm && !(useDesktopBackend && desktopReady))
                }
                onClick={() => void handleDirectMp4Export()}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#38BDF8]/60 bg-[#38BDF8]/15 px-4 py-2.5 text-sm font-semibold text-[#F4F4F5] transition-colors hover:bg-[#38BDF8]/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isExportingMp4 ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#38BDF8]" />
                ) : (
                  <PlayCircle className="h-4 w-4 text-[#38BDF8]" />
                )}
                {isExportingMp4
                  ? `Rendering MP4 (${exportProgress?.percent ?? 0}%)...`
                  : videoFile
                  ? `Export MP4 in Browser (${stats.exportClips.length} Clips)`
                  : 'Attach Local Video to Export MP4'}
              </button>

              {isExportingMp4 && exportProgress ? (
                <div className="rounded-lg border border-[#262A33] bg-[#0B0C0E] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-[#A1A1AA] truncate">{exportProgress.message}</span>
                    <span className="font-mono font-semibold tabular-nums text-[#38BDF8] shrink-0">
                      {exportProgress.percent}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1A1D23]">
                    <div
                      className="h-full rounded-full bg-[#38BDF8] transition-all duration-300"
                      style={{
                        width: `${Math.max(4, Math.min(100, exportProgress.percent))}%`,
                      }}
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleCancelExport}
                      className="text-[11px] font-medium text-[#A1A1AA] hover:text-[#F4F4F5]"
                    >
                      Cancel Render
                    </button>
                  </div>
                </div>
              ) : null}

              {exportError ? <p className="text-xs text-[#FDA4AF]">{exportError}</p> : null}

              <p className="flex items-start gap-2 text-[11px] leading-relaxed text-[#71717A]">
                <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#A1A1AA]" />
                <span>
                  100% local processing in your browser—your video is never uploaded to any server.
                  No Python or CMD setup required.
                </span>
              </p>
            </div>
          </div>

          {/* Rendered MP4 Instant Preview Card */}
          {exportedMp4 ? (
            <div className="rounded-xl border border-[#10B981]/40 bg-[#131519] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#10B981]">Exported MP4 Ready</p>
                  <p className="truncate font-mono text-[11px] text-[#A1A1AA]">
                    {exportedMp4.fileName} · {formatFileSize(exportedMp4.sizeBytes)} ·{' '}
                    {exportedMp4.clipCount} clips
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void triggerBlobDownload(
                      exportedMp4.blob,
                      exportedMp4.url,
                      exportedMp4.fileName
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#10B981] px-3 py-1.5 text-xs font-semibold text-[#0B0C0E] transition-colors hover:bg-[#34D399] whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  Save MP4
                </button>
              </div>
              <video
                src={exportedMp4.url}
                controls
                playsInline
                className="aspect-video w-full rounded-lg bg-black object-contain"
              />
            </div>
          ) : null}
        </div>

        {/* Right (7 cols): Live Generated Deliverables (Fallback for huge 4K files & NLEs) */}
        <div className="lg:col-span-7 flex flex-col rounded-xl border border-[#262A33] bg-[#131519] overflow-hidden">
          {/* Deliverable Tabs + Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A33] px-4 py-3">
            <div
              role="tablist"
              aria-label="Export output format"
              className="inline-flex items-center rounded-lg border border-[#262A33] bg-[#0B0C0E] p-1"
            >
              {(
                [
                  { id: 'ffmpeg', label: 'FFmpeg Script (.sh)' },
                  { id: 'edl', label: 'CMX 3600 EDL (.edl)' },
                  { id: 'json', label: 'Project Cut Spec (.json)' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === tab.id
                      ? 'bg-[#21252D] text-[#F4F4F5]'
                      : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3 py-1.5 text-xs font-medium text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5] whitespace-nowrap shrink-0"
              >
                {copiedTab === activeTab ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#10B981]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownloadActive}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-3 py-1.5 text-xs font-semibold text-[#0B0C0E] transition-colors hover:bg-white whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </button>
            </div>
          </div>

          {/* Contextual Hint */}
          <div className="flex items-center gap-2 border-b border-[#262A33] bg-[#0F1115] px-4 py-2.5 text-xs text-[#A1A1AA]">
            {activeTab === 'ffmpeg' ? (
              <>
                <FileCode2 className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
                <span>
                  Optional desktop fallback for multi-GB 4K recordings: run this script locally in
                  the folder containing{' '}
                  <span className="font-mono text-[#F4F4F5]">
                    {project.videoMeta?.fileName || 'raw_recording.mp4'}
                  </span>
                  .
                </span>
              </>
            ) : activeTab === 'edl' ? (
              <>
                <Film className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
                <span>
                  Import directly into DaVinci Resolve, Adobe Premiere Pro, or Final Cut Pro to
                  apply your approved cuts non-destructively.
                </span>
              </>
            ) : (
              <>
                <FileCode2 className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
                <span>
                  Structured JSON manifest containing your script, settings, rotation, and cut
                  timestamps for archival or automation.
                </span>
              </>
            )}
          </div>

          {/* Code Output Block */}
          <pre className="flex-1 max-h-[460px] overflow-auto bg-[#0B0C0E] p-4 font-mono text-xs leading-6 text-[#D4D4D8]">
            <code>{activeOutputText}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
