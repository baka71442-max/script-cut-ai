import type { PipelineJobManifest, Project, TranscriptSegment } from '../types/project';
import { analyzeScript, formatSmpteTimecode, slugifyFilename } from './formatters';
import { saveTextFile } from './mobileDownload';

export interface CutStats {
  totalSourceDuration: number;
  keptDuration: number;
  reviewDuration: number;
  removedDuration: number;
  exportDuration: number;
  savedDuration: number;
  savedPercent: number;
  keepCount: number;
  reviewCount: number;
  removeCount: number;
  exportClips: TranscriptSegment[];
}

export function computeCutStats(project: Project): CutStats {
  const sorted = [...project.segments].sort((a, b) => a.startTime - b.startTime);

  let keptDuration = 0;
  let reviewDuration = 0;
  let removedDuration = 0;
  let keepCount = 0;
  let reviewCount = 0;
  let removeCount = 0;

  for (const seg of sorted) {
    const dur = Math.max(0, seg.endTime - seg.startTime);
    if (seg.status === 'keep') {
      keptDuration += dur;
      keepCount += 1;
    } else if (seg.status === 'review') {
      reviewDuration += dur;
      reviewCount += 1;
    } else {
      removedDuration += dur;
      removeCount += 1;
    }
  }

  const lastSegEnd = sorted.length > 0 ? Math.max(...sorted.map((s) => s.endTime)) : 0;
  const totalSourceDuration = Math.max(project.videoMeta?.durationSeconds ?? 0, lastSegEnd);

  const exportClips = sorted.filter(
    (seg) =>
      seg.endTime > seg.startTime &&
      (seg.status === 'keep' || (project.exportConfig.includeReviewSegments && seg.status === 'review'))
  );

  const exportDuration = exportClips.reduce(
    (sum, seg) => sum + Math.max(0, seg.endTime - seg.startTime),
    0
  );

  const savedDuration = Math.max(0, totalSourceDuration - exportDuration);
  const savedPercent =
    totalSourceDuration > 0 ? Math.round((savedDuration / totalSourceDuration) * 100) : 0;

  return {
    totalSourceDuration,
    keptDuration,
    reviewDuration,
    removedDuration,
    exportDuration,
    savedDuration,
    savedPercent,
    keepCount,
    reviewCount,
    removeCount,
    exportClips,
  };
}

function getCrfValue(codec: 'h264' | 'h265', quality: 'high' | 'balanced' | 'draft'): number {
  if (codec === 'h265') {
    if (quality === 'high') return 20;
    if (quality === 'balanced') return 24;
    return 28;
  }
  if (quality === 'high') return 18;
  if (quality === 'balanced') return 21;
  return 26;
}

export function generateFFmpegScript(project: Project): string {
  const stats = computeCutStats(project);
  const inputFile = project.videoMeta?.fileName || 'raw_recording.mp4';
  const safeBaseName = project.exportConfig.outputFileName.trim() || `${slugifyFilename(project.title)}-edited`;
  const outputFile = safeBaseName.endsWith('.mp4') ? safeBaseName : `${safeBaseName}.mp4`;

  if (stats.exportClips.length === 0) {
    return [
      '#!/usr/bin/env bash',
      '# ScriptCut AI — FFmpeg Export Script',
      '# No segments are currently marked as Keep (or included via Review).',
      '# Mark at least one segment as Keep in the Editing Workspace to generate trim filters.',
    ].join('\n');
  }

  const filterLines: string[] = [];
  const concatInputs: string[] = [];

  stats.exportClips.forEach((clip, idx) => {
    const start = clip.startTime.toFixed(3);
    const end = clip.endTime.toFixed(3);
    filterLines.push(`[0:v]trim=start=${start}:end=${end},setpts=PTS-STARTPTS[v${idx}]`);
    filterLines.push(`[0:a]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS[a${idx}]`);
    concatInputs.push(`[v${idx}][a${idx}]`);
  });

  const rotation = project.videoRotation ?? 0;
  const videoPostFilters: string[] = [];
  if (rotation === 90) {
    videoPostFilters.push('transpose=1');
  } else if (rotation === 180) {
    videoPostFilters.push('transpose=1,transpose=1');
  } else if (rotation === 270) {
    videoPostFilters.push('transpose=2');
  }
  if (project.exportConfig.resolution === '1080p') {
    videoPostFilters.push('scale=-2:1080');
  } else if (project.exportConfig.resolution === '4k') {
    videoPostFilters.push('scale=-2:2160');
  }
  if (project.exportConfig.frameRate !== 'source') {
    videoPostFilters.push(`fps=${project.exportConfig.frameRate}`);
  }

  const concatVideoOut = videoPostFilters.length > 0 ? '[vcat]' : '[outv]';
  const concatAudioOut = project.exportConfig.normalizeAudio ? '[acat]' : '[outa]';

  filterLines.push(
    `${concatInputs.join('')}concat=n=${stats.exportClips.length}:v=1:a=1${concatVideoOut}${concatAudioOut}`
  );

  if (videoPostFilters.length > 0) {
    filterLines.push(`[vcat]${videoPostFilters.join(',')}[outv]`);
  }

  if (project.exportConfig.normalizeAudio) {
    filterLines.push('[acat]loudnorm=I=-14:TP=-1.5:LRA=11[outa]');
  }

  const vCodec = project.exportConfig.codec === 'h265' ? 'libx265' : 'libx264';
  const crf = getCrfValue(project.exportConfig.codec, project.exportConfig.qualityPreset);
  const preset = project.exportConfig.qualityPreset === 'draft' ? 'veryfast' : 'medium';

  const filterGraph = filterLines.join('; \\\n  ');

  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '',
    `# ScriptCut AI — Local FFmpeg Render Script`,
    `# Project: ${project.title}`,
    `# Kept Clips: ${stats.exportClips.length} | Source: ${inputFile} | Rotation: ${rotation} deg`,
    `# Place this script in the same folder as "${inputFile}" and run: bash render.sh`,
    '',
    `INPUT_FILE="${inputFile}"`,
    `OUTPUT_FILE="${outputFile}"`,
    '',
    'ffmpeg -y -i "$INPUT_FILE" \\',
    `  -filter_complex "${filterGraph}" \\`,
    '  -map "[outv]" -map "[outa]" \\',
    `  -c:v ${vCodec} -preset ${preset} -crf ${crf} -pix_fmt yuv420p \\`,
    '  -c:a aac -b:a 192k -movflags +faststart \\',
    '  "$OUTPUT_FILE"',
    '',
    'echo "Render complete: $OUTPUT_FILE"',
  ].join('\n');
}

export function generateCmx3600Edl(project: Project): string {
  const stats = computeCutStats(project);
  const fps = project.exportConfig.frameRate === 'source' ? 30 : Number(project.exportConfig.frameRate);
  const sourceName = project.videoMeta?.fileName || 'RAW_FOOTAGE.MP4';

  const lines: string[] = [
    `TITLE: ${project.title.toUpperCase().slice(0, 60)}`,
    'FCM: NON-DROP FRAME',
    '',
  ];

  let recordCursor = 0;

  stats.exportClips.forEach((clip, idx) => {
    const eventNum = String(idx + 1).padStart(3, '0');
    const clipDuration = Math.max(0, clip.endTime - clip.startTime);
    const srcIn = formatSmpteTimecode(clip.startTime, fps);
    const srcOut = formatSmpteTimecode(clip.endTime, fps);
    const recIn = formatSmpteTimecode(recordCursor, fps);
    const recOut = formatSmpteTimecode(recordCursor + clipDuration, fps);

    lines.push(`${eventNum}  AX       AA/V  C        ${srcIn} ${srcOut} ${recIn} ${recOut}`);
    lines.push(`* FROM CLIP NAME: ${sourceName}`);
    if (clip.text.trim()) {
      lines.push(`* COMMENT: ${clip.text.replace(/\s+/g, ' ').slice(0, 96)}`);
    }
    lines.push('');

    recordCursor += clipDuration;
  });

  if (stats.exportClips.length === 0) {
    lines.push('* NO KEPT SEGMENTS SELECTED FOR EXPORT');
  }

  return lines.join('\n');
}

export function generatePipelineJobJson(project: Project): string {
  const scriptStats = analyzeScript(project.script.content);

  const manifest: PipelineJobManifest = {
    schemaVersion: '1.0.0',
    generatedAt: new Date().toISOString(),
    projectId: project.id,
    projectTitle: project.title,
    pipelineTarget: {
      transcriptionEngine: 'whisper-local',
      alignmentEngine: 'python-script-diff',
      renderEngine: 'ffmpeg-local',
    },
    sourceMedia: {
      fileName: project.videoMeta?.fileName ?? null,
      durationSeconds: project.videoMeta?.durationSeconds ?? 0,
      resolution:
        project.videoMeta && project.videoMeta.width > 0
          ? `${project.videoMeta.width}x${project.videoMeta.height}`
          : null,
      fileSizeBytes: project.videoMeta?.fileSizeBytes ?? 0,
      rotationDegrees: project.videoRotation ?? 0,
    },
    script: {
      fileName: project.script.fileName,
      wordCount: scriptStats.wordCount,
      paragraphs: scriptStats.paragraphs,
    },
    editingSettings: project.settings,
    segments: [...project.segments].sort((a, b) => a.startTime - b.startTime),
    exportConfig: project.exportConfig,
  };

  return JSON.stringify(manifest, null, 2);
}

export function downloadTextFile(
  fileName: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8'
): void {
  void saveTextFile(fileName, content, mimeType);
}
