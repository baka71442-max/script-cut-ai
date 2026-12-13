import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Cpu,
  Edit3,
  FileText,
  Film,
  GripVertical,
  Info,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { analyzeSegmentsAgainstScriptInBrowser } from '../services/browserScriptMatcher';
import {
  BROWSER_WHISPER_MODELS,
  type BrowserAnalysisProgress,
  type WhisperModelId,
} from '../services/browserTranscriptionService';
import type { BackendHealthState } from '../services/pipelineService';
import type {
  CutStatus,
  Project,
  ProjectStage,
  TranscriptSegment,
  VideoRotationDegrees,
} from '../types/project';
import { computeCutStats } from '../utils/exportGenerators';
import {
  analyzeScript,
  formatRelativeDate,
  formatTimecode,
  parseTimecodeInput,
} from '../utils/formatters';
import { parseSrtOrVtt } from '../utils/subtitleParser';
import { CutTimelineBar } from './CutTimelineBar';
import { RotatableMediaViewport } from './RotatableMediaViewport';

interface WorkspaceStageProps {
  project: Project;
  videoUrl: string | null;
  videoFile: File | null;
  backendHealth: BackendHealthState;
  onRefreshBackend: () => void;
  isAnalyzing: boolean;
  analysisProgress: BrowserAnalysisProgress | null;
  analyzeError: string | null;
  selectedModelId: WhisperModelId;
  onSelectModelId: (modelId: WhisperModelId) => void;
  onStartAnalysis: (options?: { useDesktopBackend?: boolean }) => void;
  onCancelAnalysis: () => void;
  onClearAnalyzeError: () => void;
  onUpdateScript: (content: string, fileName?: string | null) => void;
  onUpdateVideoRotation: (rotation: VideoRotationDegrees) => void;
  onAddSegment: (segment: Omit<TranscriptSegment, 'id'>) => void;
  onUpdateSegment: (segmentId: string, patch: Partial<TranscriptSegment>) => void;
  onDeleteSegment: (segmentId: string) => void;
  onSplitSegment: (segmentId: string, splitTime: number) => boolean;
  onBulkUpdateStatus: (from: CutStatus, to: CutStatus) => void;
  onImportSegments: (segments: TranscriptSegment[], mode?: 'replace' | 'append') => void;
  onNavigateStage: (stage: ProjectStage) => void;
  onNotify: (
    title: string,
    description?: string,
    variant?: 'default' | 'success' | 'warning' | 'error'
  ) => void;
}

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

const ANALYSIS_STEPS: Array<{
  id: BrowserAnalysisProgress['phase'];
  label: string;
}> = [
  { id: 'decoding-audio', label: '1. Extract Audio' },
  { id: 'loading-model', label: '2. Load Whisper' },
  { id: 'transcribing', label: '3. Transcribe' },
  { id: 'matching-script', label: '4. Match Script' },
];

export function WorkspaceStage({
  project,
  videoUrl,
  videoFile,
  backendHealth,
  isAnalyzing,
  analysisProgress,
  analyzeError,
  selectedModelId,
  onSelectModelId,
  onStartAnalysis,
  onCancelAnalysis,
  onClearAnalyzeError,
  onUpdateScript,
  onUpdateVideoRotation,
  onAddSegment,
  onUpdateSegment,
  onDeleteSegment,
  onSplitSegment,
  onBulkUpdateStatus,
  onImportSegments,
  onNavigateStage,
  onNotify,
}: WorkspaceStageProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const segmentRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const subtitleInputRef = useRef<HTMLInputElement>(null);
  const workspaceScriptInputRef = useRef<HTMLInputElement>(null);
  const workspaceScriptTextareaRef = useRef<HTMLTextAreaElement>(null);

  // Adjustable desktop split width (% allocated to Video Preview on the left)
  const [videoPanePercent, setVideoPanePercent] = useState<number>(56);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [isScriptDrawerOpen, setIsScriptDrawerOpen] = useState(false);
  const [isScriptEditing, setIsScriptEditing] = useState(true);
  const [useDesktopBackend, setUseDesktopBackend] = useState(false);

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isMuted, setIsMuted] = useState(false);
  const [skipRemovedPreview, setSkipRemovedPreview] = useState(true);
  const [demoImageFailed, setDemoImageFailed] = useState(false);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);

  // Transcript filters
  const [statusFilter, setStatusFilter] = useState<'all' | CutStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Manual In / Out segment composer
  const [markIn, setMarkIn] = useState<number | null>(null);
  const [markOut, setMarkOut] = useState<number | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newStartInput, setNewStartInput] = useState('00:00.0');
  const [newEndInput, setNewEndInput] = useState('00:05.0');
  const [newText, setNewText] = useState('');
  const [newStatus, setNewStatus] = useState<CutStatus>('keep');
  const [newReason, setNewReason] = useState('');
  const [newFormError, setNewFormError] = useState<string | null>(null);

  // Inline segment editor state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editText, setEditText] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const rotation: VideoRotationDegrees = project.videoRotation ?? 0;

  const cutStats = useMemo(() => computeCutStats(project), [project]);
  const scriptStats = useMemo(() => analyzeScript(project.script.content), [project.script.content]);

  const sortedSegments = useMemo(
    () => [...project.segments].sort((a, b) => a.startTime - b.startTime),
    [project.segments]
  );

  const totalDuration = useMemo(() => {
    const metaDur = project.videoMeta?.durationSeconds ?? 0;
    const maxSegEnd =
      sortedSegments.length > 0 ? Math.max(...sortedSegments.map((s) => s.endTime)) : 0;
    return Math.max(metaDur, maxSegEnd, 60);
  }, [project.videoMeta?.durationSeconds, sortedSegments]);

  const isDemoPlaybackMode = !videoUrl && Boolean(project.videoMeta?.isDemoSample);

  const activeSegment = useMemo(() => {
    return (
      sortedSegments.find(
        (seg) => currentTime >= seg.startTime && currentTime < seg.endTime
      ) ?? null
    );
  }, [sortedSegments, currentTime]);

  const filteredSegments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedSegments.filter((seg) => {
      if (statusFilter !== 'all' && seg.status !== statusFilter) return false;
      if (!q) return true;
      return (
        seg.text.toLowerCase().includes(q) ||
        (seg.reason?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [sortedSegments, statusFilter, searchQuery]);

  // Adjustable split drag handlers
  useEffect(() => {
    if (!isDraggingSplit) return;

    const handlePointerMove = (e: PointerEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      setVideoPanePercent(Math.max(38, Math.min(70, Math.round(pct))));
    };

    const handlePointerUp = () => {
      setIsDraggingSplit(false);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [isDraggingSplit]);

  // Auto-scroll active playing sentence gently into view inside the Live Transcript panel
  useEffect(() => {
    if (!isPlaying || !activeSegment) return;
    const node = segmentRefs.current[activeSegment.id];
    if (node) {
      node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [isPlaying, activeSegment?.id]);

  // Helper to find the next valid timestamp when "Skip Removed" is active
  const findNextKeptTimestamp = useCallback(
    (time: number): number | null => {
      const removedSeg = sortedSegments.find(
        (seg) => seg.status === 'remove' && time >= seg.startTime && time < seg.endTime - 0.08
      );
      if (!removedSeg) return null;

      let jumpTarget = removedSeg.endTime;
      for (const seg of sortedSegments) {
        if (
          seg.status === 'remove' &&
          jumpTarget >= seg.startTime - 0.05 &&
          jumpTarget < seg.endTime
        ) {
          jumpTarget = seg.endTime;
        }
      }
      return jumpTarget;
    },
    [sortedSegments]
  );

  const seekTo = useCallback(
    (targetTime: number) => {
      const clamped = Math.max(0, Math.min(totalDuration, Number(targetTime.toFixed(2))));
      setCurrentTime(clamped);
      if (videoRef.current) {
        videoRef.current.currentTime = clamped;
      }
    },
    [totalDuration]
  );

  const handleSelectAndSeekSegment = useCallback(
    (seg: TranscriptSegment, scrollIntoTranscript = false) => {
      setSelectedSegmentId(seg.id);
      seekTo(seg.startTime);
      if (scrollIntoTranscript) {
        const node = segmentRefs.current[seg.id];
        if (node) {
          node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }
    },
    [seekTo]
  );

  // Video Rotation handlers
  const handleRotateLeft = () => {
    const next = (((rotation - 90) + 360) % 360) as VideoRotationDegrees;
    onUpdateVideoRotation(next);
    onNotify('Video rotated left', `Preview and FFmpeg export set to ${next}°.`, 'default');
  };

  const handleRotateRight = () => {
    const next = ((rotation + 90) % 360) as VideoRotationDegrees;
    onUpdateVideoRotation(next);
    onNotify('Video rotated right', `Preview and FFmpeg export set to ${next}°.`, 'default');
  };

  const handleResetRotation = () => {
    if (rotation === 0) return;
    onUpdateVideoRotation(0);
    onNotify('Rotation reset', 'Restored video orientation to 0°.', 'default');
  };

  // Sync HTML5 video playbackRate and muted state
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
      videoRef.current.muted = isMuted;
    }
  }, [playbackRate, isMuted, videoUrl]);

  // Reset transient playback state when switching projects
  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setMarkIn(null);
    setMarkOut(null);
    setSelectedSegmentId(null);
    setEditingId(null);
    setShowAddForm(false);
  }, [project.id]);

  // Simulated playhead loop for the clearly labeled Demo Project when no custom local video is loaded
  useEffect(() => {
    if (!isDemoPlaybackMode || !isPlaying) return;

    let lastTick = performance.now();
    let rafId = 0;

    const step = (now: number) => {
      const dt = ((now - lastTick) / 1000) * playbackRate;
      lastTick = now;

      setCurrentTime((prev) => {
        let next = prev + dt;
        if (skipRemovedPreview) {
          const skipTarget = findNextKeptTimestamp(next);
          if (skipTarget !== null) {
            next = skipTarget;
          }
        }
        if (next >= totalDuration) {
          setIsPlaying(false);
          return totalDuration;
        }
        return next;
      });

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [
    isDemoPlaybackMode,
    isPlaying,
    playbackRate,
    skipRemovedPreview,
    findNextKeptTimestamp,
    totalDuration,
  ]);

  const togglePlayPause = () => {
    if (videoRef.current && videoUrl) {
      if (videoRef.current.paused) {
        if (skipRemovedPreview) {
          const skipTarget = findNextKeptTimestamp(videoRef.current.currentTime);
          if (skipTarget !== null && skipTarget < totalDuration) {
            videoRef.current.currentTime = skipTarget;
            setCurrentTime(skipTarget);
          }
        }
        void videoRef.current.play();
        setIsPlaying(true);
      } else {
        videoRef.current.pause();
        setIsPlaying(false);
      }
      return;
    }

    if (isDemoPlaybackMode) {
      if (!isPlaying && currentTime >= totalDuration - 0.1) {
        setCurrentTime(0);
      }
      setIsPlaying((prev) => !prev);
      return;
    }

    onNotify(
      'No local video attached',
      'Load an MP4 or MOV file in the Video tab to preview footage here.',
      'warning'
    );
  };

  const handleVideoTimeUpdate = () => {
    const vid = videoRef.current;
    if (!vid) return;
    let time = vid.currentTime;

    if (skipRemovedPreview && !vid.paused) {
      const skipTarget = findNextKeptTimestamp(time);
      if (skipTarget !== null) {
        if (skipTarget >= totalDuration - 0.05) {
          vid.pause();
          setIsPlaying(false);
          vid.currentTime = totalDuration;
          setCurrentTime(totalDuration);
          return;
        }
        vid.currentTime = skipTarget;
        time = skipTarget;
      }
    }
    setCurrentTime(time);
  };

  const handleSetIn = () => {
    const rounded = Number(currentTime.toFixed(1));
    setMarkIn(rounded);
    setNewStartInput(formatTimecode(rounded, true));
    if (markOut === null || markOut <= rounded) {
      const suggestedOut = Math.min(totalDuration, Number((rounded + 5).toFixed(1)));
      setMarkOut(suggestedOut);
      setNewEndInput(formatTimecode(suggestedOut, true));
    }
    setShowAddForm(true);
  };

  const handleSetOut = () => {
    const rounded = Number(currentTime.toFixed(1));
    setMarkOut(rounded);
    setNewEndInput(formatTimecode(rounded, true));
    if (markIn === null || markIn >= rounded) {
      const suggestedIn = Math.max(0, Number((rounded - 5).toFixed(1)));
      setMarkIn(suggestedIn);
      setNewStartInput(formatTimecode(suggestedIn, true));
    }
    setShowAddForm(true);
  };

  const handleCreateSegment = (e: React.FormEvent) => {
    e.preventDefault();
    setNewFormError(null);

    const parsedStart = parseTimecodeInput(newStartInput);
    const parsedEnd = parseTimecodeInput(newEndInput);

    if (parsedStart === null || parsedEnd === null) {
      setNewFormError('Enter valid timestamps (e.g. 00:12.5 or 12.5).');
      return;
    }
    if (parsedEnd <= parsedStart) {
      setNewFormError('End time must be greater than start time.');
      return;
    }
    if (!newText.trim()) {
      setNewFormError('Enter spoken dialogue or a note for this segment.');
      return;
    }

    onAddSegment({
      startTime: Number(parsedStart.toFixed(2)),
      endTime: Number(parsedEnd.toFixed(2)),
      text: newText.trim(),
      status: newStatus,
      reason: newReason.trim() || undefined,
      scriptLineIndex: null,
      source: 'manual',
    });

    setNewText('');
    setNewReason('');
    setMarkIn(null);
    setMarkOut(null);
    setShowAddForm(false);
    onNotify(
      'Segment added',
      `${formatTimecode(parsedStart, true)} – ${formatTimecode(parsedEnd, true)}`,
      'success'
    );
  };

  const startEditingSegment = (seg: TranscriptSegment) => {
    setEditingId(seg.id);
    setEditStart(formatTimecode(seg.startTime, true));
    setEditEnd(formatTimecode(seg.endTime, true));
    setEditText(seg.text);
    setEditReason(seg.reason || '');
    setEditError(null);
  };

  const saveEditingSegment = (segmentId: string) => {
    const parsedStart = parseTimecodeInput(editStart);
    const parsedEnd = parseTimecodeInput(editEnd);
    if (parsedStart === null || parsedEnd === null) {
      setEditError('Invalid timecode format. Use MM:SS.s or seconds.');
      return;
    }
    if (parsedEnd <= parsedStart) {
      setEditError('End time must be after start time.');
      return;
    }
    if (!editText.trim()) {
      setEditError('Transcript text cannot be empty.');
      return;
    }

    onUpdateSegment(segmentId, {
      startTime: Number(parsedStart.toFixed(2)),
      endTime: Number(parsedEnd.toFixed(2)),
      text: editText.trim(),
      reason: editReason.trim() || undefined,
    });
    setEditingId(null);
    setEditError(null);
    onNotify('Transcript segment updated', undefined, 'success');
  };

  const handleAnalyzeVideo = () => {
    onStartAnalysis({ useDesktopBackend });
  };

  const handleCancelAnalysis = () => {
    onCancelAnalysis();
  };

  const handleRematchScript = () => {
    if (project.segments.length === 0) {
      onNotify(
        'No transcript segments yet',
        'Run Analyze Video or import an SRT/VTT transcript first.',
        'warning'
      );
      return;
    }

    const matched = analyzeSegmentsAgainstScriptInBrowser(
      project.segments,
      project.script.content,
      project.settings,
      project.videoMeta?.durationSeconds
    );
    onImportSegments(matched, 'replace');

    const keepCount = matched.filter((s) => s.status === 'keep').length;
    const reviewCount = matched.filter((s) => s.status === 'review').length;
    const removeCount = matched.filter((s) => s.status === 'remove').length;

    onNotify(
      'Script comparison updated',
      `Suggested ${keepCount} Keep, ${reviewCount} Review, and ${removeCount} Remove segments.`,
      'success'
    );
  };

  const handleSubtitleFileImport = (file: File | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.srt') && !lower.endsWith('.vtt')) {
      onNotify(
        'Unsupported subtitle format',
        'Please select a standard .srt or .vtt caption file.',
        'error'
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const rawText = typeof reader.result === 'string' ? reader.result : '';
      const { segments, error } = parseSrtOrVtt(rawText, file.name);
      if (error || segments.length === 0) {
        onNotify('Could not import subtitles', error || 'No timed captions found.', 'error');
        return;
      }

      const finalSegments = project.script.content.trim()
        ? analyzeSegmentsAgainstScriptInBrowser(
            segments,
            project.script.content,
            project.settings,
            project.videoMeta?.durationSeconds
          )
        : segments;

      onImportSegments(finalSegments, 'replace');
      onNotify(
        'Transcript imported',
        project.script.content.trim()
          ? `Loaded ${finalSegments.length} segments from ${file.name} and matched against your script.`
          : `Loaded ${finalSegments.length} timestamped segments from ${file.name}.`,
        'success'
      );
    };
    reader.onerror = () => {
      onNotify('Read error', 'Could not read the selected subtitle file.', 'error');
    };
    reader.readAsText(file);
  };

  const handleWorkspacePasteScript = async () => {
    setIsScriptDrawerOpen(true);
    setIsScriptEditing(true);
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
        throw new Error('Clipboard unavailable');
      }
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        onNotify(
          'Clipboard is empty',
          'Copy your script first, or press Ctrl/Cmd + V inside the script box.',
          'warning'
        );
        window.setTimeout(() => workspaceScriptTextareaRef.current?.focus(), 30);
        return;
      }
      const next = project.script.content.trim()
        ? `${project.script.content.trimEnd()}\n\n${clipText}`
        : clipText;
      onUpdateScript(next);
      onNotify('Script pasted & saved', 'Saved locally to this project.', 'success');
      window.setTimeout(() => workspaceScriptTextareaRef.current?.focus(), 30);
    } catch {
      window.setTimeout(() => workspaceScriptTextareaRef.current?.focus(), 30);
      onNotify('Ready to paste', 'Press Ctrl+V (or Cmd+V) in the script editor below.');
    }
  };

  const handleWorkspaceTxtUpload = (file: File | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.txt') && file.type !== 'text/plain') {
      onNotify('Invalid script file', 'Please choose a plain text (.txt) file.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      onUpdateScript(text, file.name);
      setIsScriptDrawerOpen(true);
      setIsScriptEditing(true);
      onNotify('Script imported', `${file.name} saved to project.`, 'success');
    };
    reader.readAsText(file);
  };

  const canSplitActiveSegment = Boolean(
    activeSegment &&
      currentTime > activeSegment.startTime + 0.3 &&
      currentTime < activeSegment.endTime - 0.3
  );

  return (
    <div className="mx-auto w-full max-w-[1440px] px-5 py-6 sm:px-8">
      {/* Compact Workspace Top Bar */}
      <div className="flex flex-col gap-4 border-b border-[#262A33] pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-xs font-medium text-[#71717A]">Stage 4 of 5 · Editing Workspace</p>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold text-[#F4F4F5] sm:text-2xl">
              Review & Edit Cut Timeline
            </h1>
            <span className="font-mono text-xs tabular-nums text-[#A1A1AA]">
              Raw {formatTimecode(cutStats.totalSourceDuration)} → Edited{' '}
              <span className="font-medium text-[#10B981]">
                {formatTimecode(cutStats.exportDuration)}
              </span>{' '}
              ({cutStats.savedPercent}% trimmed)
              {rotation !== 0 ? ` · Rotated ${rotation}°` : ''}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Open-Source In-Browser Whisper Model Selector */}
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#262A33] bg-[#131519] px-2.5 py-1.5 text-xs">
            <Cpu className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
            <label htmlFor="whisper-model-select" className="sr-only">
              Whisper model
            </label>
            <select
              id="whisper-model-select"
              value={selectedModelId}
              disabled={isAnalyzing}
              onChange={(e) => onSelectModelId(e.target.value as WhisperModelId)}
              className="bg-transparent text-xs text-[#F4F4F5] focus:outline-none cursor-pointer disabled:opacity-50"
            >
              {BROWSER_WHISPER_MODELS.map((model) => (
                <option key={model.id} value={model.id} className="bg-[#131519] text-[#F4F4F5]">
                  {model.label}
                </option>
              ))}
            </select>
          </div>

          {backendHealth.status === 'connected' && backendHealth.ffmpegAvailable ? (
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#262A33] bg-[#131519] px-2.5 py-1.5 text-xs text-[#A1A1AA] cursor-pointer">
              <input
                type="checkbox"
                checked={useDesktopBackend}
                onChange={(e) => setUseDesktopBackend(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[#10B981]"
              />
              <span className="text-[#10B981] font-medium">Use Desktop Engine</span>
            </label>
          ) : null}

          <button
            type="button"
            onClick={() => setIsScriptDrawerOpen((prev) => !prev)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              isScriptDrawerOpen
                ? 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#F4F4F5]'
                : 'border-[#343946] bg-[#1A1D23] text-[#A1A1AA] hover:bg-[#21252D] hover:text-[#F4F4F5]'
            }`}
          >
            <FileText className="h-3.5 w-3.5 text-[#38BDF8]" />
            Project Script ({scriptStats.wordCount}w)
          </button>

          <button
            type="button"
            disabled={isAnalyzing}
            onClick={handleAnalyzeVideo}
            title={
              videoFile
                ? 'Transcribe audio locally in your browser with open-source Whisper and match against your pasted script'
                : 'Upload an MP4 or MOV video in Stage 2 (Video) to transcribe and analyze'
            }
            className="inline-flex items-center gap-2 rounded-lg border border-[#38BDF8]/60 bg-[#38BDF8]/15 px-3.5 py-2 text-xs font-semibold text-[#F4F4F5] transition-colors hover:bg-[#38BDF8]/25 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {isAnalyzing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 text-[#38BDF8]" />
            )}
            {isAnalyzing ? 'Analyzing in Browser...' : 'Analyze Video'}
          </button>

          <button
            type="button"
            onClick={() => onNavigateStage('export')}
            className="inline-flex items-center gap-2 rounded-lg bg-[#F4F4F5] px-4 py-2 text-xs font-semibold text-[#0B0C0E] transition-colors hover:bg-white whitespace-nowrap shrink-0"
          >
            Next: Export MP4
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Live 4-Step In-Browser Whisper Transcription Progress Panel */}
      {isAnalyzing && analysisProgress ? (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 rounded-xl border border-[#38BDF8]/40 bg-[#131519] px-4 py-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Loader2 className="h-4 w-4 animate-spin text-[#38BDF8] shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#F4F4F5] truncate">
                  {analysisProgress.message}
                </p>
                {analysisProgress.detail ? (
                  <p className="text-[11px] text-[#A1A1AA] truncate">{analysisProgress.detail}</p>
                ) : null}
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <span className="font-mono text-xs font-semibold tabular-nums text-[#38BDF8]">
                {analysisProgress.percent}%
              </span>
              <button
                type="button"
                onClick={handleCancelAnalysis}
                className="rounded-md border border-[#343946] bg-[#1A1D23] px-2.5 py-1 text-[11px] font-medium text-[#A1A1AA] transition-colors hover:bg-[#21252D] hover:text-[#F4F4F5]"
              >
                Cancel
              </button>
            </div>
          </div>

          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0B0C0E]">
            <div
              className="h-full rounded-full bg-[#38BDF8] transition-all duration-300"
              style={{ width: `${Math.max(4, Math.min(100, analysisProgress.percent))}%` }}
            />
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-[11px]">
            {ANALYSIS_STEPS.map((step, idx) => {
              const currentIdx = ANALYSIS_STEPS.findIndex((s) => s.id === analysisProgress.phase);
              const isDone = idx < currentIdx;
              const isCurrent = idx === currentIdx;
              return (
                <div
                  key={step.id}
                  className={`flex items-center gap-1.5 ${
                    isCurrent
                      ? 'font-semibold text-[#38BDF8]'
                      : isDone
                      ? 'text-[#10B981]'
                      : 'text-[#71717A]'
                  }`}
                >
                  {isDone ? <Check className="h-3 w-3 shrink-0" /> : null}
                  <span>{step.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Prominent Error Diagnostic Box with Retry */}
      {!isAnalyzing && analyzeError ? (
        <div
          role="alert"
          className="mt-4 flex flex-col gap-3 rounded-xl border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="text-xs leading-relaxed text-[#FDA4AF]">
            <p className="font-semibold text-[#F4F4F5]">Transcription could not complete</p>
            <p className="mt-0.5">{analyzeError}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleAnalyzeVideo}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-3 py-1.5 text-xs font-semibold text-[#0B0C0E] hover:bg-white whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Analysis
            </button>
            <button
              type="button"
              onClick={onClearAnalyzeError}
              aria-label="Dismiss error"
              className="rounded-md p-1 text-[#FDA4AF] hover:bg-[#F43F5E]/20"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {/* TOP ADJUSTABLE SPLIT: Left Video Preview | Drag Handle | Right Live Transcript Panel */}
      <div
        ref={splitContainerRef}
        className={`mt-6 flex flex-col gap-4 lg:flex-row lg:items-stretch lg:gap-0 ${
          isDraggingSplit ? 'select-none' : ''
        }`}
      >
        {/* LEFT PANE: Video Preview + Rotation + Transport */}
        <section
          aria-label="Video preview monitor"
          style={{ ['--video-pane-basis' as string]: `${videoPanePercent}%` }}
          className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-[#262A33] bg-[#131519] lg:w-[var(--video-pane-basis)] lg:shrink-0"
        >
          {/* Video Monitor Header & Rotation Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262A33] px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-[#F4F4F5]">Video Preview</span>
              <span aria-hidden="true" className="text-[#71717A]">
                ·
              </span>
              <span className="font-mono tabular-nums text-[#A1A1AA]">
                Orientation {rotation}°
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleRotateLeft}
                title="Rotate video left 90 degrees"
                className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#1A1D23] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5 text-[#A1A1AA]" />
                Rotate Left 90°
              </button>
              <button
                type="button"
                onClick={handleRotateRight}
                title="Rotate video right 90 degrees"
                className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#1A1D23] whitespace-nowrap shrink-0"
              >
                <RotateCw className="h-3.5 w-3.5 text-[#A1A1AA]" />
                Rotate Right 90°
              </button>
              <button
                type="button"
                onClick={handleResetRotation}
                disabled={rotation === 0}
                title="Reset rotation to 0 degrees"
                className="inline-flex items-center gap-1 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-xs font-medium text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Undo2 className="h-3.5 w-3.5" />
                Reset Rotation
              </button>
            </div>
          </div>

          {/* Non-Cropping Rotatable Video Viewport */}
          <div className="relative aspect-video w-full bg-black lg:min-h-[340px] lg:flex-1">
            {videoUrl ? (
              <RotatableMediaViewport rotation={rotation} className="h-full w-full">
                <video
                  ref={videoRef}
                  src={videoUrl}
                  playsInline
                  onTimeUpdate={handleVideoTimeUpdate}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onClick={togglePlayPause}
                  className="h-full w-full cursor-pointer object-contain"
                />
              </RotatableMediaViewport>
            ) : isDemoPlaybackMode ? (
              <div onClick={togglePlayPause} className="relative h-full w-full cursor-pointer">
                <RotatableMediaViewport rotation={rotation} className="h-full w-full">
                  {project.videoMeta?.demoPreviewImage && !demoImageFailed ? (
                    <img
                      src={project.videoMeta.demoPreviewImage}
                      alt="Demo creator talking-head studio frame"
                      referrerPolicy="no-referrer"
                      onError={() => setDemoImageFailed(true)}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-[#131519]">
                      <Film className="h-10 w-10 text-[#71717A]" />
                    </div>
                  )}
                </RotatableMediaViewport>

                {/* Upright Demo Preview Notice & Active Caption Scrim */}
                <div className="pointer-events-none absolute left-4 top-3 rounded-md bg-black/75 px-2.5 py-1 text-[11px] font-medium text-[#A1A1AA] backdrop-blur-xs">
                  Demo Preview · Upload your own MP4/MOV in Video stage
                </div>

                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-5 pb-4 pt-12">
                  {activeSegment ? (
                    <div>
                      <p className="text-[11px] font-medium">
                        <span
                          className={
                            activeSegment.status === 'keep'
                              ? 'text-[#10B981]'
                              : activeSegment.status === 'review'
                              ? 'text-[#F59E0B]'
                              : 'text-[#F43F5E]'
                          }
                        >
                          {activeSegment.status === 'keep'
                            ? 'KEEP'
                            : activeSegment.status === 'review'
                            ? 'REVIEW'
                            : 'REMOVE'}
                        </span>
                        <span className="mx-2 text-[#71717A]">·</span>
                        <span className="font-mono tabular-nums text-[#A1A1AA]">
                          {formatTimecode(activeSegment.startTime, true)} –{' '}
                          {formatTimecode(activeSegment.endTime, true)}
                        </span>
                      </p>
                      <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-[#F4F4F5]">
                        {activeSegment.text}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-[#A1A1AA]">
                      Press Play or click any sentence in the Live Transcript panel to preview.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
                <Film className="h-8 w-8 text-[#71717A]" />
                <p className="mt-3 text-sm font-medium text-[#F4F4F5]">
                  {project.videoMeta
                    ? `Re-link "${project.videoMeta.fileName}" to enable playback`
                    : 'No local video loaded yet'}
                </p>
                <p className="mt-1 max-w-sm text-xs text-[#A1A1AA]">
                  Load a local MP4 or MOV file to preview footage and test rotation here, or add
                  timestamped segments manually below.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigateStage('video')}
                  className="mt-4 rounded-lg border border-[#343946] bg-[#1A1D23] px-3.5 py-2 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#21252D] whitespace-nowrap shrink-0"
                >
                  Go to Video Upload
                </button>
              </div>
            )}
          </div>

          {/* Video Transport Controls Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#262A33] bg-[#131519] px-4 py-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => seekTo(currentTime - 5)}
                aria-label="Rewind 5 seconds"
                title="Back 5s"
                className="rounded-lg border border-[#262A33] px-2 py-1.5 font-mono text-xs text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5]"
              >
                -5s
              </button>

              <button
                type="button"
                onClick={togglePlayPause}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-3.5 py-1.5 text-xs font-semibold text-[#0B0C0E] transition-colors hover:bg-white whitespace-nowrap shrink-0"
              >
                {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {isPlaying ? 'Pause' : 'Play'}
              </button>

              <button
                type="button"
                onClick={() => seekTo(currentTime + 5)}
                aria-label="Forward 5 seconds"
                title="Forward 5s"
                className="rounded-lg border border-[#262A33] px-2 py-1.5 font-mono text-xs text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5]"
              >
                +5s
              </button>

              <span className="ml-2 font-mono text-xs tabular-nums text-[#F4F4F5]">
                {formatTimecode(currentTime, true)}
                <span className="text-[#71717A]"> / {formatTimecode(totalDuration, true)}</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={skipRemovedPreview}
                onClick={() => setSkipRemovedPreview((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  skipRemovedPreview
                    ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]'
                    : 'border-[#262A33] bg-[#0B0C0E] text-[#A1A1AA] hover:text-[#F4F4F5]'
                }`}
              >
                <Scissors className="h-3.5 w-3.5" />
                Skip Removed: {skipRemovedPreview ? 'On' : 'Off'}
              </button>

              <select
                aria-label="Playback speed"
                value={playbackRate}
                onChange={(e) => setPlaybackRate(Number(e.target.value))}
                className="rounded-lg border border-[#262A33] bg-[#0B0C0E] px-2 py-1.5 font-mono text-xs tabular-nums text-[#F4F4F5]"
              >
                {PLAYBACK_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}x
                  </option>
                ))}
              </select>

              {videoUrl ? (
                <button
                  type="button"
                  onClick={() => setIsMuted((prev) => !prev)}
                  aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                  className="rounded-lg border border-[#262A33] p-1.5 text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5]"
                >
                  {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </button>
              ) : null}
            </div>
          </div>
        </section>

        {/* ADJUSTABLE RESIZE HANDLE (Desktop Only) */}
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Resize video preview and transcript panels"
          aria-valuemin={38}
          aria-valuemax={70}
          aria-valuenow={videoPanePercent}
          title="Drag to resize panels (double-click to reset)"
          onPointerDown={(e) => {
            e.preventDefault();
            setIsDraggingSplit(true);
          }}
          onDoubleClick={() => setVideoPanePercent(56)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              setVideoPanePercent((p) => Math.max(38, p - 2));
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              setVideoPanePercent((p) => Math.min(70, p + 2));
            }
          }}
          className="hidden lg:flex w-4 shrink-0 cursor-col-resize items-center justify-center group"
        >
          <div
            className={`flex h-12 w-2.5 items-center justify-center rounded-sm transition-colors ${
              isDraggingSplit
                ? 'bg-[#38BDF8]/30 text-[#38BDF8]'
                : 'text-[#71717A] group-hover:bg-[#1A1D23] group-hover:text-[#F4F4F5]'
            }`}
          >
            <GripVertical className="h-4 w-4" />
          </div>
        </div>

        {/* RIGHT PANE: Live Transcript Panel */}
        <section
          aria-label="Live transcript panel"
          className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#262A33] bg-[#131519] lg:max-h-[540px]"
        >
          {/* Transcript Header */}
          <div className="border-b border-[#262A33] p-4 space-y-3 shrink-0">
            <input
              ref={subtitleInputRef}
              type="file"
              accept=".srt,.vtt,text/vtt,application/x-subrip"
              className="hidden"
              onChange={(e) => {
                handleSubtitleFileImport(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#F4F4F5]">Live Transcript</h2>
                <p className="text-[11px] text-[#71717A]">
                  Click any segment to seek · Synced with video and timeline
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {project.segments.length > 0 ? (
                  <button
                    type="button"
                    onClick={handleRematchScript}
                    title="Re-compare current transcript segments against your pasted script and editing settings"
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#343946] bg-[#1A1D23] px-2.5 py-1 text-[11px] font-medium text-[#F4F4F5] transition-colors hover:bg-[#21252D] whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="h-3 w-3 text-[#38BDF8]" />
                    Re-match Script
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => subtitleInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#343946] bg-[#1A1D23] px-2.5 py-1 text-[11px] font-medium text-[#F4F4F5] transition-colors hover:bg-[#21252D] whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3 w-3 text-[#38BDF8]" />
                  Import SRT/VTT
                </button>
                {cutStats.reviewCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      onBulkUpdateStatus('review', 'keep');
                      onNotify(
                        'Review clips approved',
                        `Moved ${cutStats.reviewCount} Review segment(s) to Keep.`,
                        'success'
                      );
                    }}
                    className="text-xs font-medium text-[#10B981] hover:underline whitespace-nowrap shrink-0"
                  >
                    Approve Review ({cutStats.reviewCount})
                  </button>
                ) : null}
              </div>
            </div>

            {/* Browser Engine Info & Error Bar */}
            <div className="flex items-start gap-2 rounded-lg border border-[#262A33] bg-[#0F1115] px-3 py-2 text-[11px] leading-relaxed text-[#A1A1AA]">
              <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#38BDF8]" />
              <span>
                {analyzeError ? (
                  <span className="text-[#FDA4AF]">{analyzeError}</span>
                ) : videoFile ? (
                  'Ready for 100% in-browser Whisper transcription & script matching. Click Analyze Video above (first run caches the open-source model locally), or edit segments manually.'
                ) : project.isDemo ? (
                  'Showing interactive demo sample. Upload your own MP4/MOV in Stage 2 (Video) to run real in-browser Whisper transcription and script matching.'
                ) : (
                  'Attach a local MP4 or MOV file in Stage 2 (Video) to transcribe in-browser, or import an SRT/VTT transcript file.'
                )}
              </span>
            </div>

            {/* Filter & Search Row */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div
                role="group"
                aria-label="Filter segments by cut status"
                className="inline-flex items-center rounded-lg border border-[#262A33] bg-[#0B0C0E] p-0.5"
              >
                {(
                  [
                    { id: 'all', label: 'All', count: project.segments.length },
                    { id: 'keep', label: 'Keep', count: cutStats.keepCount },
                    { id: 'review', label: 'Review', count: cutStats.reviewCount },
                    { id: 'remove', label: 'Remove', count: cutStats.removeCount },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      statusFilter === tab.id
                        ? 'bg-[#21252D] text-[#F4F4F5]'
                        : 'text-[#71717A] hover:text-[#F4F4F5]'
                    }`}
                  >
                    {tab.label}{' '}
                    <span className="font-mono text-[10px] tabular-nums opacity-75">
                      {tab.count}
                    </span>
                  </button>
                ))}
              </div>

              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search transcript..."
                  aria-label="Search transcript sentences"
                  className="w-full rounded-lg border border-[#262A33] bg-[#0B0C0E] py-1.5 pl-8 pr-3 text-xs text-[#F4F4F5] placeholder-[#71717A] focus:border-[#38BDF8]"
                />
              </div>
            </div>
          </div>

          {/* Scrollable Transcript Sentences List */}
          <div className="flex-1 overflow-y-auto divide-y divide-[#262A33] min-h-[260px]">
            {filteredSegments.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
                <Scissors className="h-7 w-7 text-[#71717A]" />
                <p className="mt-3 text-sm font-medium text-[#F4F4F5]">
                  {project.segments.length === 0
                    ? 'No transcript segments yet'
                    : 'No transcript segments match this filter'}
                </p>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#A1A1AA]">
                  {project.segments.length === 0
                    ? videoFile
                      ? 'Run in-browser Whisper to transcribe your video and compare it against your script automatically, or import SRT/VTT.'
                      : 'Upload an MP4/MOV file in Stage 2 (Video) to transcribe automatically in your browser, or import SRT/VTT.'
                    : 'Clear your search term or switch back to All segments.'}
                </p>
                {project.segments.length === 0 ? (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={isAnalyzing}
                      onClick={handleAnalyzeVideo}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-3.5 py-2 text-xs font-semibold text-[#0B0C0E] hover:bg-white disabled:opacity-60"
                    >
                      {isAnalyzing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {isAnalyzing
                        ? 'Transcribing...'
                        : videoFile
                        ? 'Transcribe & Match Script'
                        : 'Upload Video to Transcribe'}
                    </button>
                    <button
                      type="button"
                      onClick={() => subtitleInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#343946] bg-[#1A1D23] px-3.5 py-2 text-xs font-medium text-[#F4F4F5] hover:bg-[#21252D]"
                    >
                      <Upload className="h-3.5 w-3.5 text-[#38BDF8]" />
                      Import SRT/VTT
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddForm(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#343946] bg-[#1A1D23] px-3.5 py-2 text-xs font-medium text-[#F4F4F5] hover:bg-[#21252D]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Segment
                    </button>
                  </div>
                ) : null}
              </div>
            ) : (
              filteredSegments.map((seg) => {
                const isPlayingNow = activeSegment?.id === seg.id;
                const isSelected = selectedSegmentId === seg.id;
                const isEditing = editingId === seg.id;
                const canSplitHere =
                  currentTime > seg.startTime + 0.3 && currentTime < seg.endTime - 0.3;

                return (
                  <div
                    key={seg.id}
                    ref={(el) => {
                      segmentRefs.current[seg.id] = el;
                    }}
                    className={`p-3.5 transition-colors ${
                      isPlayingNow
                        ? 'bg-[#38BDF8]/10 ring-1 ring-inset ring-[#38BDF8]/40'
                        : isSelected
                        ? 'bg-[#1A1D23]'
                        : 'hover:bg-[#171A20]'
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] text-[#71717A]">Start</label>
                            <input
                              type="text"
                              value={editStart}
                              onChange={(e) => setEditStart(e.target.value)}
                              className="mt-0.5 w-full rounded-md border border-[#343946] bg-[#0B0C0E] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[#F4F4F5]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#71717A]">End</label>
                            <input
                              type="text"
                              value={editEnd}
                              onChange={(e) => setEditEnd(e.target.value)}
                              className="mt-0.5 w-full rounded-md border border-[#343946] bg-[#0B0C0E] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[#F4F4F5]"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#71717A]">
                            Transcript Sentence
                          </label>
                          <textarea
                            rows={2}
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            className="mt-0.5 w-full resize-none rounded-md border border-[#343946] bg-[#0B0C0E] px-2.5 py-1.5 text-sm text-[#F4F4F5]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#71717A]">Cut Note</label>
                          <input
                            type="text"
                            value={editReason}
                            onChange={(e) => setEditReason(e.target.value)}
                            className="mt-0.5 w-full rounded-md border border-[#343946] bg-[#0B0C0E] px-2.5 py-1.5 text-xs text-[#F4F4F5]"
                          />
                        </div>
                        {editError ? <p className="text-xs text-[#F43F5E]">{editError}</p> : null}
                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="inline-flex items-center gap-1 rounded-md border border-[#262A33] px-2.5 py-1 text-xs text-[#A1A1AA] hover:text-[#F4F4F5]"
                          >
                            <X className="h-3.5 w-3.5" />
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => saveEditingSegment(seg.id)}
                            className="inline-flex items-center gap-1 rounded-md bg-[#F4F4F5] px-2.5 py-1 text-xs font-semibold text-[#0B0C0E] hover:bg-white"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* Timestamp + Status Selector Row */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => handleSelectAndSeekSegment(seg)}
                            className="inline-flex items-center gap-2 font-mono text-xs tabular-nums text-[#A1A1AA] transition-colors hover:text-[#38BDF8]"
                            title="Seek video to this timestamp"
                          >
                            <span className={isPlayingNow ? 'font-semibold text-[#38BDF8]' : ''}>
                              {formatTimecode(seg.startTime, true)} –{' '}
                              {formatTimecode(seg.endTime, true)}
                            </span>
                            {isPlayingNow ? (
                              <span className="font-sans text-[11px] font-medium text-[#38BDF8]">
                                Playing
                              </span>
                            ) : (
                              <span className="text-[#71717A]">
                                ({Math.max(0, seg.endTime - seg.startTime).toFixed(1)}s)
                              </span>
                            )}
                          </button>

                          {/* Direct Keep / Review / Remove Selector */}
                          <div
                            role="group"
                            aria-label="Cut status"
                            className="inline-flex items-center rounded-md border border-[#262A33] bg-[#0B0C0E] p-0.5"
                          >
                            {(
                              [
                                {
                                  id: 'keep',
                                  label: 'Keep',
                                  activeClass: 'bg-[#10B981]/20 text-[#10B981]',
                                },
                                {
                                  id: 'review',
                                  label: 'Review',
                                  activeClass: 'bg-[#F59E0B]/20 text-[#F59E0B]',
                                },
                                {
                                  id: 'remove',
                                  label: 'Remove',
                                  activeClass: 'bg-[#F43F5E]/20 text-[#F43F5E]',
                                },
                              ] as const
                            ).map((option) => (
                              <button
                                key={option.id}
                                type="button"
                                onClick={() => onUpdateSegment(seg.id, { status: option.id })}
                                className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                  seg.status === option.id
                                    ? option.activeClass
                                    : 'text-[#71717A] hover:text-[#F4F4F5]'
                                }`}
                              >
                                {option.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Transcript Sentence (Whisper Word-Level Ready) */}
                        {seg.words && seg.words.length > 0 ? (
                          <p
                            className={`mt-2 text-sm leading-relaxed ${
                              seg.status === 'remove'
                                ? 'text-[#71717A] line-through decoration-[#F43F5E]/50'
                                : 'text-[#F4F4F5]'
                            }`}
                          >
                            {seg.words.map((wordObj, idx) => {
                              const isWordActive =
                                currentTime >= wordObj.startTime && currentTime < wordObj.endTime;
                              return (
                                <button
                                  key={`${seg.id}-w-${idx}`}
                                  type="button"
                                  onClick={() => {
                                    setSelectedSegmentId(seg.id);
                                    seekTo(wordObj.startTime);
                                  }}
                                  className={`mr-1 inline rounded px-0.5 transition-colors hover:bg-[#38BDF8]/20 ${
                                    isWordActive ? 'bg-[#38BDF8]/25 text-white' : ''
                                  }`}
                                >
                                  {wordObj.word}
                                </button>
                              );
                            })}
                          </p>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleSelectAndSeekSegment(seg)}
                            className={`mt-2 block w-full text-left text-sm leading-relaxed transition-colors ${
                              seg.status === 'remove'
                                ? 'text-[#71717A] line-through decoration-[#F43F5E]/50'
                                : isPlayingNow
                                ? 'text-white'
                                : 'text-[#F4F4F5]'
                            }`}
                          >
                            {seg.text}
                          </button>
                        )}

                        {/* Note + Inline Actions */}
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="truncate max-w-[62%] text-[#71717A]">
                            {seg.reason ||
                              (seg.source === 'demo'
                                ? 'Demo sample entry'
                                : seg.source === 'whisper'
                                ? 'Whisper transcript'
                                : 'Manual segment')}
                          </span>

                          <div className="flex items-center gap-1 shrink-0">
                            {canSplitHere ? (
                              <button
                                type="button"
                                onClick={() => {
                                  const ok = onSplitSegment(seg.id, currentTime);
                                  if (ok) {
                                    onNotify(
                                      'Segment split',
                                      `Split at ${formatTimecode(currentTime, true)}`,
                                      'success'
                                    );
                                  }
                                }}
                                title={`Split segment at ${formatTimecode(currentTime, true)}`}
                                className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-[#38BDF8] transition-colors hover:bg-[#38BDF8]/10 whitespace-nowrap shrink-0"
                              >
                                <Scissors className="h-3 w-3" />
                                Split here
                              </button>
                            ) : null}

                            <button
                              type="button"
                              onClick={() => startEditingSegment(seg)}
                              aria-label="Edit transcript segment"
                              title="Edit text & timestamps"
                              className="rounded p-1 text-[#71717A] transition-colors hover:bg-[#262A33] hover:text-[#F4F4F5]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteSegment(seg.id);
                                if (selectedSegmentId === seg.id) setSelectedSegmentId(null);
                                onNotify('Segment removed');
                              }}
                              aria-label="Delete segment"
                              title="Delete segment"
                              className="rounded p-1 text-[#71717A] transition-colors hover:bg-[#F43F5E]/15 hover:text-[#F43F5E]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* BOTTOM FULL-WIDTH TIMELINE & EDITING CONTROLS */}
      <div className="mt-5 flex flex-col gap-4">
        <CutTimelineBar
          segments={sortedSegments}
          totalDuration={totalDuration}
          currentTime={currentTime}
          markIn={markIn}
          markOut={markOut}
          activeSegmentId={activeSegment?.id ?? null}
          selectedSegmentId={selectedSegmentId}
          onSeek={seekTo}
          onSelectSegment={(seg) => handleSelectAndSeekSegment(seg, true)}
        />

        {/* Editing Controls Bar */}
        <div className="rounded-xl border border-[#262A33] bg-[#131519] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#F4F4F5]">Timeline Editing Controls</h2>
              <p className="mt-0.5 text-xs text-[#71717A]">
                Mark In/Out points from the playhead to add manual cuts, or split the currently
                playing segment.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSetIn}
                className="rounded-lg border border-[#343946] bg-[#1A1D23] px-3 py-1.5 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#21252D] whitespace-nowrap shrink-0"
              >
                Set In{' '}
                {markIn !== null ? (
                  <span className="ml-1 font-mono tabular-nums text-[#38BDF8]">
                    {formatTimecode(markIn, true)}
                  </span>
                ) : null}
              </button>

              <button
                type="button"
                onClick={handleSetOut}
                className="rounded-lg border border-[#343946] bg-[#1A1D23] px-3 py-1.5 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#21252D] whitespace-nowrap shrink-0"
              >
                Set Out{' '}
                {markOut !== null ? (
                  <span className="ml-1 font-mono tabular-nums text-[#38BDF8]">
                    {formatTimecode(markOut, true)}
                  </span>
                ) : null}
              </button>

              <button
                type="button"
                disabled={!canSplitActiveSegment}
                onClick={() => {
                  if (!activeSegment) return;
                  const ok = onSplitSegment(activeSegment.id, currentTime);
                  if (ok) {
                    onNotify(
                      'Segment split',
                      `Split at ${formatTimecode(currentTime, true)}`,
                      'success'
                    );
                  }
                }}
                title="Split the segment under the playhead"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#343946] bg-[#1A1D23] px-3 py-1.5 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#21252D] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Scissors className="h-3.5 w-3.5 text-[#38BDF8]" />
                Split at Playhead
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!showAddForm) {
                    const start = Number(currentTime.toFixed(1));
                    const end = Math.min(totalDuration, Number((start + 5).toFixed(1)));
                    setNewStartInput(formatTimecode(start, true));
                    setNewEndInput(formatTimecode(end, true));
                  }
                  setShowAddForm((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-3.5 py-1.5 text-xs font-semibold text-[#0B0C0E] transition-colors hover:bg-white whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                {showAddForm ? 'Close Composer' : 'Add Cut Segment'}
              </button>
            </div>
          </div>

          {showAddForm ? (
            <form
              onSubmit={handleCreateSegment}
              className="mt-4 space-y-3 border-t border-[#262A33] pt-4"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="seg-start" className="block text-xs text-[#A1A1AA]">
                    Start (MM:SS.s)
                  </label>
                  <input
                    id="seg-start"
                    type="text"
                    value={newStartInput}
                    onChange={(e) => setNewStartInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3 py-2 font-mono text-xs tabular-nums text-[#F4F4F5]"
                  />
                </div>
                <div>
                  <label htmlFor="seg-end" className="block text-xs text-[#A1A1AA]">
                    End (MM:SS.s)
                  </label>
                  <input
                    id="seg-end"
                    type="text"
                    value={newEndInput}
                    onChange={(e) => setNewEndInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3 py-2 font-mono text-xs tabular-nums text-[#F4F4F5]"
                  />
                </div>
                <div>
                  <span className="block text-xs text-[#A1A1AA]">Initial Cut Label</span>
                  <div className="mt-1 grid grid-cols-3 gap-1 rounded-lg border border-[#262A33] bg-[#0B0C0E] p-1">
                    {(['keep', 'review', 'remove'] as const).map((status) => (
                      <button
                        key={status}
                        type="button"
                        onClick={() => setNewStatus(status)}
                        className={`rounded-md py-1 text-[11px] font-medium capitalize transition-colors ${
                          newStatus === status
                            ? status === 'keep'
                              ? 'bg-[#10B981]/20 text-[#10B981]'
                              : status === 'review'
                              ? 'bg-[#F59E0B]/20 text-[#F59E0B]'
                              : 'bg-[#F43F5E]/20 text-[#F43F5E]'
                            : 'text-[#71717A] hover:text-[#F4F4F5]'
                        }`}
                      >
                        {status}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {scriptStats.paragraphs.length > 0 ? (
                <div>
                  <label htmlFor="script-line-picker" className="block text-xs text-[#A1A1AA]">
                    Pull line from your script <span className="text-[#71717A]">(optional)</span>
                  </label>
                  <select
                    id="script-line-picker"
                    defaultValue=""
                    onChange={(e) => {
                      const idx = Number(e.target.value);
                      if (!Number.isNaN(idx) && scriptStats.paragraphs[idx]) {
                        setNewText(scriptStats.paragraphs[idx]);
                      }
                    }}
                    className="mt-1 w-full rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3 py-2 text-xs text-[#F4F4F5]"
                  >
                    <option value="">Choose a script paragraph to pre-fill...</option>
                    {scriptStats.paragraphs.map((p, idx) => (
                      <option key={idx} value={idx}>
                        {String(idx + 1).padStart(2, '0')}. {p.slice(0, 95)}
                        {p.length > 95 ? '...' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label htmlFor="seg-dialogue" className="block text-xs text-[#A1A1AA]">
                    Spoken dialogue or segment description
                  </label>
                  <textarea
                    id="seg-dialogue"
                    rows={2}
                    value={newText}
                    onChange={(e) => setNewText(e.target.value)}
                    placeholder="Type what is spoken in this take or note [Long pause]..."
                    className="mt-1 w-full resize-none rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3 py-2 text-sm text-[#F4F4F5] placeholder-[#71717A]"
                  />
                </div>

                <div>
                  <label htmlFor="seg-reason" className="block text-xs text-[#A1A1AA]">
                    Cut note <span className="text-[#71717A]">(optional)</span>
                  </label>
                  <textarea
                    id="seg-reason"
                    rows={2}
                    value={newReason}
                    onChange={(e) => setNewReason(e.target.value)}
                    placeholder="e.g. Repeated intro take, cleaner audio on take 2"
                    className="mt-1 w-full resize-none rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3 py-2 text-xs text-[#F4F4F5] placeholder-[#71717A]"
                  />
                </div>
              </div>

              {newFormError ? <p className="text-xs text-[#F43F5E]">{newFormError}</p> : null}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddForm(false);
                    setNewFormError(null);
                  }}
                  className="rounded-lg border border-[#262A33] px-3 py-1.5 text-xs font-medium text-[#A1A1AA] hover:text-[#F4F4F5]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#F4F4F5] px-3.5 py-1.5 text-xs font-semibold text-[#0B0C0E] hover:bg-white"
                >
                  Save Segment
                </button>
              </div>
            </form>
          ) : null}
        </div>

        {/* Direct Script Paste & Editor Panel Inside Editing Workspace */}
        <section
          aria-label="Workspace project script"
          className="rounded-xl border border-[#262A33] bg-[#131519] overflow-hidden"
        >
          <input
            ref={workspaceScriptInputRef}
            type="file"
            accept=".txt,text/plain"
            className="hidden"
            onChange={(e) => {
              handleWorkspaceTxtUpload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <button
              type="button"
              onClick={() => setIsScriptDrawerOpen((prev) => !prev)}
              className="flex items-center gap-2 text-left"
            >
              {isScriptDrawerOpen ? (
                <ChevronUp className="h-4 w-4 text-[#A1A1AA]" />
              ) : (
                <ChevronDown className="h-4 w-4 text-[#A1A1AA]" />
              )}
              <div>
                <h2 className="text-sm font-semibold text-[#F4F4F5]">
                  Project Script{' '}
                  <span className="ml-1.5 font-mono text-xs font-normal tabular-nums text-[#A1A1AA]">
                    {scriptStats.wordCount} words
                  </span>
                </h2>
                <p className="text-xs text-[#71717A]">
                  Paste or edit your full video script right here · Auto-saved to local storage
                  {project.script.updatedAt
                    ? ` (${formatRelativeDate(project.script.updatedAt)})`
                    : ''}
                </p>
              </div>
            </button>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleWorkspacePasteScript()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#1A1D23] whitespace-nowrap shrink-0"
              >
                <ClipboardPaste className="h-3.5 w-3.5 text-[#38BDF8]" />
                Paste
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsScriptDrawerOpen(true);
                  setIsScriptEditing(true);
                  window.setTimeout(() => workspaceScriptTextareaRef.current?.focus(), 30);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#1A1D23] whitespace-nowrap shrink-0"
              >
                <Edit3 className="h-3.5 w-3.5 text-[#A1A1AA]" />
                Edit Script
              </button>
              <button
                type="button"
                onClick={() => workspaceScriptInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs font-medium text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5] whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload .txt
              </button>
              {project.script.content.trim() ? (
                <button
                  type="button"
                  onClick={() => {
                    onUpdateScript('', null);
                    onNotify('Script cleared');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs font-medium text-[#A1A1AA] transition-colors hover:border-[#F43F5E]/40 hover:bg-[#F43F5E]/10 hover:text-[#F43F5E] whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear Script
                </button>
              ) : null}
            </div>
          </div>

          {isScriptDrawerOpen ? (
            <div className="border-t border-[#262A33] bg-[#0F1115] p-4">
              <textarea
                ref={workspaceScriptTextareaRef}
                readOnly={!isScriptEditing}
                rows={8}
                value={project.script.content}
                onChange={(e) => onUpdateScript(e.target.value)}
                placeholder="Paste or type your complete video script here... No script file is required; edits save automatically to your project."
                className="w-full resize-y rounded-lg border border-[#262A33] bg-[#0B0C0E] px-4 py-3 text-sm leading-relaxed text-[#F4F4F5] placeholder-[#71717A] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
