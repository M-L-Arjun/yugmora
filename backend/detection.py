"""Hybrid real-time object detection pipeline: Ultralytics YOLO + OWLv2 open-vocabulary + CLIP disambiguation."""

from __future__ import annotations
import logging
import os
from typing import Any, Dict, List
import cv2
import numpy as np
from PIL import Image

from classification import SecondaryClassifier
from model_registry import get_category, resolve_model_for_label
from tracking import compute_iou

logger = logging.getLogger("axiom.detection")

OPEN_VOCAB_PROMPTS = [
    "water bottle",
    "smartphone",
    "tablet computer",
    "laptop computer",
    "desktop monitor",
    "person",
    "pen",
    "cup",
    "book",
    "backpack",
    "keyboard",
    "computer mouse",
    "headphones",
    "earbuds",
    "smartwatch",
    "bluetooth speaker",
    "circuit board",
    "electric motor",
    "mechanical tool",
    "packaged product box",
]


def normalize_label(raw: str) -> str:
    s = raw.strip().lower()
    mapping = {
        "cell phone": "Smartphone",
        "mobile phone": "Smartphone",
        "tablet computer": "Tablet",
        "laptop computer": "Laptop",
        "notebook": "Laptop",
        "desktop monitor": "Monitor",
        "tv": "Monitor",
        "bottle": "Water Bottle",
        "mouse": "Computer Mouse",
        "bluetooth speaker": "Bluetooth Speaker",
        "wireless speaker": "Bluetooth Speaker",
        "circuit board": "Circuit Board",
        "electric motor": "Electric Motor",
        "mechanical tool": "Tool",
        "packaged product box": "Packaged Product",
    }
    return mapping.get(s, raw.strip().title())


class HybridObjectDetector:
    def __init__(self) -> None:
        self.device = "cpu"
        self.yolo_model = None
        self.owl_processor = None
        self.owl_model = None
        self.classifier: SecondaryClassifier | None = None
        self.status: Dict[str, Any] = {
            "yolo_loaded": False,
            "open_vocab_loaded": False,
            "classifier_loaded": False,
            "device": "cpu",
            "loading_stage": "initializing",
        }

        self.yolo_name = os.getenv("YOLO_MODEL", "yolov8s.pt")
        self.use_open_vocab = os.getenv("USE_OPEN_VOCAB", "true").lower() == "true"
        self.owl_name = os.getenv("OWLV2_MODEL", "google/owlv2-base-patch16-ensemble")
        self.use_classifier = os.getenv("USE_SECONDARY_CLASSIFIER", "true").lower() == "true"
        self.clip_name = os.getenv("CLIP_MODEL", "openai/clip-vit-base-patch32")
        self.conf_thresh = float(os.getenv("CONFIDENCE_THRESHOLD", "0.35"))
        self.owl_thresh = float(os.getenv("OPEN_VOCAB_THRESHOLD", "0.22"))
        self.max_detections = int(os.getenv("MAX_DETECTIONS", "12"))

    def load_models(self) -> None:
        try:
            import torch

            if torch.cuda.is_available():
                self.device = "cuda"
            elif hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
                self.device = "mps"
            else:
                self.device = "cpu"
        except Exception:
            self.device = "cpu"
        self.status["device"] = self.device

        # 1. Load Ultralytics YOLO
        self.status["loading_stage"] = "loading_yolo"
        try:
            from ultralytics import YOLO

            logger.info("Loading YOLO model %s on %s", self.yolo_name, self.device)
            self.yolo_model = YOLO(self.yolo_name)
            self.status["yolo_loaded"] = True
        except Exception as exc:
            logger.warning("YOLO model load failed: %s", exc)

        # 2. Load OWLv2 open-vocabulary detector
        if self.use_open_vocab:
            self.status["loading_stage"] = "loading_owlv2"
            try:
                from transformers import Owlv2ForObjectDetection, Owlv2Processor

                logger.info("Loading OWLv2 %s on %s", self.owl_name, self.device)
                self.owl_processor = Owlv2Processor.from_pretrained(self.owl_name)
                self.owl_model = Owlv2ForObjectDetection.from_pretrained(self.owl_name).to(self.device)
                self.owl_model.eval()
                self.status["open_vocab_loaded"] = True
            except Exception as exc:
                logger.warning("OWLv2 load failed (%s). Open-vocab detection disabled.", exc)

        # 3. Load CLIP secondary visual classifier
        if self.use_classifier:
            self.status["loading_stage"] = "loading_clip"
            self.classifier = SecondaryClassifier(self.clip_name, device=self.device)
            self.classifier.load()
            self.status["classifier_loaded"] = self.classifier.ready

        self.status["loading_stage"] = "ready"

    def detect_frame(
        self,
        bgr_frame: np.ndarray,
        enable_open_vocab: bool = False,
    ) -> List[Dict[str, Any]]:
        """Run object detection on an OpenCV BGR image and return structured object records."""
        h, w = bgr_frame.shape[:2]
        rgb = cv2.cvtColor(bgr_frame, cv2.COLOR_BGR2RGB)
        pil_img = Image.fromarray(rgb)
        raw_dets: List[Dict[str, Any]] = []

        # Primary fast detection via YOLO
        if self.yolo_model is not None:
            try:
                results = self.yolo_model.predict(
                    source=bgr_frame,
                    conf=self.conf_thresh,
                    verbose=False,
                    device=self.device,
                    max_det=self.max_detections,
                )
                for r in results:
                    names = r.names
                    for box in r.boxes:
                        xyxy = [int(round(v)) for v in box.xyxy[0].tolist()]
                        conf = float(box.conf[0].item())
                        cls_id = int(box.cls[0].item())
                        raw_label = str(names[cls_id])
                        raw_dets.append(
                            {
                                "label": normalize_label(raw_label),
                                "confidence": round(conf, 3),
                                "bounding_box": [
                                    max(0, xyxy[0]),
                                    max(0, xyxy[1]),
                                    min(w, xyxy[2]),
                                    min(h, xyxy[3]),
                                ],
                                "source": "yolo",
                            }
                        )
            except Exception as exc:
                logger.error("YOLO inference error: %s", exc)

        # Open-vocabulary OWLv2 pass (used for uploaded photos & periodic live sweeps)
        if enable_open_vocab and self.owl_model is not None and self.owl_processor is not None:
            try:
                import torch

                inputs = self.owl_processor(
                    text=[OPEN_VOCAB_PROMPTS],
                    images=pil_img,
                    return_tensors="pt",
                ).to(self.device)
                with torch.no_grad():
                    outputs = self.owl_model(**inputs)

                target_sizes = torch.tensor([[h, w]], device=self.device)
                processed = self.owl_processor.post_process_object_detection(
                    outputs=outputs,
                    threshold=self.owl_thresh,
                    target_sizes=target_sizes,
                )[0]

                for box, score, label_idx in zip(
                    processed["boxes"], processed["scores"], processed["labels"]
                ):
                    xyxy = [int(round(v)) for v in box.tolist()]
                    b = [max(0, xyxy[0]), max(0, xyxy[1]), min(w, xyxy[2]), min(h, xyxy[3])]
                    # Deduplicate heavily overlapping boxes already found by YOLO
                    if any(compute_iou(b, d["bounding_box"]) > 0.55 for d in raw_dets):
                        continue
                    prompt_label = OPEN_VOCAB_PROMPTS[int(label_idx)]
                    raw_dets.append(
                        {
                            "label": normalize_label(prompt_label),
                            "confidence": round(float(score.item()), 3),
                            "bounding_box": b,
                            "source": "owlv2",
                        }
                    )
            except Exception as exc:
                logger.error("OWLv2 inference error: %s", exc)

        # Secondary CLIP disambiguation & model registry mapping
        final_objects: List[Dict[str, Any]] = []
        for idx, det in enumerate(raw_dets[: self.max_detections], start=1):
            x1, y1, x2, y2 = det["bounding_box"]
            label = det["label"]
            conf = det["confidence"]
            uncertainty_note = None

            if self.classifier and self.classifier.ready and x2 - x1 > 18 and y2 - y1 > 18:
                crop = pil_img.crop((x1, y1, x2, y2))
                refined_label, clip_prob, note = self.classifier.disambiguate(crop, label)
                if refined_label != label and clip_prob > 0.55:
                    label = refined_label
                uncertainty_note = note

            is_person = label.lower() in ("person", "human")
            model_entry = None if is_person else resolve_model_for_label(label)

            final_objects.append(
                {
                    "id": idx,
                    "label": "Person" if is_person else label,
                    "confidence": conf,
                    "bounding_box": [x1, y1, x2, y2],
                    "normalized_box": [
                        round(y1 / max(1, h), 4),
                        round(x1 / max(1, w), 4),
                        round(y2 / max(1, h), 4),
                        round(x2 / max(1, w), 4),
                    ],
                    "category": get_category(label),
                    "model_available": model_entry is not None,
                    "model_id": model_entry["model_id"] if model_entry else None,
                    "supports_exploded_view": bool(model_entry["supports_exploded_view"]) if model_entry else False,
                    "uncertainty_note": uncertainty_note,
                    "evidence": "OBSERVED",
                    "detector": det["source"],
                }
            )

        return final_objects
