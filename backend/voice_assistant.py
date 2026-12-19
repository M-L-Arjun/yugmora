"""Optional local multilingual voice assistant helpers (Faster-Whisper / TTS)."""

from __future__ import annotations
import logging
import os
from typing import Any, Dict

logger = logging.getLogger("axiom.voice")

SUPPORTED_LANGUAGES = [
    "en", "te", "hi", "ta", "kn", "ml", "mr", "bn", "gu", "pa", "or", "ur"
]


class LocalVoiceService:
    def __init__(self) -> None:
        self.enabled = os.getenv("ENABLE_WHISPER", "false").lower() == "true"
        self.model_name = os.getenv("WHISPER_MODEL", "small")
        self.model = None

    def load(self) -> None:
        if not self.enabled:
            return
        try:
            from faster_whisper import WhisperModel

            self.model = WhisperModel(self.model_name, compute_type="auto")
            logger.info("Loaded Faster-Whisper model %s", self.model_name)
        except Exception as exc:
            logger.warning("Faster-Whisper unavailable: %s", exc)
            self.model = None

    def status(self) -> Dict[str, Any]:
        return {
            "whisper_enabled": self.enabled,
            "whisper_loaded": self.model is not None,
            "supported_languages": SUPPORTED_LANGUAGES,
        }
