"""Task State Tracking & Session Memory Engine."""

from __future__ import annotations
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Dict, List, Optional
import time


class VerificationStatus(str, Enum):
    WAITING_FOR_ACTION = "WAITING_FOR_ACTION"
    CORRECT_ACTION = "CORRECT_ACTION"
    INCORRECT_ACTION = "INCORRECT_ACTION"
    PARTIALLY_COMPLETED = "PARTIALLY_COMPLETED"
    UNEXPECTED_STATE = "UNEXPECTED_STATE"
    INSUFFICIENT_VISUAL_INFORMATION = "INSUFFICIENT_VISUAL_INFORMATION"
    TASK_COMPLETED = "TASK_COMPLETED"


@dataclass
class GuidanceStep:
    index: int
    objective: str
    expected_start_state: str
    instruction: str
    expected_result: str
    actual_observed_result: str = ""
    verification_status: VerificationStatus = VerificationStatus.WAITING_FOR_ACTION
    recovery_instruction: str = ""
    completed: bool = False

    def to_dict(self) -> Dict[str, Any]:
        return {
            "index": self.index,
            "objective": self.objective,
            "expected_start_state": self.expected_start_state,
            "instruction": self.instruction,
            "expected_result": self.expected_result,
            "actual_observed_result": self.actual_observed_result,
            "verification_status": self.verification_status.value,
            "recovery_instruction": self.recovery_instruction,
            "completed": self.completed,
        }


@dataclass
class GuidanceSessionMemory:
    session_id: str
    objective: str = ""
    language: str = "auto"
    input_mode: str = "camera"
    steps: List[GuidanceStep] = field(default_factory=list)
    current_step_index: int = 0
    observed_app: str = ""
    last_spoken_text: str = ""
    last_spoken_ts: float = 0.0
    paused_sensitive: bool = False
    history: List[Dict[str, Any]] = field(default_factory=list)

    @property
    def current_step(self) -> Optional[GuidanceStep]:
        if 0 <= self.current_step_index < len(self.steps):
            return self.steps[self.current_step_index]
        return None

    def record_event(self, kind: str, message: str, status: str) -> None:
        self.history.append(
            {
                "timestamp": round(time.time(), 2),
                "kind": kind,
                "message": message,
                "status": status,
                "step_index": self.current_step_index,
            }
        )
        if len(self.history) > 40:
            self.history = self.history[-40:]

    def should_speak(self, candidate: str, cooldown_sec: float = 5.0) -> bool:
        text = candidate.strip()
        if not text:
            return False
        now = time.monotonic()
        if text == self.last_spoken_text and (now - self.last_spoken_ts) < cooldown_sec * 2:
            return False
        if (now - self.last_spoken_ts) < cooldown_sec and text != self.last_spoken_text:
            return True
        self.last_spoken_text = text
        self.last_spoken_ts = now
        return True

    def to_dict(self) -> Dict[str, Any]:
        return {
            "session_id": self.session_id,
            "objective": self.objective,
            "language": self.language,
            "input_mode": self.input_mode,
            "observed_app": self.observed_app,
            "current_step_index": self.current_step_index,
            "paused_sensitive": self.paused_sensitive,
            "steps": [s.to_dict() for s in self.steps],
            "history": self.history[-12:],
        }
