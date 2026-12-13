import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createDefaultExportConfig,
  createDemoProject,
  DEFAULT_EDITING_SETTINGS,
} from '../data/demoProject';
import type {
  CutStatus,
  EditingSettings,
  ExportConfig,
  Project,
  TranscriptSegment,
  VideoMetadata,
  VideoRotationDegrees,
} from '../types/project';
import { generateId, slugifyFilename } from '../utils/formatters';

const STORAGE_KEY = 'scriptcut_ai_projects_v1';

function loadInitialProjects(): Project[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [createDemoProject()];
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((proj: Project) => ({
        ...proj,
        videoRotation:
          proj.videoRotation === 90 ||
          proj.videoRotation === 180 ||
          proj.videoRotation === 270
            ? proj.videoRotation
            : 0,
      }));
    }
    return [createDemoProject()];
  } catch {
    return [createDemoProject()];
  }
}

export function useProjectStore() {
  const [projects, setProjects] = useState<Project[]>(loadInitialProjects);
  const [videoUrls, setVideoUrls] = useState<Record<string, string>>({});
  const [videoFiles, setVideoFiles] = useState<Record<string, File>>({});
  const videoUrlsRef = useRef<Record<string, string>>({});

  useEffect(() => {
    videoUrlsRef.current = videoUrls;
  }, [videoUrls]);

  // Persist project history locally in browser localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }, [projects]);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      Object.values(videoUrlsRef.current).forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const createProject = useCallback(
    (
      title: string,
      notes = '',
      initialScript = '',
      initialScriptFileName: string | null = null
    ): Project => {
      const now = new Date().toISOString();
      const cleanTitle = title.trim() || 'Untitled YouTube Edit';
      const hasScript = initialScript.trim().length > 0;
      const newProject: Project = {
        id: generateId('proj'),
        title: cleanTitle,
        notes: notes.trim(),
        isDemo: false,
        createdAt: now,
        updatedAt: now,
        script: {
          content: initialScript,
          fileName: initialScriptFileName,
          updatedAt: hasScript ? now : null,
        },
        videoMeta: null,
        videoRotation: 0,
        settings: { ...DEFAULT_EDITING_SETTINGS },
        segments: [],
        exportConfig: createDefaultExportConfig(`${slugifyFilename(cleanTitle)}-edited`),
      };

      setProjects((prev) => [newProject, ...prev]);
      return newProject;
    },
    []
  );

  const updateProject = useCallback(
    (projectId: string, updater: (project: Project) => Project) => {
      setProjects((prev) =>
        prev.map((proj) => {
          if (proj.id !== projectId) return proj;
          const updated = updater(proj);
          return {
            ...updated,
            updatedAt: new Date().toISOString(),
          };
        })
      );
    },
    []
  );

  const duplicateProject = useCallback((projectId: string): Project | null => {
    let created: Project | null = null;
    setProjects((prev) => {
      const source = prev.find((p) => p.id === projectId);
      if (!source) return prev;
      const now = new Date().toISOString();
      const copyTitle = `${source.title.replace(/\s*\(Demo Project\)$/i, '')} (Copy)`;
      created = {
        ...source,
        id: generateId('proj'),
        title: copyTitle,
        isDemo: false,
        createdAt: now,
        updatedAt: now,
        segments: source.segments.map((seg) => ({
          ...seg,
          id: generateId('seg'),
        })),
        exportConfig: {
          ...source.exportConfig,
          outputFileName: `${slugifyFilename(copyTitle)}-edited`,
        },
      };
      return [created, ...prev];
    });
    return created;
  }, []);

  const deleteProject = useCallback((projectId: string) => {
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    setVideoUrls((prev) => {
      const existing = prev[projectId];
      if (!existing) return prev;
      URL.revokeObjectURL(existing);
      const next = { ...prev };
      delete next[projectId];
      return next;
    });
    setVideoFiles((prev) => {
      if (!prev[projectId]) return prev;
      const next = { ...prev };
      delete next[projectId];
      return next;
    });
  }, []);

  const restoreDemoProject = useCallback((): Project => {
    const demo = createDemoProject();
    setProjects((prev) => {
      const withoutOldDemo = prev.filter((p) => p.id !== demo.id);
      return [demo, ...withoutOldDemo];
    });
    return demo;
  }, []);

  const updateScript = useCallback(
    (projectId: string, content: string, fileName?: string | null) => {
      updateProject(projectId, (proj) => ({
        ...proj,
        script: {
          content,
          fileName: fileName !== undefined ? fileName : proj.script.fileName,
          updatedAt: new Date().toISOString(),
        },
      }));
    },
    [updateProject]
  );

  const attachLocalVideo = useCallback(
    (projectId: string, file: File, meta: Omit<VideoMetadata, 'addedAt'>) => {
      const objectUrl = URL.createObjectURL(file);
      setVideoUrls((prev) => {
        if (prev[projectId]) {
          URL.revokeObjectURL(prev[projectId]);
        }
        return {
          ...prev,
          [projectId]: objectUrl,
        };
      });
      setVideoFiles((prev) => ({
        ...prev,
        [projectId]: file,
      }));

      updateProject(projectId, (proj) => ({
        ...proj,
        videoMeta: {
          ...meta,
          isDemoSample: false,
          addedAt: new Date().toISOString(),
        },
      }));
    },
    [updateProject]
  );

  const removeLocalVideo = useCallback(
    (projectId: string) => {
      setVideoUrls((prev) => {
        if (!prev[projectId]) return prev;
        URL.revokeObjectURL(prev[projectId]);
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
      setVideoFiles((prev) => {
        if (!prev[projectId]) return prev;
        const next = { ...prev };
        delete next[projectId];
        return next;
      });

      updateProject(projectId, (proj) => ({
        ...proj,
        videoMeta: null,
        videoRotation: 0,
      }));
    },
    [updateProject]
  );

  const updateVideoRotation = useCallback(
    (projectId: string, rotation: VideoRotationDegrees) => {
      updateProject(projectId, (proj) => ({
        ...proj,
        videoRotation: rotation,
      }));
    },
    [updateProject]
  );

  const updateSettings = useCallback(
    (projectId: string, patch: Partial<EditingSettings>) => {
      updateProject(projectId, (proj) => ({
        ...proj,
        settings: {
          ...proj.settings,
          ...patch,
        },
      }));
    },
    [updateProject]
  );

  const updateExportConfig = useCallback(
    (projectId: string, patch: Partial<ExportConfig>) => {
      updateProject(projectId, (proj) => ({
        ...proj,
        exportConfig: {
          ...proj.exportConfig,
          ...patch,
        },
      }));
    },
    [updateProject]
  );

  const addSegment = useCallback(
    (projectId: string, segmentInput: Omit<TranscriptSegment, 'id'>): TranscriptSegment => {
      const newSeg: TranscriptSegment = {
        ...segmentInput,
        id: generateId('seg'),
      };
      updateProject(projectId, (proj) => ({
        ...proj,
        segments: [...proj.segments, newSeg].sort((a, b) => a.startTime - b.startTime),
      }));
      return newSeg;
    },
    [updateProject]
  );

  const updateSegment = useCallback(
    (projectId: string, segmentId: string, patch: Partial<TranscriptSegment>) => {
      updateProject(projectId, (proj) => ({
        ...proj,
        segments: proj.segments
          .map((seg) => (seg.id === segmentId ? { ...seg, ...patch } : seg))
          .sort((a, b) => a.startTime - b.startTime),
      }));
    },
    [updateProject]
  );

  const deleteSegment = useCallback(
    (projectId: string, segmentId: string) => {
      updateProject(projectId, (proj) => ({
        ...proj,
        segments: proj.segments.filter((seg) => seg.id !== segmentId),
      }));
    },
    [updateProject]
  );

  const splitSegmentAtTime = useCallback(
    (projectId: string, segmentId: string, splitTime: number): boolean => {
      let didSplit = false;
      updateProject(projectId, (proj) => {
        const target = proj.segments.find((s) => s.id === segmentId);
        if (!target) return proj;
        const clamped = Number(splitTime.toFixed(2));
        if (clamped <= target.startTime + 0.25 || clamped >= target.endTime - 0.25) {
          return proj;
        }
        didSplit = true;
        const words = target.text.trim().split(/\s+/).filter(Boolean);
        const ratio = (clamped - target.startTime) / Math.max(0.01, target.endTime - target.startTime);
        const splitWordIndex = Math.max(1, Math.min(words.length - 1, Math.round(words.length * ratio)));

        const firstText = words.length > 1 ? words.slice(0, splitWordIndex).join(' ') : target.text;
        const secondText = words.length > 1 ? words.slice(splitWordIndex).join(' ') : `${target.text} (Part 2)`;

        const firstHalf: TranscriptSegment = {
          ...target,
          endTime: clamped,
          text: firstText,
        };
        const secondHalf: TranscriptSegment = {
          ...target,
          id: generateId('seg'),
          startTime: clamped,
          text: secondText,
          source: 'manual',
        };

        return {
          ...proj,
          segments: proj.segments
            .flatMap((s) => (s.id === segmentId ? [firstHalf, secondHalf] : [s]))
            .sort((a, b) => a.startTime - b.startTime),
        };
      });
      return didSplit;
    },
    [updateProject]
  );

  const bulkUpdateSegmentStatus = useCallback(
    (projectId: string, fromStatus: CutStatus, toStatus: CutStatus) => {
      updateProject(projectId, (proj) => ({
        ...proj,
        segments: proj.segments.map((seg) =>
          seg.status === fromStatus ? { ...seg, status: toStatus } : seg
        ),
      }));
    },
    [updateProject]
  );

  const importSegments = useCallback(
    (
      projectId: string,
      incoming: TranscriptSegment[],
      mode: 'replace' | 'append' = 'replace'
    ) => {
      updateProject(projectId, (proj) => {
        const merged =
          mode === 'append' ? [...proj.segments, ...incoming] : [...incoming];
        return {
          ...proj,
          segments: merged.sort((a, b) => a.startTime - b.startTime),
        };
      });
    },
    [updateProject]
  );

  return {
    projects,
    videoUrls,
    videoFiles,
    createProject,
    updateProject,
    duplicateProject,
    deleteProject,
    restoreDemoProject,
    updateScript,
    attachLocalVideo,
    removeLocalVideo,
    updateVideoRotation,
    updateSettings,
    updateExportConfig,
    addSegment,
    updateSegment,
    deleteSegment,
    splitSegmentAtTime,
    bulkUpdateSegmentStatus,
    importSegments,
  };
}
