"""Optional Image-to-3D exterior mesh reconstruction wrapper (TripoSR / rembg).

Note: Single-view reconstruction produces an illustrative exterior mesh only — it cannot
reveal exact internal mechanical or electronic structures inside an opaque housing.
"""

from __future__ import annotations
import logging
import os
from pathlib import Path
from typing import Any, Dict

logger = logging.getLogger("axiom.reconstruction")


class ReconstructionService:
    def __init__(self) -> None:
        self.enabled = os.getenv("ENABLE_IMAGE_TO_3D", "false").lower() == "true"
        self.output_dir = Path(os.getenv("RECONSTRUCTION_OUTPUT_DIR", "./generated_models"))
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self.available = False
        self.reason = "Disabled by ENABLE_IMAGE_TO_3D=false (GPU + TripoSR required)."

        if self.enabled:
            try:
                import torch
                import rembg  # noqa: F401
                if not torch.cuda.is_available():
                    self.reason = "CUDA GPU not detected; TripoSR reconstruction requires a GPU."
                else:
                    self.available = True
                    self.reason = "Ready"
            except Exception as exc:
                self.reason = f"Optional dependencies missing ({exc}). Using component-based reference models."

    def reconstruct_exterior(self, image_bytes: bytes, label: str) -> Dict[str, Any]:
        """Run exterior mesh generation when TripoSR is installed; otherwise report honest unavailability."""
        if not self.available:
            return {
                "ok": False,
                "mode": "reference_model_only",
                "message": self.reason,
                "note": "Use the matched component-based reference 3D model for internal exploration.",
            }
        # Hook for local TripoSR inference pipeline (tsr.system.TSR) when deployed on GPU host
        return {
            "ok": False,
            "mode": "triposr_hook_unconfigured",
            "message": "Install TripoSR weights locally and wire TSR.from_pretrained('stabilityai/TripoSR') here.",
            "target_label": label,
        }
