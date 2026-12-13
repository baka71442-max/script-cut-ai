from __future__ import annotations

import re
import uuid
from typing import List, Optional, Tuple

from rapidfuzz import fuzz

from schemas import EditingSettings, TranscriptSegment


FILLER_ONLY_PATTERN = re.compile(
    r"^(um+|uh+|ah+|er+|hmm+|like|okay|ok|wait|sorry|actually|hold on|let me try again)[.,!? ]*$",
    re.IGNORECASE,
)


def _normalize_text(text: str) -> str:
    lowered = text.lower()
    cleaned = re.sub(r"[^a-z0-9\s']", " ", lowered)
    return re.sub(r"\s+", " ", cleaned).strip()


def _split_script_into_units(script_text: str) -> List[str]:
    """Splits a pasted script into paragraph beats and sentence units for matching."""
    stripped = script_text.strip()
    if not stripped:
        return []

    paragraphs = [p.strip() for p in re.split(r"\n+", stripped) if p.strip()]
    return paragraphs


def _best_script_match(
    spoken_text: str,
    script_paragraphs: List[str],
    mode: str,
) -> Tuple[Optional[int], float]:
    """Returns (best_paragraph_index, score 0..100) comparing spoken text to script."""
    norm_spoken = _normalize_text(spoken_text)
    if not norm_spoken or not script_paragraphs:
        return None, 0.0

    best_idx: Optional[int] = None
    best_score = 0.0

    for idx, paragraph in enumerate(script_paragraphs):
        norm_para = _normalize_text(paragraph)
        if not norm_para:
            continue

        # Also score against individual sentences inside the paragraph so short spoken
        # Whisper segments match accurately against longer paragraphs.
        candidates = [norm_para] + [
            _normalize_text(s)
            for s in re.split(r"[.!?]+", paragraph)
            if len(_normalize_text(s)) >= 6
        ]

        para_best = 0.0
        for candidate in candidates:
            if mode == "exact-phrases":
                score = float(fuzz.ratio(norm_spoken, candidate))
                partial = float(fuzz.partial_ratio(norm_spoken, candidate))
                combined = 0.65 * score + 0.35 * partial
            else:
                token_set = float(fuzz.token_set_ratio(norm_spoken, candidate))
                partial = float(fuzz.partial_ratio(norm_spoken, candidate))
                combined = 0.6 * token_set + 0.4 * partial

            if combined > para_best:
                para_best = combined

        if para_best > best_score:
            best_score = para_best
            best_idx = idx

    return best_idx, round(best_score, 1)


def _repeat_similarity_threshold(sensitivity: str) -> float:
    if sensitivity == "conservative":
        return 82.0
    if sensitivity == "aggressive":
        return 62.0
    return 72.0


def _script_thresholds(strictness: str) -> Tuple[float, float]:
    """Returns (keep_threshold, review_threshold) on a 0..100 RapidFuzz scale."""
    if strictness == "relaxed":
        return 55.0, 32.0
    if strictness == "strict":
        return 76.0, 52.0
    return 65.0, 40.0


def analyze_segments_against_script(
    segments: List[TranscriptSegment],
    script_text: str,
    settings: EditingSettings,
) -> List[TranscriptSegment]:
    """
    Compares transcribed segments against the pasted script and returns ONLY suggestions
    (Keep, Review, or Remove). Never deletes video content automatically.

    - Likely repeated takes -> marked as Review suggestions.
    - Long pauses exceeding threshold -> inserted as Review suggestions.
    - Script mismatches / false starts -> flagged as Review or Remove suggestions.
    """
    if not segments:
        return []

    script_paragraphs = _split_script_into_units(script_text)
    has_script = len(script_paragraphs) > 0 and settings.matchSpokenWordsWithScript
    keep_thresh, review_thresh = _script_thresholds(settings.incorrectTakeStrictness)
    repeat_thresh = _repeat_similarity_threshold(settings.repeatedDialogueSensitivity)

    analyzed: List[TranscriptSegment] = [seg.model_copy(deep=True) for seg in segments]

    # Pass 1: Script matching & stumble / incorrect-take detection
    for seg in analyzed:
        norm = _normalize_text(seg.text)
        word_count = len(norm.split()) if norm else 0

        if settings.detectIncorrectTakes and FILLER_ONLY_PATTERN.match(seg.text.strip()):
            seg.status = "review" if settings.allowReviewBeforeExport else "remove"
            seg.reason = "Suggested cut: brief filler or false start"
            continue

        if has_script:
            best_idx, score = _best_script_match(
                seg.text, script_paragraphs, settings.scriptMatchMode
            )
            seg.scriptLineIndex = best_idx

            if score >= keep_thresh:
                seg.status = "keep"
                seg.reason = f"Matches script beat {(best_idx or 0) + 1} ({int(round(score))}% match)"
            elif score >= review_thresh:
                seg.status = "review"
                seg.reason = (
                    f"Partial script match ({int(round(score))}% vs beat {(best_idx or 0) + 1}) — review take"
                )
            else:
                if settings.detectIncorrectTakes and word_count <= 8:
                    seg.status = "remove"
                    seg.reason = (
                        f"Suggested remove: short off-script phrase ({int(round(score))}% script match)"
                    )
                else:
                    seg.status = "review"
                    seg.reason = (
                        f"Off-script or ad-lib dialogue ({int(round(score))}% script match) — review"
                    )
        else:
            seg.status = "keep"
            seg.reason = "Spoken segment (no script provided for matching)"

    # Pass 2: Detect likely repeated takes (look ahead up to 3 segments)
    # Earlier repeated takes are marked as Review suggestions so the creator decides.
    if settings.detectRepeatedDialogues and len(analyzed) > 1:
        for i in range(len(analyzed) - 1):
            current = analyzed[i]
            norm_curr = _normalize_text(current.text)
            if len(norm_curr.split()) < 3:
                continue

            lookahead_end = min(len(analyzed), i + 4)
            for j in range(i + 1, lookahead_end):
                later = analyzed[j]
                norm_later = _normalize_text(later.text)
                if len(norm_later.split()) < 3:
                    continue

                similarity = float(fuzz.token_set_ratio(norm_curr, norm_later))
                same_script_beat = (
                    has_script
                    and current.scriptLineIndex is not None
                    and current.scriptLineIndex == later.scriptLineIndex
                    and similarity >= max(55.0, repeat_thresh - 10.0)
                )

                if similarity >= repeat_thresh or same_script_beat:
                    current.status = "review"
                    current.reason = (
                        f"Likely repeated take ({int(round(similarity))}% similar to later take "
                        f"at {later.startTime:.1f}s) — review"
                    )
                    break

    # Pass 3: Detect long pauses between spoken segments as Review suggestions
    result: List[TranscriptSegment] = []
    threshold = float(settings.longPauseThresholdSeconds)

    for idx, seg in enumerate(analyzed):
        if idx == 0 and settings.detectLongPauses and seg.startTime >= threshold:
            gap = round(seg.startTime, 2)
            result.append(
                TranscriptSegment(
                    id=f"pause_{uuid.uuid4().hex[:8]}",
                    startTime=0.0,
                    endTime=seg.startTime,
                    text=f"[Opening pause — {gap:.1f}s silence]",
                    status="review",
                    reason=f"Long pause detected ({gap:.1f}s > {threshold:.1f}s threshold) — review",
                    scriptLineIndex=None,
                    source="whisper",
                )
            )
        elif idx > 0 and settings.detectLongPauses:
            prev_seg = analyzed[idx - 1]
            gap = round(seg.startTime - prev_seg.endTime, 2)
            if gap >= threshold:
                result.append(
                    TranscriptSegment(
                        id=f"pause_{uuid.uuid4().hex[:8]}",
                        startTime=prev_seg.endTime,
                        endTime=seg.startTime,
                        text=f"[Long pause — {gap:.1f}s silence]",
                        status="review",
                        reason=f"Long pause detected ({gap:.1f}s > {threshold:.1f}s threshold) — review",
                        scriptLineIndex=None,
                        source="whisper",
                    )
                )

        result.append(seg)

    result.sort(key=lambda item: item.startTime)
    return result
