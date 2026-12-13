from __future__ import annotations

from typing import List, Literal, Optional
from pydantic import BaseModel, Field, field_validator


CutStatus = Literal["keep", "review", "remove"]
SegmentSource = Literal["manual", "demo", "whisper"]
VideoRotation = Literal[0, 90, 180, 270]


class TranscriptWord(BaseModel):
    word: str
    startTime: float = Field(ge=0.0)
    endTime: float = Field(ge=0.0)
    confidence: Optional[float] = None


class TranscriptSegment(BaseModel):
    id: str
    startTime: float = Field(ge=0.0)
    endTime: float = Field(gt=0.0)
    text: str
    status: CutStatus = "keep"
    reason: Optional[str] = None
    scriptLineIndex: Optional[int] = None
    source: SegmentSource = "whisper"
    words: Optional[List[TranscriptWord]] = None

    @field_validator("endTime")
    @classmethod
    def validate_end_after_start(cls, end_time: float, info) -> float:
        start_time = info.data.get("startTime", 0.0)
        if end_time <= start_time:
            raise ValueError("endTime must be greater than startTime")
        return end_time


class KeepSegmentInput(BaseModel):
    id: Optional[str] = None
    startTime: float = Field(ge=0.0)
    endTime: float = Field(gt=0.0)
    status: CutStatus = "keep"

    @field_validator("endTime")
    @classmethod
    def validate_end_after_start(cls, end_time: float, info) -> float:
        start_time = info.data.get("startTime", 0.0)
        if end_time <= start_time:
            raise ValueError("endTime must be greater than startTime")
        return end_time


class EditingSettings(BaseModel):
    detectRepeatedDialogues: bool = True
    repeatedDialogueSensitivity: Literal["conservative", "balanced", "aggressive"] = "balanced"
    detectIncorrectTakes: bool = True
    incorrectTakeStrictness: Literal["relaxed", "standard", "strict"] = "standard"
    matchSpokenWordsWithScript: bool = True
    scriptMatchMode: Literal["exact-phrases", "semantic-meaning"] = "semantic-meaning"
    detectLongPauses: bool = True
    longPauseThresholdSeconds: float = Field(default=1.2, ge=0.3, le=10.0)
    allowReviewBeforeExport: bool = True


class ExportConfig(BaseModel):
    format: Literal["mp4"] = "mp4"
    resolution: Literal["source", "1080p", "4k"] = "1080p"
    frameRate: Literal["source", "24", "30", "60"] = "source"
    codec: Literal["h264", "h265"] = "h264"
    qualityPreset: Literal["high", "balanced", "draft"] = "high"
    normalizeAudio: bool = True
    includeReviewSegments: bool = False
    outputFileName: str = "scriptcut-edit"


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    ffmpegAvailable: bool
    ffmpegVersion: Optional[str] = None
    whisperModel: str
    device: str
    computeType: str
    modelLoaded: bool
    message: str


class AnalyzeResponse(BaseModel):
    segments: List[TranscriptSegment]
    detectedLanguage: Optional[str] = None
    audioDurationSeconds: float
    rotationApplied: VideoRotation
    warnings: List[str] = Field(default_factory=list)
