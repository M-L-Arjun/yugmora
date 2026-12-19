"""IoU + centroid multi-object tracker to stabilize labels and eliminate flickering across frames."""

from __future__ import annotations
from dataclasses import dataclass, field
from typing import Dict, List, Tuple


def compute_iou(box_a: List[int], box_b: List[int]) -> float:
    ax1, ay1, ax2, ay2 = box_a
    bx1, by1, bx2, by2 = box_b
    inter_x1 = max(ax1, bx1)
    inter_y1 = max(ay1, by1)
    inter_x2 = min(ax2, bx2)
    inter_y2 = min(ay2, by2)
    inter_w = max(0, inter_x2 - inter_x1)
    inter_h = max(0, inter_y2 - inter_y1)
    inter_area = inter_w * inter_h
    area_a = max(1, (ax2 - ax1) * (ay2 - ay1))
    area_b = max(1, (bx2 - bx1) * (by2 - by1))
    return inter_area / float(area_a + area_b - inter_area)


@dataclass
class TrackState:
    tracking_id: int
    bbox: List[float]
    label_votes: Dict[str, float] = field(default_factory=dict)
    confidence: float = 0.0
    category: str = "General Object"
    model_id: str | None = None
    missing_frames: int = 0

    def dominant_label(self) -> str:
        if not self.label_votes:
            return "Unknown Object"
        return max(self.label_votes.items(), key=lambda kv: kv[1])[0]


class ObjectTracker:
    def __init__(self, iou_threshold: float = 0.3, max_missing: int = 4) -> None:
        self.iou_threshold = iou_threshold
        self.max_missing = max_missing
        self._next_id = 1
        self._tracks: Dict[int, TrackState] = {}

    def reset(self) -> None:
        self._tracks.clear()

    def update(self, detections: List[Dict]) -> List[Dict]:
        """Update tracks with raw detections [{label, confidence, bounding_box, category, model_id}]."""
        matched_tracks = set()
        results: List[Dict] = []

        for det in detections:
            box = [int(v) for v in det["bounding_box"]]
            best_tid = None
            best_iou = self.iou_threshold

            for tid, tr in self._tracks.items():
                if tid in matched_tracks:
                    continue
                iou = compute_iou([int(v) for v in tr.bbox], box)
                if iou > best_iou:
                    best_iou = iou
                    best_tid = tid

            if best_tid is not None:
                tr = self._tracks[best_tid]
                matched_tracks.add(best_tid)
                # Exponential smoothing to reduce box jitter
                alpha = 0.65
                tr.bbox = [
                    alpha * box[i] + (1 - alpha) * tr.bbox[i] for i in range(4)
                ]
                tr.missing_frames = 0
                # Decay previous votes slightly so label switches respond rapidly when objects change
                for k in list(tr.label_votes.keys()):
                    tr.label_votes[k] *= 0.6
                lbl = str(det["label"])
                tr.label_votes[lbl] = tr.label_votes.get(lbl, 0.0) + float(det["confidence"])
                tr.confidence = round(0.6 * float(det["confidence"]) + 0.4 * tr.confidence, 3)
                tr.category = det.get("category", tr.category)
                tr.model_id = det.get("model_id", tr.model_id)
            else:
                tid = self._next_id
                self._next_id += 1
                lbl = str(det["label"])
                tr = TrackState(
                    tracking_id=tid,
                    bbox=[float(v) for v in box],
                    label_votes={lbl: float(det["confidence"])},
                    confidence=round(float(det["confidence"]), 3),
                    category=det.get("category", "General Object"),
                    model_id=det.get("model_id"),
                )
                self._tracks[tid] = tr
                matched_tracks.add(tid)

            stable_label = tr.dominant_label()
            enriched = dict(det)
            enriched.update(
                {
                    "tracking_id": tr.tracking_id,
                    "label": stable_label,
                    "confidence": tr.confidence,
                    "bounding_box": [int(round(v)) for v in tr.bbox],
                }
            )
            results.append(enriched)

        # Increment & prune missing tracks so stale detections clear promptly
        for tid in list(self._tracks.keys()):
            if tid not in matched_tracks:
                self._tracks[tid].missing_frames += 1
                if self._tracks[tid].missing_frames > self.max_missing:
                    del self._tracks[tid]

        return results
