"""OCR Engine extracting visible text labels and bounding boxes."""

from __future__ import annotations
import logging
from typing import Any, Dict, List

import numpy as np

logger = logging.getLogger("axiom.guidance.ocr")


class ScreenOCREngine:
    """Optional pluggable OCR using EasyOCR when installed."""

    def __init__(self, languages: List[str] | None = None):
        self.languages = languages or ["en"]
        self._reader = None
        self.available = False
        self.backend_name = "none"

    def load(self) -> None:
        try:
            import easyocr  # type: ignore

            self._reader = easyocr.Reader(self.languages, gpu=False, verbose=False)
            self.available = True
            self.backend_name = "easyocr"
            logger.info("Loaded EasyOCR reader for %s", self.languages)
        except Exception as exc:
            self.available = False
            self.backend_name = "unavailable"
            logger.info("EasyOCR unavailable (%s); continuing with multimodal VLM text reading.", exc)

    def extract_text_regions(self, bgr: np.ndarray, max_items: int = 30) -> List[Dict[str, Any]]:
        if not self.available or self._reader is None:
            return []
        h, w = bgr.shape[:2]
        if h == 0 or w == 0:
            return []
        try:
            raw = self._reader.readtext(bgr, detail=1, paragraph=False)
        except Exception as exc:
            logger.warning("OCR readtext failed: %s", exc)
            return []

        results: List[Dict[str, Any]] = []
        for bbox, text, conf in raw:
            txt = str(text).strip()
            if not txt or float(conf) < 0.35:
                continue
            xs = [p[0] for p in bbox]
            ys = [p[1] for p in bbox]
            x1, x2 = max(0.0, min(xs) / w), min(1.0, max(xs) / w)
            y1, y2 = max(0.0, min(ys) / h), min(1.0, max(ys) / h)
            results.append(
                {
                    "text": txt,
                    "confidence": round(float(conf), 3),
                    "normalized_box": [round(y1, 4), round(x1, 4), round(y2, 4), round(x2, 4)],
                }
            )
            if len(results) >= max_items:
                break
        return results
