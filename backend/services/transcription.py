from __future__ import annotations

import os
import shutil
import subprocess
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional, Tuple

from schemas import TranscriptSegment, TranscriptWord

# Default lightweight configuration tuned for 8 GB RAM Intel i5 laptops (CPU int8)
WHISPER_MODEL_SIZE = os.getenv("WHISPER_MODEL", "base")
WHISPER_DEVICE = os.getenv("WHISPER_DEVICE", "cpu")
WHISPER_COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8")

_cached_model = None


class BackendDependencyError(RuntimeError):
    """Raised when FFmpeg or the local Whisper model is missing or fails to initialize."""


def check_ffmpeg() -> Tuple[bool, Optional[str]]:
    """Checks whether ffmpeg is installed and available on the system PATH."""
    ffmpeg_path = shutil.which("ffmpeg")
    if not ffmpeg_path:
        return False, None

    try:
        result = subprocess.run(
            [ffmpeg_path, "-version"],
            capture_output=True,
            text=True,
            timeout=5,
            shell=False,
            check=False,
        )
        if result.returncode == 0 and result.stdout:
            first_line = result.stdout.splitlines()[0].strip()
            return True, first_line
    except Exception:
        return True, "ffmpeg (version check timed out)"

    return True, "ffmpeg"


def is_whisper_model_loaded() -> bool:
    return _cached_model is not None


def get_whisper_model():
    """Lazily loads and caches the local faster-whisper model (CPU int8 by default)."""
    global _cached_model
    if _cached_model is not None:
        return _cached_model

    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise BackendDependencyError(
            "faster-whisper is not installed in this Python environment. "
            "Activate your virtual environment and run: pip install -r requirements.txt"
        ) from exc

    try:
        cpu_threads = max(1, min(4, (os.cpu_count() or 4)))
        _cached_model = WhisperModel(
            WHISPER_MODEL_SIZE,
            device=WHISPER_DEVICE,
            compute_type=WHISPER_COMPUTE_TYPE,
            cpu_threads=cpu_threads,
        )
        return _cached_model
    except Exception as exc:
        raise BackendDependencyError(
            f"Could not load the local faster-whisper '{WHISPER_MODEL_SIZE}' model. "
            "On the first run, an internet connection is needed once to download the model weights "
            f"(~145 MB for 'base'). Details: {exc}"
        ) from exc


def extract_audio_wav(video_path: Path, output_wav_path: Path) -> None:
    """Extracts a 16 kHz mono WAV audio track from the uploaded video using FFmpeg."""
    ffmpeg_path = shutil.which("ffmpeg")
    if not ffmpeg_path:
        raise BackendDependencyError(
            "FFmpeg was not found on your system PATH. Install FFmpeg and restart your terminal "
            "so ScriptCut AI can extract audio from videos."
        )

    cmd = [
        ffmpeg_path,
        "-y",
        "-i",
        str(video_path),
        "-vn",
        "-acodec",
        "pcm_s16le",
        "-ar",
        "16000",
        "-ac",
        "1",
        str(output_wav_path),
    ]

    result = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        shell=False,
        check=False,
    )

    if result.returncode != 0 or not output_wav_path.exists():
        stderr_tail = (result.stderr or "").strip().splitlines()[-4:]
        detail = " ".join(stderr_tail) if stderr_tail else "Unknown FFmpeg audio extraction error."
        raise RuntimeError(
            f"FFmpeg could not extract an audio track from this video. "
            f"Verify that the file is a valid MP4/MOV with audio. ({detail})"
        )


@dataclass
class RawTranscriptionResult:
    segments: List[TranscriptSegment]
    detected_language: Optional[str]
    duration_seconds: float


def transcribe_audio_file(wav_path: Path) -> RawTranscriptionResult:
    """Runs local faster-whisper transcription with word-level timestamps."""
    model = get_whisper_model()

    try:
        segments_iter, info = model.transcribe(
            str(wav_path),
            beam_size=1,
            word_timestamps=True,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 400},
        )

        transcript_segments: List[TranscriptSegment] = []
        for seg in segments_iter:
            text = (seg.text or "").strip()
            start = round(max(0.0, float(seg.start)), 2)
            end = round(max(start + 0.05, float(seg.end)), 2)
            if not text:
                continue

            words_list: List[TranscriptWord] = []
            if getattr(seg, "words", None):
                for w in seg.words:
                    w_text = (getattr(w, "word", "") or "").strip()
                    if not w_text:
                        continue
                    w_start = round(max(0.0, float(w.start)), 2)
                    w_end = round(max(w_start + 0.02, float(w.end)), 2)
                    w_prob = getattr(w, "probability", None)
                    words_list.append(
                        TranscriptWord(
                            word=w_text,
                            startTime=w_start,
                            endTime=w_end,
                            confidence=round(float(w_prob), 3) if w_prob is not None else None,
                        )
                    )

            transcript_segments.append(
                TranscriptSegment(
                    id=f"wh_{uuid.uuid4().hex[:10]}",
                    startTime=start,
                    endTime=end,
                    text=text,
                    status="keep",
                    reason="Transcribed locally with faster-whisper",
                    scriptLineIndex=None,
                    source="whisper",
                    words=words_list if words_list else None,
                )
            )

        duration = round(float(getattr(info, "duration", 0.0) or 0.0), 2)
        if duration <= 0.0 and transcript_segments:
            duration = transcript_segments[-1].endTime

        language = getattr(info, "language", None)
        return RawTranscriptionResult(
            segments=transcript_segments,
            detected_language=language,
            duration_seconds=duration,
        )
    except BackendDependencyError:
        raise
    except Exception as exc:
        raise RuntimeError(f"Local Whisper transcription failed: {exc}") from exc
