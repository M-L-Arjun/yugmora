"""Multimodal Reasoning, Task Planning, Action Verification & Mistake Recovery.

Calls a real configured multimodal VLM endpoint (Gemini API via GEMINI_API_KEY
if set, or an optional OpenAI-compatible VLM URL such as local Ollama/vLLM).
Never fabricates hardcoded application scripts.
"""

from __future__ import annotations
import base64
import json
import logging
import os
from typing import Any, Dict, List
import urllib.request

import cv2
import numpy as np

logger = logging.getLogger("axiom.guidance.reasoning")


def _encode_jpeg_b64(bgr: np.ndarray, quality: int = 75) -> str:
    ok, buf = cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        return ""
    return base64.b64encode(buf.tobytes()).decode("ascii")


def _extract_json(text: str) -> Dict[str, Any]:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else {}
    except Exception:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start >= 0 and end > start:
            try:
                parsed = json.loads(cleaned[start : end + 1])
                return parsed if isinstance(parsed, dict) else {}
            except Exception:
                return {}
    return {}


class MultimodalReasoningEngine:
    """Routes visual task planning & verification to a real configured VLM."""

    def __init__(self):
        self.gemini_api_key = os.getenv("GEMINI_API_KEY", "").strip()
        self.gemini_model = os.getenv("GUIDANCE_GEMINI_MODEL", "gemini-2.5-flash")
        self.vlm_base_url = os.getenv("VLM_BASE_URL", "").strip().rstrip("/")
        self.vlm_model = os.getenv("VLM_MODEL", "llava")

    @property
    def configured(self) -> bool:
        return bool(
            (self.gemini_api_key and self.gemini_api_key != "MY_GEMINI_API_KEY")
            or self.vlm_base_url
        )

    @property
    def provider_name(self) -> str:
        if self.gemini_api_key and self.gemini_api_key != "MY_GEMINI_API_KEY":
            return f"gemini:{self.gemini_model}"
        if self.vlm_base_url:
            return f"local_vlm:{self.vlm_model}"
        return "unconfigured"

    def _call_gemini(self, prompt: str, bgr: np.ndarray) -> Dict[str, Any]:
        b64 = _encode_jpeg_b64(bgr)
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{self.gemini_model}:generateContent?key={self.gemini_api_key}"
        )
        payload = {
            "contents": [
                {
                    "parts": [
                        {"inlineData": {"mimeType": "image/jpeg", "data": b64}},
                        {"text": prompt},
                    ]
                }
            ],
            "generationConfig": {"responseMimeType": "application/json"},
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        text = (
            raw.get("candidates", [{}])[0]
            .get("content", {})
            .get("parts", [{}])[0]
            .get("text", "{}")
        )
        return _extract_json(text)

    def _call_openai_compat_vlm(self, prompt: str, bgr: np.ndarray) -> Dict[str, Any]:
        b64 = _encode_jpeg_b64(bgr)
        url = f"{self.vlm_base_url}/v1/chat/completions"
        payload = {
            "model": self.vlm_model,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
                    ],
                }
            ],
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=25) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        text = raw.get("choices", [{}])[0].get("message", {}).get("content", "{}")
        return _extract_json(text)

    def _invoke(self, prompt: str, bgr: np.ndarray) -> Dict[str, Any]:
        if not self.configured:
            raise RuntimeError(
                "No multimodal VLM configured in Python backend. Set GEMINI_API_KEY or VLM_BASE_URL in backend/.env."
            )
        if self.gemini_api_key and self.gemini_api_key != "MY_GEMINI_API_KEY":
            return self._call_gemini(prompt, bgr)
        return self._call_openai_compat_vlm(prompt, bgr)

    def plan_task(
        self,
        objective: str,
        language: str,
        input_mode: str,
        bgr: np.ndarray,
        ocr_items: List[Dict[str, Any]],
    ) -> Dict[str, Any]:
        ocr_summary = ", ".join([f"'{i['text']}'" for i in ocr_items[:20]]) or "none"
        prompt = f"""You are AXIOM, a real-time multimodal guidance and action verification engine.
User objective: {objective}
Preferred language: {language} (support Telugu/Hindi/English natural code-switching if requested).
Input mode: {input_mode}
Detected OCR text labels: {ocr_summary}

Return strictly JSON:
{{
  "observed_app": "visible app, screen, or physical object",
  "screen_summary": "concise factual summary of what is actually visible",
  "sensitive_screen_detected": false,
  "sensitive_reason": "",
  "requires_human_supervision": false,
  "steps": [
    {{
      "expected_start_state": "...",
      "instruction": "short clear instruction in user language",
      "expected_result": "verifiable visual outcome"
    }}
  ],
  "first_spoken_instruction": "concise proactive spoken instruction",
  "annotations": [
    {{
      "label": "target UI element or component",
      "normalized_box": [ymin, xmin, ymax, xmax],
      "kind": "target",
      "confidence": 0.0
    }}
  ]
}}
Rules:
- Never guess coordinates: return annotations=[] unless the exact target element is visibly localized with high confidence.
- Set sensitive_screen_detected=true on passwords, PINs, OTPs, banking, or payment screens.
- Never fabricate apps or hardcode results not visible in the image."""
        return self._invoke(prompt, bgr)

    def verify_step(
        self,
        objective: str,
        language: str,
        step: Dict[str, Any],
        bgr: np.ndarray,
        ocr_items: List[Dict[str, Any]],
    ) -> Dict[str, Any]:
        ocr_summary = ", ".join([f"'{i['text']}'" for i in ocr_items[:20]]) or "none"
        prompt = f"""You are AXIOM verifying a user's real-time action from a live {objective} guidance frame.
Preferred language: {language}
Current step instruction: {step.get('instruction')}
Expected result: {step.get('expected_result')}
Detected OCR text labels: {ocr_summary}

Classify verification_status strictly as ONE of:
WAITING_FOR_ACTION | CORRECT_ACTION | INCORRECT_ACTION | PARTIALLY_COMPLETED | UNEXPECTED_STATE | INSUFFICIENT_VISUAL_INFORMATION | TASK_COMPLETED

Return strictly JSON:
{{
  "observed_app": "visible app/screen/object",
  "actual_observed_result": "factual description of what is currently shown",
  "sensitive_screen_detected": false,
  "sensitive_reason": "",
  "verification_status": "WAITING_FOR_ACTION",
  "mistake_detected": false,
  "mistake_explanation": "",
  "recovery_instruction": "",
  "next_spoken_message": "concise proactive response (polite & helpful in user language)",
  "should_speak": true,
  "advance_step": false,
  "annotations": [
    {{
      "label": "exact visible element to highlight",
      "normalized_box": [ymin, xmin, ymax, xmax],
      "kind": "target",
      "confidence": 0.0
    }}
  ]
}}
Rules:
- Never assume an action succeeded without clear visual evidence.
- On INCORRECT_ACTION: politely explain what happened, preserve the original objective, and give a recovery instruction.
- Return annotations=[] if target localization is uncertain."""
        return self._invoke(prompt, bgr)
