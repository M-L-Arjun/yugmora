"""Visual Capture & Screen-Change Detection module (OpenCV)."""

from __future__ import annotations
import base64
from typing import Optional, Tuple

import cv2
import numpy as np


def decode_base64_frame(data_url_or_b64: str) -> Optional[np.ndarray]:
    if not data_url_or_b64:
        return None
    raw = data_url_or_b64.split(",", 1)[-1]
    try:
        data = base64.b64decode(raw)
        arr = np.frombuffer(data, dtype=np.uint8)
        return cv2.imdecode(arr, cv2.IMREAD_COLOR)
    except Exception:
        return None


def resize_max(bgr: np.ndarray, max_dim: int = 1024) -> np.ndarray:
    h, w = bgr.shape[:2]
    longest = max(h, w)
    if longest <= max_dim:
        return bgr
    scale = max_dim / float(longest)
    return cv2.resize(bgr, (max(1, int(w * scale)), max(1, int(h * scale))), interpolation=cv2.INTER_AREA)


class FrameChangeDetector:
    """Computes normalized pixel difference on downsampled grayscale frames
    to avoid redundant VLM/OCR inference on unchanged screens."""

    def __init__(self, threshold: float = 0.032, thumb_size: Tuple[int, int] = (96, 54)):
        self.threshold = threshold
        self.thumb_size = thumb_size
        self._prev_gray: Optional[np.ndarray] = None

    def compute_change(self, bgr: np.ndarray) -> float:
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        thumb = cv2.resize(gray, self.thumb_size, interpolation=cv2.INTER_AREA)
        thumb = cv2.GaussianBlur(thumb, (5, 5), 0)

        if self._prev_gray is None:
            self._prev_gray = thumb
            return 1.0

        diff = cv2.absdiff(self._prev_gray, thumb)
        score = float(np.mean(diff) / 255.0)
        if score >= self.threshold:
            self._prev_gray = thumb
        return score

    def should_process(self, bgr: np.ndarray) -> Tuple[bool, float]:
        score = self.compute_change(bgr)
        return score >= self.threshold, round(score, 4)

    def reset(self) -> None:
        self._prev_gray = None
