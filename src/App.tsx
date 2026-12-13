import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Cpu,
  Download,
  FileText,
  Film,
  FolderKanban,
  Menu,
  Plus,
  Scissors,
  Sliders,
  X,
} from 'lucide-react';
import { CreateProjectModal } from './components/CreateProjectModal';
import { DashboardView } from './components/DashboardView';
import { ExportStage } from './components/ExportStage';
import { ScriptStage } from './components/ScriptStage';
import { SettingsStage } from './components/SettingsStage';
import { ToastStack } from './components/ToastStack';
import { VideoStage } from './components/VideoStage';
import { WorkspaceStage } from './components/WorkspaceStage';
import {
  analyzeVideoInBrowser,
  cancelBrowserAnalysis,
  type BrowserAnalysisProgress,
  type WhisperModelId,
} from './services/browserTranscriptionService';
import {
  BACKEND_BASE_URL,
  pipelineService,
  type BackendHealthState,
} from './services/pipelineService';
import { useProjectStore } from './store/useProjectStore';
import type { ProjectStage, ToastMessage } from './types/project';
import { analyzeScript, generateId } from './utils/formatters';

const STAGE_ITEMS: {
  id: ProjectStage;
  stepNumber: number;
  label: string;
  icon: typeof FileText;
}[] = [
  { id: 'script', stepNumber: 1, label: 'Script', icon: FileText },
  { id: 'video', stepNumber: 2, label: 'Video', icon: Film },
  { id: 'settings', stepNumber: 3, label: 'Settings', icon: Sliders },
  { id: 'workspace', stepNumber: 4, label: 'Workspace', icon: Scissors },
  { id: 'export', stepNumber: 5, label: 'Export', icon: Download },
];

export default function App() {
  const store = useProjectStore();

  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeStage, setActiveStage] = useState<ProjectStage>('script');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [backendHealth, setBackendHealth] = useState<BackendHealthState>({
    status: 'offline',
    ffmpegAvailable: false,
    message: `Optional desktop backend not checked (${BACKEND_BASE_URL}).`,
  });

  // Lifted in-browser Whisper analysis state so switching stages never drops progress or results
  const [analyzingProjectId, setAnalyzingProjectId] = useState<string | null>(null);
  const [analysisProgress, setAnalysisProgress] = useState<BrowserAnalysisProgress | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [selectedWhisperModel, setSelectedWhisperModel] = useState<WhisperModelId>(
    'onnx-community/whisper-tiny.en'
  );

  const checkBackendStatus = useCallback(async () => {
    setBackendHealth((prev) => ({ ...prev, status: 'checking' }));
    const next = await pipelineService.checkBackendHealth();
    setBackendHealth(next);
  }, []);

  const notify = useCallback(
    (
      title: string,
      description?: string,
      variant: ToastMessage['variant'] = 'default'
    ) => {
      const id = generateId('toast');
      setToasts((prev) => [...prev.slice(-2), { id, title, description, variant }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const activeProject = useMemo(
    () => store.projects.find((p) => p.id === activeProjectId) ?? null,
    [store.projects, activeProjectId]
  );

  const activeVideoUrl = activeProject ? store.videoUrls[activeProject.id] ?? null : null;
  const activeVideoFile = activeProject ? store.videoFiles[activeProject.id] ?? null : null;

  const handleStartProjectAnalysis = useCallback(
    async (projectId: string, options?: { useDesktopBackend?: boolean }) => {
      const targetProject = store.projects.find((p) => p.id === projectId);
      const targetVideoFile = store.videoFiles[projectId] ?? null;

      if (!targetProject) return;
      setAnalysisError(null);

      if (!targetVideoFile) {
        notify(
          'Upload your video first',
          'Select an MP4 or MOV recording in Stage 2 (Video) before running transcription.',
          'warning'
        );
        setActiveStage('video');
        return;
      }

      if (analyzingProjectId) {
        notify('Analysis already in progress', 'Wait for the current transcription to finish or click Cancel.', 'warning');
        return;
      }

      setAnalyzingProjectId(projectId);
      setAnalysisProgress({
        phase: 'decoding-audio',
        percent: 4,
        message: `Preparing ${targetVideoFile.name} for transcription...`,
        detail: 'Processing 100% locally in your browser',
      });

      try {
        const canUseDesktop =
          Boolean(options?.useDesktopBackend) &&
          backendHealth.status === 'connected' &&
          backendHealth.ffmpegAvailable;

        if (canUseDesktop) {
          setAnalysisProgress({
            phase: 'transcribing',
            percent: 35,
            message: 'Transcribing with optional local desktop Whisper backend...',
          });

          const result = await pipelineService.analyzeVideoWithBackend({
            videoFile: targetVideoFile,
            scriptText: targetProject.script.content,
            rotation: targetProject.videoRotation ?? 0,
            settings: targetProject.settings,
          });

          if (result.segments.length > 0) {
            store.importSegments(projectId, result.segments, 'replace');
          }

          notify(
            'Analysis complete',
            result.warnings[0] ||
              `Generated ${result.segments.length} transcript segments with Keep, Review, and Remove suggestions.`,
            result.warnings.length > 0 ? 'warning' : 'success'
          );
          return;
        }

        const result = await analyzeVideoInBrowser({
          videoFile: targetVideoFile,
          scriptText: targetProject.script.content,
          settings: targetProject.settings,
          modelId: selectedWhisperModel,
          onProgress: (progress) => setAnalysisProgress(progress),
          onPartialSegments: (partialSegments) => {
            store.importSegments(projectId, partialSegments, 'replace');
          },
        });

        if (result.segments.length > 0) {
          store.importSegments(projectId, result.segments, 'replace');
        }

        const keepCount = result.segments.filter((s) => s.status === 'keep').length;
        const reviewCount = result.segments.filter((s) => s.status === 'review').length;
        const removeCount = result.segments.filter((s) => s.status === 'remove').length;

        if (result.segments.length === 0) {
          const msg =
            result.warnings[0] ||
            'No speech segments were detected in this recording. Check the audio track or try the Multilingual Whisper model.';
          setAnalysisError(msg);
          notify('No speech detected', msg, 'warning');
        } else {
          notify(
            'Transcription & script matching complete',
            `Suggested ${keepCount} Keep, ${reviewCount} Review, and ${removeCount} Remove segments.`,
            result.warnings.length > 0 ? 'warning' : 'success'
          );
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'In-browser Whisper transcription failed.';
        if (message.toLowerCase().includes('cancelled')) {
          notify('Analysis cancelled', 'Stopped in-browser transcription.');
        } else {
          setAnalysisError(message);
          notify('Transcription failed', message, 'error');
        }
      } finally {
        setAnalyzingProjectId(null);
        setAnalysisProgress(null);
      }
    },
    [analyzingProjectId, backendHealth, notify, selectedWhisperModel, store]
  );

  const handleCancelProjectAnalysis = useCallback(() => {
    cancelBrowserAnalysis();
    setAnalyzingProjectId(null);
    setAnalysisProgress(null);
  }, []);

  const handleOpenProject = (projectId: string, stage: ProjectStage = 'script') => {
    setActiveProjectId(projectId);
    setActiveStage(stage);
    setIsMobileSidebarOpen(false);
  };

  const handleCreateProject = (
    title: string,
    notes: string,
    initialScript: string,
    initialScriptFileName: string | null
  ) => {
    const created = store.createProject(title, notes, initialScript, initialScriptFileName);
    setActiveProjectId(created.id);
    setActiveStage(initialScript.trim() ? 'video' : 'script');
    setIsMobileSidebarOpen(false);
    notify(
      'Project created',
      initialScript.trim()
        ? `Opened "${created.title}" with your pasted script saved.`
        : `Opened "${created.title}".`,
      'success'
    );
  };

  const handleDuplicateProject = (projectId: string) => {
    const copy = store.duplicateProject(projectId);
    if (copy) {
      notify('Project duplicated', `Created "${copy.title}".`, 'success');
    }
  };

  const handleDeleteProject = (projectId: string) => {
    const target = store.projects.find((p) => p.id === projectId);
    store.deleteProject(projectId);
    if (activeProjectId === projectId) {
      setActiveProjectId(null);
    }
    notify('Project deleted', target ? `Removed "${target.title}".` : undefined);
  };

  const handleRestoreDemo = () => {
    const demo = store.restoreDemoProject();
    notify('Demo project restored', `"${demo.title}" is back in your project history.`, 'success');
  };

  const stageCompletion = useMemo(() => {
    if (!activeProject) {
      return {
        script: false,
        video: false,
        settings: false,
        workspace: false,
        export: false,
      };
    }
    const scriptWords = analyzeScript(activeProject.script.content).wordCount;
    return {
      script: scriptWords > 0,
      video: Boolean(activeProject.videoMeta),
      settings: true,
      workspace: activeProject.segments.length > 0,
      export: activeProject.segments.some((s) => s.status === 'keep'),
    };
  }, [activeProject]);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0F1115] border-r border-[#262A33]">
      {/* Brand Wordmark */}
      <div className="flex h-14 items-center justify-between border-b border-[#262A33] px-5">
        <button
          type="button"
          onClick={() => {
            setActiveProjectId(null);
            setIsMobileSidebarOpen(false);
          }}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#F4F4F5] text-[#0B0C0E]">
            <Scissors className="h-4 w-4" />
          </span>
          <span className="font-display text-base font-bold tracking-tight text-[#F4F4F5]">
            ScriptCut AI
          </span>
        </button>

        <button
          type="button"
          onClick={() => setIsMobileSidebarOpen(false)}
          aria-label="Close navigation menu"
          className="rounded-lg p-1.5 text-[#71717A] hover:bg-[#1A1D23] hover:text-[#F4F4F5] lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Primary Sidebar Navigation */}
      <div className="p-3 space-y-1">
        <button
          type="button"
          onClick={() => {
            setActiveProjectId(null);
            setIsMobileSidebarOpen(false);
          }}
          className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
            activeProject === null
              ? 'bg-[#1A1D23] text-[#F4F4F5]'
              : 'text-[#A1A1AA] hover:bg-[#15181E] hover:text-[#F4F4F5]'
          }`}
        >
          <FolderKanban className="h-4 w-4 shrink-0" />
          Dashboard
        </button>

        <button
          type="button"
          onClick={() => {
            setIsCreateModalOpen(true);
            setIsMobileSidebarOpen(false);
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-[#A1A1AA] transition-colors hover:bg-[#15181E] hover:text-[#F4F4F5] whitespace-nowrap"
        >
          <Plus className="h-4 w-4 shrink-0" />
          New Project
        </button>
      </div>

      {/* Recent Projects List */}
      <div className="mt-2 flex-1 overflow-y-auto border-t border-[#262A33] px-3 py-4">
        <p className="px-3 text-xs font-medium text-[#71717A]">Recent Projects</p>
        <nav aria-label="Project history quick list" className="mt-2 space-y-1">
          {store.projects.map((project) => {
            const isCurrent = activeProject?.id === project.id;
            return (
              <button
                key={project.id}
                type="button"
                onClick={() =>
                  handleOpenProject(project.id, project.isDemo ? 'workspace' : 'script')
                }
                className={`flex w-full flex-col rounded-lg px-3 py-2 text-left transition-colors ${
                  isCurrent
                    ? 'bg-[#1A1D23] text-[#F4F4F5]'
                    : 'text-[#A1A1AA] hover:bg-[#15181E] hover:text-[#F4F4F5]'
                }`}
              >
                <span className="truncate text-xs font-medium">{project.title}</span>
                <span className="mt-0.5 truncate text-[11px] text-[#71717A]">
                  {project.isDemo ? 'Demo Sample' : `${project.segments.length} cuts`}
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Local Browser Engine Footer */}
      <div className="border-t border-[#262A33] px-4 py-3.5">
        <div className="flex items-center gap-2 min-w-0">
          <Cpu className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
          <span className="truncate text-xs font-medium text-[#F4F4F5]">
            In-Browser Studio Engine
          </span>
        </div>
        <p className="mt-1 text-[11px] text-[#71717A]">
          Whisper AI &amp; FFmpeg run locally · No cloud upload
        </p>
        {backendHealth.status === 'connected' ? (
          <p className="mt-1 text-[10px] font-medium text-[#10B981]">
            Desktop accelerator also connected
          </p>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#0B0C0E] text-[#F4F4F5]">
      {/* Desktop Left Rail */}
      <aside className="hidden w-60 shrink-0 lg:block lg:sticky lg:top-0 lg:h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {isMobileSidebarOpen ? (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Studio navigation"
        >
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setIsMobileSidebarOpen(false)}
          />
          <div className="relative z-10 w-64 max-w-[80vw] h-full">{sidebarContent}</div>
        </div>
      ) : null}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Top Bar (Breadcrumb Left + Single Primary CTA Right) */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-[#262A33] bg-[#0B0C0E]/95 px-5 backdrop-blur-xs sm:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg p-1.5 text-[#A1A1AA] hover:bg-[#1A1D23] hover:text-[#F4F4F5] lg:hidden shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>

            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-sm">
              <button
                type="button"
                onClick={() => setActiveProjectId(null)}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  activeProject
                    ? 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                    : 'font-semibold text-[#F4F4F5]'
                }`}
              >
                Projects
              </button>
              {activeProject ? (
                <>
                  <ChevronRight className="h-4 w-4 text-[#71717A] shrink-0" />
                  <span className="truncate font-semibold text-[#F4F4F5]">
                    {activeProject.title}
                  </span>
                </>
              ) : null}
            </nav>
          </div>

          <div className="flex items-center shrink-0">
            {activeProject && activeStage !== 'export' ? (
              <button
                type="button"
                onClick={() => setActiveStage('export')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-3.5 py-1.5 text-xs font-semibold text-[#0B0C0E] transition-colors hover:bg-white whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Export
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-3.5 py-1.5 text-xs font-semibold text-[#0B0C0E] transition-colors hover:bg-white whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                New Project
              </button>
            )}
          </div>
        </header>

        {/* Guided 5-Stage Tabs when inside a Project */}
        {activeProject ? (
          <div className="border-b border-[#262A33] bg-[#0F1115] px-5 sm:px-8">
            <nav
              aria-label="Project workflow stages"
              className="mx-auto flex max-w-[1440px] items-center gap-1 overflow-x-auto py-1"
            >
              {STAGE_ITEMS.map((stage) => {
                const Icon = stage.icon;
                const isActive = activeStage === stage.id;
                const isComplete = stageCompletion[stage.id];

                return (
                  <button
                    key={stage.id}
                    type="button"
                    onClick={() => setActiveStage(stage.id)}
                    aria-current={isActive ? 'step' : undefined}
                    className={`relative inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'border-[#38BDF8] text-[#F4F4F5]'
                        : 'border-transparent text-[#A1A1AA] hover:text-[#F4F4F5]'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 ${isActive ? 'text-[#38BDF8]' : 'text-[#71717A]'}`}
                    />
                    <span>
                      {stage.stepNumber}. {stage.label}
                    </span>
                    {isComplete && !isActive ? (
                      <Check className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })}
            </nav>
          </div>
        ) : null}

        {/* Active Stage Viewport */}
        <main className="flex-1">
          {!activeProject ? (
            <DashboardView
              projects={store.projects}
              videoUrls={store.videoUrls}
              onCreateClick={() => setIsCreateModalOpen(true)}
              onOpenProject={handleOpenProject}
              onDuplicateProject={handleDuplicateProject}
              onDeleteProject={handleDeleteProject}
              onRestoreDemo={handleRestoreDemo}
            />
          ) : activeStage === 'script' ? (
            <ScriptStage
              project={activeProject}
              onUpdateScript={(content, fileName) =>
                store.updateScript(activeProject.id, content, fileName)
              }
              onNavigateStage={setActiveStage}
              onNotify={notify}
            />
          ) : activeStage === 'video' ? (
            <VideoStage
              project={activeProject}
              videoUrl={activeVideoUrl}
              onAttachVideo={(file, meta) => store.attachLocalVideo(activeProject.id, file, meta)}
              onRemoveVideo={() => store.removeLocalVideo(activeProject.id)}
              onUpdateVideoRotation={(rotation) =>
                store.updateVideoRotation(activeProject.id, rotation)
              }
              onNavigateStage={setActiveStage}
              onTranscribeNow={() => {
                setActiveStage('workspace');
                window.setTimeout(() => {
                  void handleStartProjectAnalysis(activeProject.id);
                }, 80);
              }}
              onNotify={notify}
            />
          ) : activeStage === 'settings' ? (
            <SettingsStage
              project={activeProject}
              onUpdateSettings={(patch) => store.updateSettings(activeProject.id, patch)}
              onNavigateStage={setActiveStage}
              onNotify={notify}
            />
          ) : activeStage === 'workspace' ? (
            <WorkspaceStage
              project={activeProject}
              videoUrl={activeVideoUrl}
              videoFile={activeVideoFile}
              backendHealth={backendHealth}
              onRefreshBackend={() => void checkBackendStatus()}
              isAnalyzing={analyzingProjectId === activeProject.id}
              analysisProgress={
                analyzingProjectId === activeProject.id ? analysisProgress : null
              }
              analyzeError={analysisError}
              selectedModelId={selectedWhisperModel}
              onSelectModelId={setSelectedWhisperModel}
              onStartAnalysis={(opts) => void handleStartProjectAnalysis(activeProject.id, opts)}
              onCancelAnalysis={handleCancelProjectAnalysis}
              onClearAnalyzeError={() => setAnalysisError(null)}
              onUpdateScript={(content, fileName) =>
                store.updateScript(activeProject.id, content, fileName)
              }
              onUpdateVideoRotation={(rotation) =>
                store.updateVideoRotation(activeProject.id, rotation)
              }
              onAddSegment={(seg) => store.addSegment(activeProject.id, seg)}
              onUpdateSegment={(segId, patch) =>
                store.updateSegment(activeProject.id, segId, patch)
              }
              onDeleteSegment={(segId) => store.deleteSegment(activeProject.id, segId)}
              onSplitSegment={(segId, splitTime) =>
                store.splitSegmentAtTime(activeProject.id, segId, splitTime)
              }
              onBulkUpdateStatus={(from, to) =>
                store.bulkUpdateSegmentStatus(activeProject.id, from, to)
              }
              onImportSegments={(segments, mode) =>
                store.importSegments(activeProject.id, segments, mode)
              }
              onNavigateStage={setActiveStage}
              onNotify={notify}
            />
          ) : (
            <ExportStage
              project={activeProject}
              videoFile={activeVideoFile}
              backendHealth={backendHealth}
              onRefreshBackend={() => void checkBackendStatus()}
              onUpdateExportConfig={(patch) => store.updateExportConfig(activeProject.id, patch)}
              onNavigateStage={setActiveStage}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Create New Project Modal */}
      <CreateProjectModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onCreate={handleCreateProject}
      />

      {/* Non-Blocking Toast Notifications */}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
