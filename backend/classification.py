"""Secondary CLIP/SigLIP visual classifier to disambiguate similar objects."""

from __future__ import annotations
import logging
from typing import Dict, List, Optional, Tuple
from PIL import Image

logger = logging.getLogger("axiom.classification")

DISAMBIGUATION_GROUPS: Dict[str, List[Tuple[str, str]]] = {
    "phone_or_tablet": [
        ("Smartphone", "a handheld smartphone cell phone"),
        ("Tablet", "a large flat tablet computer like an iPad"),
    ],
    "bottle_or_flask": [
        ("Water Bottle", "a plastic or metal drinking water bottle"),
        ("Flask", "an insulated thermos flask or vacuum bottle"),
    ],
    "laptop_or_monitor": [
        ("Laptop", "a hinged laptop notebook computer with keyboard"),
        ("Monitor", "a standalone desktop computer monitor screen without built-in keyboard"),
    ],
    "speaker_or_enclosure": [
        ("Bluetooth Speaker", "a portable wireless Bluetooth speaker with acoustic grille"),
        ("Electronic Enclosure", "an industrial electronic housing box or enclosure"),
    ],
}


class SecondaryClassifier:
    def __init__(self, model_name: str = "openai/clip-vit-base-patch32", device: str = "cpu") -> None:
        self.model_name = model_name
        self.device = device
        self.model = None
        self.processor = None
        self.ready = False

    def load(self) -> None:
        try:
            import torch
            from transformers import CLIPModel, CLIPProcessor

            logger.info("Loading secondary classifier %s on %s", self.model_name, self.device)
            self.processor = CLIPProcessor.from_pretrained(self.model_name)
            self.model = CLIPModel.from_pretrained(self.model_name).to(self.device)
            self.model.eval()
            self.ready = True
        except Exception as exc:
            logger.warning("Secondary CLIP classifier unavailable (%s). Falling back to primary labels.", exc)
            self.ready = False

    def disambiguate(self, crop: Image.Image, candidate_label: str) -> Tuple[str, float, Optional[str]]:
        """Refine ambiguous labels using zero-shot CLIP comparison. Returns (label, prob, uncertainty_note)."""
        norm = candidate_label.strip().lower()
        group_key: Optional[str] = None

        if norm in ("cell phone", "smartphone", "mobile phone", "tablet", "ipad"):
            group_key = "phone_or_tablet"
        elif norm in ("bottle", "water bottle", "flask", "thermos"):
            group_key = "bottle_or_flask"
        elif norm in ("laptop", "tv", "monitor", "computer monitor"):
            group_key = "laptop_or_monitor"
        elif norm in ("speaker", "bluetooth speaker", "electronic enclosure", "radio"):
            group_key = "speaker_or_enclosure"

        if not group_key or not self.ready or self.model is None or self.processor is None:
            return candidate_label, 1.0, None

        try:
            import torch

            pairs = DISAMBIGUATION_GROUPS[group_key]
            prompts = [p[1] for p in pairs]
            inputs = self.processor(text=prompts, images=crop, return_tensors="pt", padding=True).to(self.device)
            with torch.no_grad():
                outputs = self.model(**inputs)
                probs = outputs.logits_per_image.softmax(dim=1)[0].tolist()

            best_idx = 0 if probs[0] >= probs[1] else 1
            best_label = pairs[best_idx][0]
            best_prob = float(probs[best_idx])
            margin = abs(float(probs[0]) - float(probs[1]))

            note = None
            if margin < 0.22:
                note = f"Uncertain between {pairs[0][0]} and {pairs[1][0]}. Show another angle or scale reference."
            return best_label, round(best_prob, 3), note
        except Exception as exc:
            logger.debug("CLIP disambiguation failed: %s", exc)
            return candidate_label, 1.0, None
