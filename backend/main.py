from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
from pathlib import Path
from typing import List

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import ValidationError
from starlette.background import BackgroundTask

from schemas import (
    AnalyzeResponse,
    EditingSettings,
    ExportConfig,
    HealthResponse,
    KeepSegmentInput,
    VideoRotation,
)
from services.script_matching import analyze_segments_against_script
from services.transcription import (
    WHISPER_COMPUTE_TYPE,
    WHISPER_DEVICE,
    WHISPER_MODEL_SIZE,
    BackendDependencyError,
    check_ffmpeg,
    extract_audio_wav,
    is_whisper_model_loaded,
    transcribe_audio_file,
)
from services.video_export import export_keep_segments_to_mp4

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".mov"}
VALID_ROTATIONS = {0, 90, 180, 270}
CHUNK_SIZE_BYTES = 1024 * 1024  # 1 MB streaming write chunks

DEFAULT_LOCAL_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]


def _get_allowed_origins() -> List[str]:
    extra = os.getenv("ALLOWED_ORIGINS", "").strip()
    if not extra:
        return DEFAULT_LOCAL_ORIGINS
    custom = [origin.strip() for origin in extra.split(",") if origin.strip()]
    return list(dict.fromkeys([*DEFAULT_LOCAL_ORIGINS, *custom]))


app = FastAPI(
    title="ScriptCut AI Local Backend",
    description="100% local video transcription, script matching, and FFmpeg MP4 export service.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_get_allowed_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept"],
    expose_headers=["Content-Disposition"],
)


def _cleanup_dir(directory: Path) -> None:
    shutil.rmtree(directory, ignore_errors=True)


def _validate_rotation(rotation: int) -> VideoRotation:
    if rotation not in VALID_ROTATIONS:
        raise HTTPException(
            status_code=400,
            detail="Invalid rotation value. Must be 0, 90, 180, or 270 degrees.",
        )
    return rotation  # type: ignore[return-value]


def _safe_video_extension(filename: str | None) -> str:
    ext = Path(filename or "input.mp4").suffix.lower()
    if ext not in ALLOWED_VIDEO_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail="Unsupported video format. Please upload an .mp4 or .mov file.",
        )
    return ext


def _safe_output_filename(raw_name: str) -> str:
    base = Path(raw_name or "scriptcut-edit").stem
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", base).strip("-_")[:64]
    return f"{cleaned or 'scriptcut-edit'}.mp4"


async def _save_upload_to_temp(upload: UploadFile, destination: Path) -> None:
    with destination.open("wb") as out_file:
        while True:
            chunk = await upload.read(CHUNK_SIZE_BYTES)
            if not chunk:
                break
            out_file.write(chunk)
    await upload.close()


@app.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    ffmpeg_ok, ffmpeg_version = check_ffmpeg()
    if not ffmpeg_ok:
        return HealthResponse(
            status="degraded",
            ffmpegAvailable=False,
            ffmpegVersion=None,
            whisperModel=WHISPER_MODEL_SIZE,
            device=WHISPER_DEVICE,
            computeType=WHISPER_COMPUTE_TYPE,
            modelLoaded=is_whisper_model_loaded(),
            message=(
                "Local backend is running, but FFmpeg was not found on PATH. "
                "Install FFmpeg to enable audio extraction and MP4 export."
            ),
        )

    return HealthResponse(
        status="ok",
        ffmpegAvailable=True,
        ffmpegVersion=ffmpeg_version,
        whisperModel=WHISPER_MODEL_SIZE,
        device=WHISPER_DEVICE,
        computeType=WHISPER_COMPUTE_TYPE,
        modelLoaded=is_whisper_model_loaded(),
        message="Local backend ready (FFmpeg detected, faster-whisper configured).",
    )


@app.post("/analyze", response_model=AnalyzeResponse)
async def analyze_video(
    video: UploadFile = File(...),
    script_text: str = Form(""),
    rotation: int = Form(0),
    settings_json: str = Form("{}"),
) -> AnalyzeResponse:
    validated_rotation = _validate_rotation(rotation)
    ext = _safe_video_extension(video.filename)

    try:
        raw_settings = json.loads(settings_json) if settings_json.strip() else {}
        settings = EditingSettings.model_validate(raw_settings)
    except (json.JSONDecodeError, ValidationError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid editing settings JSON: {exc}") from exc

    temp_dir = Path(tempfile.mkdtemp(prefix="scriptcut_analyze_"))
    try:
        video_path = temp_dir / f"source{ext}"
        wav_path = temp_dir / "audio_16k_mono.wav"

        await _save_upload_to_temp(video, video_path)

        # Step 1: Extract audio locally with FFmpeg
        extract_audio_wav(video_path, wav_path)

        # Step 2: Transcribe with local faster-whisper (CPU int8, base model by default)
        raw_result = transcribe_audio_file(wav_path)

        # Step 3: Compare spoken transcript with pasted script and generate suggestions only
        suggested_segments = analyze_segments_against_script(
            segments=raw_result.segments,
            script_text=script_text,
            settings=settings,
        )

        warnings: List[str] = []
        if not script_text.strip():
            warnings.append(
                "No script text was provided. Spoken segments were transcribed and checked for pauses/repeats without script matching."
            )
        if not suggested_segments:
            warnings.append(
                "No spoken dialogue was detected in the audio track. Check the video volume or add segments manually."
            )

        return AnalyzeResponse(
            segments=suggested_segments,
            detectedLanguage=raw_result.detected_language,
            audioDurationSeconds=raw_result.duration_seconds,
            rotationApplied=validated_rotation,
            warnings=warnings,
        )
    except BackendDependencyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    finally:
        _cleanup_dir(temp_dir)


@app.post("/export")
async def export_video(
    video: UploadFile = File(...),
    segments_json: str = Form(...),
    rotation: int = Form(0),
    export_config_json: str = Form("{}"),
) -> FileResponse:
    validated_rotation = _validate_rotation(rotation)
    ext = _safe_video_extension(video.filename)

    try:
        raw_segments = json.loads(segments_json)
        if not isinstance(raw_segments, list):
            raise ValueError("segments_json must be a JSON array")
        parsed_segments = [KeepSegmentInput.model_validate(item) for item in raw_segments]
    except (json.JSONDecodeError, ValidationError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid segments payload: {exc}") from exc

    # Strictly enforce that ONLY user-approved Keep segments are exported
    keep_only = [seg for seg in parsed_segments if seg.status == "keep"]
    if not keep_only:
        raise HTTPException(
            status_code=400,
            detail="No user-approved Keep segments were selected. Mark at least one segment as Keep before exporting.",
        )

    try:
        raw_config = json.loads(export_config_json) if export_config_json.strip() else {}
        export_config = ExportConfig.model_validate(raw_config)
    except (json.JSONDecodeError, ValidationError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid export configuration: {exc}") from exc

    temp_dir = Path(tempfile.mkdtemp(prefix="scriptcut_export_"))
    try:
        input_path = temp_dir / f"source{ext}"
        safe_download_name = _safe_output_filename(export_config.outputFileName)
        output_path = temp_dir / safe_download_name

        await _save_upload_to_temp(video, input_path)

        export_keep_segments_to_mp4(
            input_video_path=input_path,
            output_mp4_path=output_path,
            keep_segments=keep_only,
            rotation=validated_rotation,
            export_config=export_config,
        )

        # Clean up temp files automatically after the MP4 file finishes streaming
        return FileResponse(
            path=str(output_path),
            media_type="video/mp4",
            filename=safe_download_name,
            background=BackgroundTask(_cleanup_dir, temp_dir),
        )
    except BackendDependencyError as exc:
        _cleanup_dir(temp_dir)
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except HTTPException:
        _cleanup_dir(temp_dir)
        raise
    except Exception as exc:
        _cleanup_dir(temp_dir)
        raise HTTPException(status_code=500, detail=str(exc)) from exc
