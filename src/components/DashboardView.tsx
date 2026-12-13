import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Copy,
  Film,
  FileText,
  FolderOpen,
  Plus,
  RotateCcw,
  Scissors,
  Search,
  Trash2,
} from 'lucide-react';
import type { Project, ProjectStage } from '../types/project';
import { computeCutStats } from '../utils/exportGenerators';
import { analyzeScript, formatRelativeDate, formatTimecode } from '../utils/formatters';

interface DashboardViewProps {
  projects: Project[];
  videoUrls: Record<string, string>;
  onCreateClick: () => void;
  onOpenProject: (projectId: string, stage?: ProjectStage) => void;
  onDuplicateProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  onRestoreDemo: () => void;
}

type ProjectFilter = 'all' | 'mine' | 'demo';

export function DashboardView({
  projects,
  videoUrls,
  onCreateClick,
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  onRestoreDemo,
}: DashboardViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<ProjectFilter>('all');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const hasDemoProject = useMemo(() => projects.some((p) => p.isDemo), [projects]);

  const filteredProjects = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return projects.filter((project) => {
      if (filter === 'mine' && project.isDemo) return false;
      if (filter === 'demo' && !project.isDemo) return false;
      if (!query) return true;
      return (
        project.title.toLowerCase().includes(query) ||
        project.notes.toLowerCase().includes(query) ||
        (project.videoMeta?.fileName.toLowerCase().includes(query) ?? false) ||
        (project.script.fileName?.toLowerCase().includes(query) ?? false)
      );
    });
  }, [projects, searchQuery, filter]);

  const totalSegmentsAcrossProjects = useMemo(
    () => projects.reduce((sum, proj) => sum + proj.segments.length, 0),
    [projects]
  );

  const projectsWithVideo = useMemo(
    () => projects.filter((p) => Boolean(p.videoMeta)).length,
    [projects]
  );

  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-8 sm:px-8">
      {/* Studio Overview Header */}
      <section className="flex flex-col gap-6 border-b border-[#262A33] pb-8 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-[#A1A1AA]">
            100% Browser-Based Open-Source Video Studio
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[#F4F4F5] sm:text-3xl">
            Turn long raw takes and scripts into clean edited videos
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-[#A1A1AA]">
            Paste your script, upload local MP4 or MOV footage, transcribe directly in your browser
            with open-source Whisper, review Keep, Review, and Remove cut suggestions, rotate video,
            and export your final MP4—with zero Python setup, cloud uploads, or paid APIs.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {!hasDemoProject ? (
            <button
              type="button"
              onClick={onRestoreDemo}
              className="inline-flex items-center gap-2 rounded-lg border border-[#262A33] bg-[#131519] px-4 py-2.5 text-sm font-medium text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5] whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-4 w-4" />
              Restore Demo
            </button>
          ) : null}
          <button
            type="button"
            onClick={onCreateClick}
            className="inline-flex items-center gap-2 rounded-lg bg-[#F4F4F5] px-4 py-2.5 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-white whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Create New Project
          </button>
        </div>
      </section>

      {/* Compact Studio Summary Strip */}
      <section
        aria-label="Workspace summary"
        className="grid grid-cols-2 gap-6 border-b border-[#262A33] py-5 sm:grid-cols-4"
      >
        <div>
          <p className="text-xs text-[#71717A]">Saved Projects</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F4F4F5]">
            {projects.length}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#71717A]">Linked Recordings</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F4F4F5]">
            {projectsWithVideo}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#71717A]">Logged Cut Segments</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F4F4F5]">
            {totalSegmentsAcrossProjects}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#71717A]">Video Storage Mode</p>
          <p className="mt-1 text-sm font-medium text-[#F4F4F5] pt-1">Local Browser Only</p>
        </div>
      </section>

      {/* Project History Toolbar */}
      <section className="mt-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[#F4F4F5]">Project History</h2>
            <p className="mt-0.5 text-xs text-[#71717A]">
              Saved automatically in this browser. Open any project to resume editing.
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search projects or files..."
                aria-label="Search projects"
                className="w-full rounded-lg border border-[#262A33] bg-[#131519] py-2 pl-9 pr-3 text-sm text-[#F4F4F5] placeholder-[#71717A] transition-colors focus:border-[#38BDF8] sm:w-64"
              />
            </div>

            <div
              role="group"
              aria-label="Filter projects"
              className="inline-flex items-center rounded-lg border border-[#262A33] bg-[#131519] p-1"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'mine', label: 'My Projects' },
                  { id: 'demo', label: 'Demo Sample' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    filter === tab.id
                      ? 'bg-[#21252D] text-[#F4F4F5]'
                      : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Project List */}
        {filteredProjects.length === 0 ? (
          <div className="mt-6 flex flex-col items-center justify-center rounded-xl border border-[#262A33] bg-[#131519] px-6 py-14 text-center">
            <FolderOpen className="h-8 w-8 text-[#71717A]" />
            <h3 className="mt-4 text-base font-semibold text-[#F4F4F5]">
              {searchQuery || filter !== 'all'
                ? 'No matching projects found'
                : 'No projects created yet'}
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-[#A1A1AA]">
              {searchQuery || filter !== 'all'
                ? 'Try clearing your search term or switching the filter to All.'
                : 'Create your first project to upload a YouTube script and raw video recording.'}
            </p>
            <div className="mt-5 flex items-center gap-3">
              {searchQuery || filter !== 'all' ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setFilter('all');
                  }}
                  className="rounded-lg border border-[#262A33] px-4 py-2 text-sm font-medium text-[#F4F4F5] transition-colors hover:bg-[#1A1D23] whitespace-nowrap shrink-0"
                >
                  Reset Filters
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onCreateClick}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#F4F4F5] px-4 py-2 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-white whitespace-nowrap shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  Create New Project
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-5 overflow-hidden rounded-xl border border-[#262A33] bg-[#131519] divide-y divide-[#262A33]">
            {filteredProjects.map((project) => {
              const scriptStats = analyzeScript(project.script.content);
              const cutStats = computeCutStats(project);
              const hasLiveVideo =
                Boolean(videoUrls[project.id]) || Boolean(project.videoMeta?.isDemoSample);
              const isConfirmingDelete = pendingDeleteId === project.id;

              return (
                <div
                  key={project.id}
                  className="flex flex-col gap-4 px-5 py-4 transition-colors hover:bg-[#171A20] lg:flex-row lg:items-center lg:justify-between"
                >
                  {/* Primary info */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenProject(project.id, project.isDemo ? 'workspace' : 'script')
                        }
                        className="text-left text-base font-semibold text-[#F4F4F5] transition-colors hover:text-[#38BDF8] truncate max-w-full"
                      >
                        {project.title}
                      </button>
                      {project.isDemo ? (
                        <span className="text-xs font-medium text-[#38BDF8]">
                          Interactive Demo Sample
                        </span>
                      ) : null}
                    </div>

                    {project.notes ? (
                      <p className="mt-1 line-clamp-1 text-sm text-[#A1A1AA]">{project.notes}</p>
                    ) : null}

                    {/* Clean unboxed metadata row */}
                    <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#71717A]">
                      <span className="inline-flex items-center gap-1.5 text-[#A1A1AA]">
                        <FileText className="h-3.5 w-3.5 text-[#71717A]" />
                        <span className="font-mono tabular-nums">{scriptStats.wordCount}</span> words
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1.5 text-[#A1A1AA]">
                        <Film className="h-3.5 w-3.5 text-[#71717A]" />
                        {project.videoMeta ? (
                          <span className="truncate max-w-[200px]">
                            {project.videoMeta.fileName} (
                            <span className="font-mono tabular-nums">
                              {formatTimecode(project.videoMeta.durationSeconds)}
                            </span>
                            )
                            {!hasLiveVideo ? ' — Re-link local file' : ''}
                          </span>
                        ) : (
                          <span>No video loaded</span>
                        )}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1.5 text-[#A1A1AA]">
                        <Scissors className="h-3.5 w-3.5 text-[#71717A]" />
                        <span className="font-mono tabular-nums text-[#10B981]">
                          {cutStats.keepCount} Keep
                        </span>
                        <span aria-hidden="true">/</span>
                        <span className="font-mono tabular-nums text-[#F59E0B]">
                          {cutStats.reviewCount} Review
                        </span>
                        <span aria-hidden="true">/</span>
                        <span className="font-mono tabular-nums text-[#F43F5E]">
                          {cutStats.removeCount} Remove
                        </span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Updated {formatRelativeDate(project.updatedAt)}</span>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isConfirmingDelete ? (
                      <>
                        <span className="text-xs text-[#F43F5E] mr-1">Delete project?</span>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteProject(project.id);
                            setPendingDeleteId(null);
                          }}
                          className="rounded-lg bg-[#F43F5E] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#E11D48] whitespace-nowrap shrink-0"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(null)}
                          className="rounded-lg border border-[#262A33] px-3 py-1.5 text-xs font-medium text-[#A1A1AA] transition-colors hover:bg-[#21252D] hover:text-[#F4F4F5] whitespace-nowrap shrink-0"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onDuplicateProject(project.id)}
                          aria-label={`Duplicate ${project.title}`}
                          title="Duplicate project"
                          className="rounded-lg border border-[#262A33] p-2 text-[#A1A1AA] transition-colors hover:bg-[#21252D] hover:text-[#F4F4F5]"
                        >
                          <Copy className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(project.id)}
                          aria-label={`Delete ${project.title}`}
                          title="Delete project"
                          className="rounded-lg border border-[#262A33] p-2 text-[#A1A1AA] transition-colors hover:border-[#F43F5E]/40 hover:bg-[#F43F5E]/10 hover:text-[#F43F5E]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenProject(project.id, project.isDemo ? 'workspace' : 'script')
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#343946] bg-[#1A1D23] px-3.5 py-2 text-xs font-semibold text-[#F4F4F5] transition-colors hover:bg-[#21252D] whitespace-nowrap shrink-0"
                        >
                          {project.isDemo ? 'Open Workspace' : 'Open Project'}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
