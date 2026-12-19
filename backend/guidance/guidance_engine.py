"""Orchestrator combining Capture, Change Detection, OCR, Reasoning, State & Recovery."""

from __future__ import annotations
import logging
from typing import Any, Dict, List

import numpy as np

from .ocr_engine import ScreenOCREngine
from .reasoning_engine import MultimodalReasoningEngine
from .state_tracking import GuidanceSessionMemory, GuidanceStep, VerificationStatus
from .visual_capture import FrameChangeDetector, resize_max

logger = logging.getLogger("axiom.guidance.engine")


class AxiomGuidanceEngine:
    def __init__(self):
        self.ocr = ScreenOCREngine()
        self.reasoning = MultimodalReasoningEngine()

    def load(self) -> None:
        self.ocr.load()

    def health(self) -> Dict[str, Any]:
        return {
            "ocr_available": self.ocr.available,
            "ocr_backend": self.ocr.backend_name,
            "vlm_configured": self.reasoning.configured,
            "vlm_provider": self.reasoning.provider_name,
        }

    def create_session(self, session_id: str) -> tuple[GuidanceSessionMemory, FrameChangeDetector]:
        return GuidanceSessionMemory(session_id=session_id), FrameChangeDetector()

    def _sanitize_annotations(self, raw_list: Any) -> List[Dict[str, Any]]:
        if not isinstance(raw_list, list):
            return []
        clean: List[Dict[str, Any]] = []
        for item in raw_list:
            if not isinstance(item, dict):
                continue
            box = item.get("normalized_box")
            conf = float(item.get("confidence", 0.0) or 0.0)
            if not isinstance(box, list) or len(box) != 4 or conf < 0.5:
                continue
            y1, x1, y2, x2 = [max(0.0, min(1.0, float(v))) for v in box]
            if (x2 - x1) < 0.015 or (y2 - y1) < 0.015:
                continue
            clean.append(
                {
                    "label": str(item.get("label", "Target")),
                    "normalized_box": [y1, x1, y2, x2],
                    "kind": str(item.get("kind", "target")),
                    "confidence": round(conf, 3),
                }
            )
        return clean

    def plan(
        self,
        session: GuidanceSessionMemory,
        change_detector: FrameChangeDetector,
        objective: str,
        language: str,
        input_mode: str,
        bgr: np.ndarray,
    ) -> Dict[str, Any]:
        resized = resize_max(bgr, 1024)
        change_detector.reset()
        change_detector.compute_change(resized)
        ocr_items = self.ocr.extract_text_regions(resized)

        plan_raw = self.reasoning.plan_task(objective, language, input_mode, resized, ocr_items)
        session.objective = objective
        session.language = language
        session.input_mode = input_mode
        session.observed_app = str(plan_raw.get("observed_app", ""))
        session.paused_sensitive = bool(plan_raw.get("sensitive_screen_detected", False))

        raw_steps = plan_raw.get("steps") or []
        steps: List[GuidanceStep] = []
        for idx, s in enumerate(raw_steps):
            if not isinstance(s, dict):
                continue
            steps.append(
                GuidanceStep(
                    index=idx,
                    objective=objective,
                    expected_start_state=str(s.get("expected_start_state", "")),
                    instruction=str(s.get("instruction", "")),
                    expected_result=str(s.get("expected_result", "")),
                )
            )
        session.steps = steps
        session.current_step_index = 0
        spoken = str(plan_raw.get("first_spoken_instruction", ""))
        session.should_speak(spoken, cooldown_sec=0.0)
        session.record_event("plan", spoken, "WAITING_FOR_ACTION")

        return {
            "type": "guidance_plan",
            "observed_app": session.observed_app,
            "screen_summary": str(plan_raw.get("screen_summary", "")),
            "sensitive_screen_detected": session.paused_sensitive,
            "sensitive_reason": str(plan_raw.get("sensitive_reason", "")),
            "requires_human_supervision": bool(plan_raw.get("requires_human_supervision", False)),
            "ocr_count": len(ocr_items),
            "steps": [s.to_dict() for s in session.steps],
            "current_step_index": session.current_step_index,
            "spoken_message": spoken,
            "annotations": [] if session.paused_sensitive else self._sanitize_annotations(plan_raw.get("annotations")),
            "session": session.to_dict(),
        }

    def verify_frame(
        self,
        session: GuidanceSessionMemory,
        change_detector: FrameChangeDetector,
        bgr: np.ndarray,
        force: bool = False,
    ) -> Dict[str, Any]:
        step = session.current_step
        if step is None:
            return {"type": "skipped", "reason": "no_active_step"}

        resized = resize_max(bgr, 1024)
        changed, score = change_detector.should_process(resized)
        if not changed and not force:
            return {"type": "unchanged", "change_score": score}

        ocr_items = self.ocr.extract_text_regions(resized)
        res = self.reasoning.verify_step(session.objective, session.language, step.to_dict(), resized, ocr_items)

        session.paused_sensitive = bool(res.get("sensitive_screen_detected", False))
        session.observed_app = str(res.get("observed_app", session.observed_app))

        status_str = str(res.get("verification_status", "WAITING_FOR_ACTION"))
        try:
            status = VerificationStatus(status_str)
        except ValueError:
            status = VerificationStatus.WAITING_FOR_ACTION

        step.actual_observed_result = str(res.get("actual_observed_result", ""))
        step.verification_status = status
        step.recovery_instruction = str(res.get("recovery_instruction", ""))

        advance = bool(res.get("advance_step", False)) and not session.paused_sensitive
        if status in (VerificationStatus.CORRECT_ACTION, VerificationStatus.TASK_COMPLETED) and advance:
            step.completed = True
            if session.current_step_index + 1 < len(session.steps):
                session.current_step_index += 1

        spoken = str(res.get("next_spoken_message", ""))
        should_speak = bool(res.get("should_speak", True)) and session.should_speak(spoken)
        session.record_event("verify", spoken or status.value, status.value)

        return {
            "type": "guidance_verification",
            "change_score": score,
            "observed_app": session.observed_app,
            "verification_status": status.value,
            "actual_observed_result": step.actual_observed_result,
            "sensitive_screen_detected": session.paused_sensitive,
            "sensitive_reason": str(res.get("sensitive_reason", "")),
            "mistake_detected": bool(res.get("mistake_detected", False)),
            "mistake_explanation": str(res.get("mistake_explanation", "")),
            "recovery_instruction": step.recovery_instruction,
            "spoken_message": spoken,
            "should_speak": should_speak,
            "current_step_index": session.current_step_index,
            "steps": [s.to_dict() for s in session.steps],
            "annotations": [] if session.paused_sensitive else self._sanitize_annotations(res.get("annotations")),
            "session": session.to_dict(),
        }
