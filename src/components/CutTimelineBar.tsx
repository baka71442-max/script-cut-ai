import { useRef } from 'react';
import type { TranscriptSegment } from '../types/project';
import { formatTimecode } from '../utils/formatters';

interface CutTimelineBarProps {
  segments: TranscriptSegment[];
  totalDuration: number;
  currentTime: number;
  markIn: number | null;
  markOut: number | null;
  activeSegmentId: string | null;
  selectedSegmentId?: string | null;
  onSeek: (time: number) => void;
  onSelectSegment: (segment: TranscriptSegment) => void;
}

export function CutTimelineBar({
  segments,
  totalDuration,
  currentTime,
  markIn,
  markOut,
  activeSegmentId,
  selectedSegmentId = null,
  onSeek,
  onSelectSegment,
}: CutTimelineBarProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const safeDuration = Math.max(1, totalDuration);

  const computeTimeFromPointer = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Number((ratio * safeDuration).toFixed(2));
  };

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    onSeek(computeTimeFromPointer(e.clientX));
  };

  const playheadPct = Math.max(0, Math.min(100, (currentTime / safeDuration) * 100));

  const hasSelectionRange =
    markIn !== null && markOut !== null && markOut > markIn;
  const rangeLeftPct = hasSelectionRange ? (markIn / safeDuration) * 100 : 0;
  const rangeWidthPct = hasSelectionRange
    ? Math.min(100 - rangeLeftPct, ((markOut - markIn) / safeDuration) * 100)
    : 0;

  return (
    <div className="rounded-xl border border-[#262A33] bg-[#131519] p-4">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[#F4F4F5]">Timeline</span>
          <span className="text-[#71717A]">Click anywhere to scrub or click a clip to jump</span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[#A1A1AA]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-[#10B981]/80" aria-hidden="true" />
            Keep
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-[#F59E0B]/80" aria-hidden="true" />
            Review
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-[#F43F5E]/70" aria-hidden="true" />
            Remove
          </span>
        </div>
      </div>

      {/* Scrub Track */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Video cut timeline scrubber"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        aria-valuenow={Math.round(currentTime)}
        onClick={handleTrackClick}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            onSeek(Math.min(safeDuration, currentTime + 2));
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            onSeek(Math.max(0, currentTime - 2));
          }
        }}
        className="relative h-14 w-full cursor-pointer select-none overflow-hidden rounded-lg border border-[#262A33] bg-[#0B0C0E]"
      >
        {/* Segment Blocks */}
        {segments.map((seg) => {
          const left = Math.max(0, Math.min(100, (seg.startTime / safeDuration) * 100));
          const width = Math.max(
            0.8,
            Math.min(100 - left, ((seg.endTime - seg.startTime) / safeDuration) * 100)
          );
          const isPlayingHere = seg.id === activeSegmentId;
          const isSelected = seg.id === selectedSegmentId;
          const isHighlighted = isPlayingHere || isSelected;

          const fillClass =
            seg.status === 'keep'
              ? isHighlighted
                ? 'bg-[#10B981]/50 border-[#10B981]'
                : 'bg-[#10B981]/28 border-[#10B981]/60 hover:bg-[#10B981]/42'
              : seg.status === 'review'
              ? isHighlighted
                ? 'bg-[#F59E0B]/50 border-[#F59E0B]'
                : 'bg-[#F59E0B]/28 border-[#F59E0B]/60 hover:bg-[#F59E0B]/42'
              : isHighlighted
              ? 'bg-[#F43F5E]/45 border-[#F43F5E]'
              : 'bg-[#F43F5E]/24 border-[#F43F5E]/50 hover:bg-[#F43F5E]/35';

          return (
            <button
              key={seg.id}
              type="button"
              title={`${seg.status.toUpperCase()} (${formatTimecode(seg.startTime, true)} – ${formatTimecode(seg.endTime, true)}): ${seg.text}`}
              onClick={(e) => {
                e.stopPropagation();
                onSelectSegment(seg);
              }}
              style={{ left: `${left}%`, width: `${width}%` }}
              className={`absolute top-1.5 bottom-1.5 rounded-xs border transition-colors ${fillClass} ${
                isSelected ? 'ring-1 ring-[#38BDF8]' : ''
              }`}
            />
          );
        })}

        {/* Pending In/Out Marker Selection Overlay */}
        {hasSelectionRange ? (
          <div
            style={{ left: `${rangeLeftPct}%`, width: `${rangeWidthPct}%` }}
            className="pointer-events-none absolute inset-y-0 border-x-2 border-[#38BDF8] bg-[#38BDF8]/15"
          />
        ) : markIn !== null ? (
          <div
            style={{ left: `${Math.min(100, (markIn / safeDuration) * 100)}%` }}
            className="pointer-events-none absolute inset-y-0 w-0.5 bg-[#38BDF8]"
          />
        ) : null}

        {/* Playhead Needle */}
        <div
          style={{ left: `${playheadPct}%` }}
          className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-[#38BDF8] shadow-[0_0_8px_rgba(56,189,248,0.6)]"
        >
          <div className="absolute -left-1.5 top-0 h-2.5 w-3.5 rounded-b-xs bg-[#38BDF8]" />
        </div>
      </div>

      {/* Ruler Ticks */}
      <div className="mt-2 flex items-center justify-between font-mono text-[11px] tabular-nums text-[#71717A]">
        <span>00:00</span>
        <span>{formatTimecode(safeDuration * 0.25)}</span>
        <span>{formatTimecode(safeDuration * 0.5)}</span>
        <span>{formatTimecode(safeDuration * 0.75)}</span>
        <span>{formatTimecode(safeDuration)}</span>
      </div>
    </div>
  );
}
