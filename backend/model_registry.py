"""AXIOM structured object registry mapping detected labels to component-based 3D models."""

from __future__ import annotations
from typing import Any, Dict, Optional

MODEL_REGISTRY: Dict[str, Dict[str, Any]] = {
    "water_bottle": {
        "model_id": "water_bottle",
        "name": "Water Bottle",
        "category": "Container",
        "model_kind": "illustrative_procedural",
        "supports_exploded_view": True,
        "aliases": [
            "water bottle",
            "bottle",
            "flask",
            "thermos",
            "drinking bottle",
            "insulated bottle",
            "sports bottle",
        ],
        "components": [
            "bottle_cap",
            "sealing_ring",
            "threaded_neck",
            "bottle_body",
            "inner_insulation",
            "bottle_base",
        ],
    },
    "smartphone": {
        "model_id": "smartphone",
        "name": "Smartphone",
        "category": "Consumer Electronics",
        "model_kind": "illustrative_procedural",
        "supports_exploded_view": True,
        "aliases": [
            "smartphone",
            "cell phone",
            "mobile phone",
            "phone",
            "iphone",
            "android phone",
        ],
        "components": [
            "display_glass",
            "display_panel",
            "front_camera",
            "rear_camera",
            "battery",
            "motherboard",
            "charging_assembly",
            "speaker",
            "midframe",
            "rear_enclosure",
        ],
    },
    "tablet": {
        "model_id": "tablet",
        "name": "Tablet",
        "category": "Consumer Electronics",
        "model_kind": "illustrative_procedural",
        "supports_exploded_view": True,
        "aliases": ["tablet", "ipad", "tablet computer", "slate"],
        "components": [
            "display_glass",
            "touch_digitizer",
            "display_panel",
            "battery_assembly",
            "logic_board",
            "camera_module",
            "speakers",
            "charging_assembly",
            "rear_enclosure",
        ],
    },
    "laptop": {
        "model_id": "laptop",
        "name": "Laptop",
        "category": "Computing Hardware",
        "model_kind": "illustrative_procedural",
        "supports_exploded_view": True,
        "aliases": ["laptop", "notebook", "macbook", "ultrabook", "laptop computer"],
        "components": [
            "display_assembly",
            "keyboard",
            "touchpad",
            "motherboard",
            "battery",
            "ram_modules",
            "storage_drive",
            "cooling_fan",
            "heat_sink",
            "bottom_chassis",
        ],
    },
    "bluetooth_speaker": {
        "model_id": "bluetooth_speaker",
        "name": "Bluetooth Speaker",
        "category": "Audio Electronics",
        "model_kind": "illustrative_procedural",
        "supports_exploded_view": True,
        "aliases": [
            "bluetooth speaker",
            "wireless speaker",
            "portable speaker",
            "speaker",
            "orbit s1",
        ],
        "components": [
            "outer_grille",
            "speaker_driver",
            "control_board",
            "battery",
            "charging_port",
            "external_enclosure",
            "internal_frame",
        ],
    },
    "electric_motor": {
        "model_id": "electric_motor",
        "name": "Electric Motor",
        "category": "Industrial Machinery",
        "model_kind": "illustrative_procedural",
        "supports_exploded_view": True,
        "aliases": [
            "electric motor",
            "induction motor",
            "motor",
            "dc motor",
            "ac motor",
        ],
        "components": [
            "stator_housing",
            "stator_winding",
            "rotor",
            "drive_shaft",
            "front_bearing_cap",
            "rear_bearing_cap",
            "cooling_fan",
            "terminal_box",
        ],
    },
}

CATEGORY_MAP = {
    "person": "Human",
    "water bottle": "Container",
    "flask": "Container",
    "bottle": "Container",
    "cup": "Container",
    "glass": "Container",
    "smartphone": "Consumer Electronics",
    "cell phone": "Consumer Electronics",
    "tablet": "Consumer Electronics",
    "laptop": "Computing Hardware",
    "monitor": "Computing Hardware",
    "keyboard": "Peripheral",
    "computer mouse": "Peripheral",
    "mouse": "Peripheral",
    "headphones": "Audio Electronics",
    "earbuds": "Audio Electronics",
    "bluetooth speaker": "Audio Electronics",
    "smartwatch": "Wearable",
    "pen": "Stationery",
    "book": "Stationery",
    "backpack": "Accessory",
    "circuit board": "Electronics",
    "electronic component": "Electronics",
    "electric motor": "Industrial Machinery",
    "tool": "Industrial Tool",
}


def resolve_model_for_label(label: str) -> Optional[Dict[str, Any]]:
    """Return matching component-based 3D reference model or None. Never fall back to an unrelated model."""
    norm = label.strip().lower()
    if norm in ("person", "human", "man", "woman", "child"):
        return None

    for entry in MODEL_REGISTRY.values():
        if norm == entry["model_id"].replace("_", " ") or norm in entry["aliases"]:
            return entry

    for entry in MODEL_REGISTRY.values():
        for alias in entry["aliases"]:
            if alias in norm or norm in alias:
                # Avoid confusing laptop vs monitor or phone vs speaker
                if norm == "monitor" and entry["model_id"] == "laptop":
                    return None
                return entry
    return None


def get_category(label: str) -> str:
    norm = label.strip().lower()
    if norm in CATEGORY_MAP:
        return CATEGORY_MAP[norm]
    for key, cat in CATEGORY_MAP.items():
        if key in norm:
            return cat
    return "General Object"
