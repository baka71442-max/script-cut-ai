import type { TranscriptSegment } from '../types/project';
import { generateId } from './formatters';

function parseSubtitleTimestamp(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');

  if (parts.length === 3) {
    const hrs = Number(parts[0]);
    const mins = Number(parts[1]);
    const secs = Number(parts[2]);
    if (Number.isFinite(hrs) && Number.isFinite(mins) && Number.isFinite(secs)) {
      return Number((hrs * 3600 + mins * 60 + secs).toFixed(2));
    }
    return null;
  }

  if (parts.length === 2) {
    const mins = Number(parts[0]);
    const secs = Number(parts[1]);
    if (Number.isFinite(mins) && Number.isFinite(secs)) {
      return Number((mins * 60 + secs).toFixed(2));
    }
    return null;
  }

  return null;
}

function stripCueMarkup(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses standard SubRip (.srt) and WebVTT (.vtt) files locally in the browser
 * into timestamped TranscriptSegments.
 */
export function parseSrtOrVtt(
  content: string,
  fileName: string
): { segments: TranscriptSegment[]; error?: string } {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) {
    return { segments: [], error: 'The selected subtitle file is empty.' };
  }

  const blocks = normalized.split(/\n{2,}/);
  const segments: TranscriptSegment[] = [];

  for (const rawBlock of blocks) {
    const lines = rawBlock
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length === 0) continue;

    // Skip WebVTT header/metadata blocks
    if (
      lines[0].startsWith('WEBVTT') ||
      lines[0].startsWith('NOTE') ||
      lines[0].startsWith('STYLE') ||
      lines[0].startsWith('REGION')
    ) {
      continue;
    }

    const timingLineIndex = lines.findIndex((line) => line.includes('-->'));
    if (timingLineIndex === -1) continue;

    const timingLine = lines[timingLineIndex];
    const [rawStart, rawEndWithSettings] = timingLine.split('-->');
    if (!rawStart || !rawEndWithSettings) continue;

    // WebVTT can include positioning settings after the end timestamp (e.g., "00:05.000 align:start")
    const rawEnd = rawEndWithSettings.trim().split(/\s+/)[0];
    const startTime = parseSubtitleTimestamp(rawStart);
    const endTime = parseSubtitleTimestamp(rawEnd);

    if (startTime === null || endTime === null || endTime <= startTime) continue;

    const dialogueLines = lines.slice(timingLineIndex + 1);
    const text = stripCueMarkup(dialogueLines.join(' '));
    if (!text) continue;

    segments.push({
      id: generateId('seg'),
      startTime,
      endTime,
      text,
      status: 'keep',
      reason: `Imported from ${fileName}`,
      scriptLineIndex: null,
      source: 'manual',
    });
  }

  if (segments.length === 0) {
    return {
      segments: [],
      error: 'No valid SRT or VTT timestamped cues were found in this file.',
    };
  }

  segments.sort((a, b) => a.startTime - b.startTime);
  return { segments };
}
