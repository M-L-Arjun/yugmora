"""Static uploaded photo analysis with region extraction and multi-object detection."""

from __future__ import annotations
import base64
from io import BytesIO
from typing import Any, Dict
import cv2
import numpy as np
from PIL import Image

from detection import HybridObjectDetector


def analyze_uploaded_image_bytes(
    image_bytes: bytes,
    detector: HybridObjectDetector,
) -> Dict[str, Any]:
    """Decode uploaded image, run YOLO + OWLv2 + CLIP, and return boxes + optional crop thumbnails."""
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if bgr is None:
        raise ValueError("Invalid or unsupported image file. Use JPG, PNG, or WebP.")

    h, w = bgr.shape[:2]
    # Run full hybrid detection including OWLv2 open-vocabulary for uploaded photos
    objects = detector.detect_frame(bgr, enable_open_vocab=True)

    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    pil_img = Image.fromarray(rgb)

    for obj in objects:
        x1, y1, x2, y2 = obj["bounding_box"]
        if x2 > x1 + 4 and y2 > y1 + 4:
            crop = pil_img.crop((x1, y1, x2, y2))
            crop.thumbnail((240, 240))
            buf = BytesIO()
            crop.save(buf, format="JPEG", quality=80)
            obj["crop_data_url"] = f"data:image/jpeg;base64,{base64.b64encode(buf.getvalue()).decode('ascii')}"

    return {
        "width": w,
        "height": h,
        "objects": objects,
        "message": (
            f"Detected {len(objects)} object(s)."
            if objects
            else "No supported objects detected with sufficient confidence. Try a clearer angle or better lighting."
        ),
    }
