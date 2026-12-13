from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import List

from schemas import ExportConfig, KeepSegmentInput, VideoRotation
from services.transcription import BackendDependencyError


def _has_audio_stream(video_path: Path) -> bool:
    """Checks via ffprobe whether the source video contains an audio stream."""
    ffprobe_path = shutil.which("ffprobe")
    if not ffprobe_path:
        # Assume standard talking-head videos have audio if ffprobe isn't installed separately
        return True

    result = subprocess.run(
        [
            ffprobe_path,
            "-v",
            "error",
            "-select_streams",
            "a",
            "-show_entries",
            "stream=codec_type",
            "-of",
            "csv=p=0",
            str(video_path),
        ],
        capture_output=True,
        text=True,
        shell=False,
        check=False,
    )
    return result.returncode == 0 and bool(result.stdout.strip())


def _crf_for_export(codec: str, quality_preset: str) -> str:
    if codec == "h265":
        if quality_preset == "high":
            return "20"
        if quality_preset == "balanced":
            return "24"
        return "28"
    if quality_preset == "high":
        return "18"
    if quality_preset == "balanced":
        return "21"
    return "26"


def export_keep_segments_to_mp4(
    input_video_path: Path,
    output_mp4_path: Path,
    keep_segments: List[KeepSegmentInput],
    rotation: VideoRotation,
    export_config: ExportConfig,
) -> Path:
    """
    Trims and concatenates ONLY user-approved Keep segments into an MP4 file using FFmpeg,
    applying the selected rotation (0 / 90 / 180 / 270) before scaling.
    """
    ffmpeg_path = shutil.which("ffmpeg")
    if not ffmpeg_path:
        raise BackendDependencyError(
            "FFmpeg was not found on your system PATH. Install FFmpeg and restart your terminal "
            "to export MP4 files locally."
        )

    ordered_clips = sorted(keep_segments, key=lambda seg: seg.startTime)
    if not ordered_clips:
        raise ValueError("No Keep segments were provided for export.")

    has_audio = _has_audio_stream(input_video_path)

    filter_parts: List[str] = []
    concat_inputs: List[str] = []

    for idx, clip in enumerate(ordered_clips):
        start = f"{clip.startTime:.3f}"
        end = f"{clip.endTime:.3f}"
        filter_parts.append(f"[0:v]trim=start={start}:end={end},setpts=PTS-STARTPTS[v{idx}]")
        if has_audio:
            filter_parts.append(f"[0:a]atrim=start={start}:end={end},asetpts=PTS-STARTPTS[a{idx}]")
            concat_inputs.append(f"[v{idx}][a{idx}]")
        else:
            concat_inputs.append(f"[v{idx}]")

    # Apply rotation BEFORE resolution scaling so portrait/landscape output is never cropped
    video_post_filters: List[str] = []
    if rotation == 90:
        video_post_filters.append("transpose=1")
    elif rotation == 180:
        video_post_filters.append("transpose=1,transpose=1")
    elif rotation == 270:
        video_post_filters.append("transpose=2")

    if export_config.resolution == "1080p":
        video_post_filters.append("scale=-2:1080")
    elif export_config.resolution == "4k":
        video_post_filters.append("scale=-2:2160")

    if export_config.frameRate in ("24", "30", "60"):
        video_post_filters.append(f"fps={export_config.frameRate}")

    concat_v_out = "[vcat]" if video_post_filters else "[outv]"
    concat_a_out = "[acat]" if (has_audio and export_config.normalizeAudio) else "[outa]"

    if has_audio:
        filter_parts.append(
            f"{''.join(concat_inputs)}concat=n={len(ordered_clips)}:v=1:a=1{concat_v_out}{concat_a_out}"
        )
    else:
        filter_parts.append(
            f"{''.join(concat_inputs)}concat=n={len(ordered_clips)}:v=1:a=0{concat_v_out}"
        )

    if video_post_filters:
        filter_parts.append(f"[vcat]{','.join(video_post_filters)}[outv]")

    if has_audio and export_config.normalizeAudio:
        filter_parts.append("[acat]loudnorm=I=-14:TP=-1.5:LRA=11[outa]")

    filter_complex = ";".join(filter_parts)

    v_codec = "libx265" if export_config.codec == "h265" else "libx264"
    crf = _crf_for_export(export_config.codec, export_config.qualityPreset)
    preset = "veryfast" if export_config.qualityPreset == "draft" else "medium"

    cmd = [
        ffmpeg_path,
        "-y",
        "-i",
        str(input_video_path),
        "-filter_complex",
        filter_complex,
        "-map",
        "[outv]",
    ]

    if has_audio:
        cmd.extend(["-map", "[outa]"])

    cmd.extend(
        [
            "-c:v",
            v_codec,
            "-preset",
            preset,
            "-crf",
            crf,
            "-pix_fmt",
            "yuv420p",
        ]
    )

    if has_audio:
        cmd.extend(["-c:a", "aac", "-b:a", "192k"])

    cmd.extend(["-movflags", "+faststart", str(output_mp4_path)])

    result = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        shell=False,
        check=False,
    )

    if result.returncode != 0 or not output_mp4_path.exists():
        stderr_tail = (result.stderr or "").strip().splitlines()[-6:]
        detail = " ".join(stderr_tail) if stderr_tail else "FFmpeg exited with a non-zero status."
        raise RuntimeError(f"FFmpeg MP4 export failed: {detail}")

    return output_mp4_path
