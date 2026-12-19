"""AXIOM FastAPI Computer Vision Backend.

Run with:
    uvicorn main:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations
import asyncio
import base64
import json
import logging
import os
import time
from contextlib import asynccontextmanager
from typing import Any, Dict

import cv2
import numpy as np
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from database import AxiomDatabase
from detection import HybridObjectDetector
from image_analysis import analyze_uploaded_image_bytes
from model_registry import MODEL_REGISTRY
from reconstruction import ReconstructionService
from tracking import ObjectTracker
from voice_assistant import LocalVoiceService
from guidance.guidance_engine import AxiomGuidanceEngine

load_dotenv()
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(name)s] %(message)s")
logger = logging.getLogger("axiom.main")

detector = HybridObjectDetector()
db = AxiomDatabase(os.getenv("SQLITE_PATH", "./axiom_cv.db"))
reconstruction = ReconstructionService()
voice_service = LocalVoiceService()
guidance_engine = AxiomGuidanceEngine()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info("Starting AXIOM Python CV Backend — loading models once at startup...")
    loop = asyncio.get_running_loop()
    await loop.run_in_executor(None, detector.load_models)
    await loop.run_in_executor(None, voice_service.load)
    await loop.run_in_executor(None, guidance_engine.load)
    yield
    logger.info("Shutting down AXIOM Python CV Backend.")


app = FastAPI(title="AXIOM Computer Vision Backend", version="1.0.0", lifespan=lifespan)

origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def decode_base64_bgr(data_url_or_b64: str) -> np.ndarray | None:
    if not data_url_or_b64:
        return None
    raw_b64 = data_url_or_b64.split(",", 1)[-1]
    try:
        img_bytes = base64.b64decode(raw_b64)
        arr = np.frombuffer(img_bytes, dtype=np.uint8)
        return cv2.imdecode(arr, cv2.IMREAD_COLOR)
    except Exception:
        return None


@app.get("/api/health")
async def health() -> Dict[str, Any]:
    return {
        "ok": True,
        "backend": "python_fastapi",
        "models": detector.status,
        "reconstruction": {
            "enabled": reconstruction.enabled,
            "available": reconstruction.available,
            "reason": reconstruction.reason,
        },
        "voice": voice_service.status(),
        "guidance": guidance_engine.health(),
    }


@app.get("/api/guidance/health")
async def guidance_health() -> Dict[str, Any]:
    return {"ok": True, **guidance_engine.health()}


@app.get("/api/models")
async def list_models() -> Dict[str, Any]:
    return {"models": list(MODEL_REGISTRY.values())}


@app.get("/api/detections/recent")
async def recent_detections(limit: int = 25) -> Dict[str, Any]:
    return {"detections": db.list_recent_detections(limit=min(limit, 100))}


@app.post("/api/analyze-image")
async def analyze_image(file: UploadFile = File(...)) -> Dict[str, Any]:
    if file.content_type not in ("image/jpeg", "image/jpg", "image/png", "image/webp"):
        raise HTTPException(status_code=400, detail="Unsupported image type. Upload JPG, PNG, or WebP.")

    image_bytes = await file.read()
    if len(image_bytes) > 15 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Image exceeds 15 MB limit.")

    try:
        loop = asyncio.get_running_loop()
        result = await loop.run_in_executor(None, analyze_uploaded_image_bytes, image_bytes, detector)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    db.save_upload_analysis(
        file.filename or "upload",
        result["width"],
        result["height"],
        [{k: v for k, v in o.items() if k != "crop_data_url"} for o in result["objects"]],
    )
    return result


@app.post("/api/reconstruct-3d")
async def reconstruct_3d(file: UploadFile = File(...), label: str = "object") -> Dict[str, Any]:
    image_bytes = await file.read()
    return reconstruction.reconstruct_exterior(image_bytes, label)


@app.websocket("/ws/detect")
async def ws_detect(websocket: WebSocket) -> None:
    await websocket.accept()
    tracker = ObjectTracker(iou_threshold=0.3, max_missing=3)
    target_fps = float(
        os.getenv(
            "TARGET_INFERENCE_FPS_GPU" if detector.device != "cpu" else "TARGET_INFERENCE_FPS_CPU",
            "8.0" if detector.device != "cpu" else "2.0",
        )
    )
    min_interval = 1.0 / max(0.5, target_fps)
    last_infer_ts = 0.0
    frame_counter = 0

    await websocket.send_json(
        {
            "type": "status",
            "device": detector.device,
            "target_fps": target_fps,
            "models": detector.status,
        }
    )

    try:
        while True:
            raw_msg = await websocket.receive_text()
            try:
                msg = json.loads(raw_msg)
            except json.JSONDecodeError:
                continue

            if msg.get("type") == "reset_tracker":
                tracker.reset()
                continue

            if msg.get("type") != "frame":
                continue

            now = time.monotonic()
            # Drop outdated frames cleanly to prevent backlog lag
            if now - last_infer_ts < min_interval:
                continue
            last_infer_ts = now

            bgr = decode_base64_bgr(str(msg.get("image", "")))
            if bgr is None:
                continue

            frame_counter += 1
            # Run OWLv2 open-vocab periodically every 5th processed frame for speed
            use_owl = bool(msg.get("open_vocab", False)) or (frame_counter % 5 == 1)

            loop = asyncio.get_running_loop()
            t0 = time.monotonic()
            raw_objs = await loop.run_in_executor(None, detector.detect_frame, bgr, use_owl)
            tracked = tracker.update(raw_objs)
            elapsed_ms = round((time.monotonic() - t0) * 1000, 1)

            h, w = bgr.shape[:2]
            await websocket.send_json(
                {
                    "type": "detections",
                    "width": w,
                    "height": h,
                    "inference_ms": elapsed_ms,
                    "device": detector.device,
                    "objects": tracked,
                }
            )
    except WebSocketDisconnect:
        logger.info("Client disconnected from /ws/detect")
    except Exception as exc:
        logger.error("WebSocket /ws/detect error: %s", exc)
        try:
            await websocket.send_json({"type": "error", "message": str(exc)})
        except Exception:
            pass


@app.websocket("/ws/guide")
async def ws_guide(websocket: WebSocket) -> None:
    await websocket.accept()
    session_id = f"guide_{int(time.time() * 1000)}"
    session, change_detector = guidance_engine.create_session(session_id)

    await websocket.send_json(
        {
            "type": "guidance_ready",
            "session_id": session_id,
            **guidance_engine.health(),
        }
    )

    try:
        while True:
            raw_msg = await websocket.receive_text()
            try:
                msg = json.loads(raw_msg)
            except json.JSONDecodeError:
                continue

            msg_type = msg.get("type")
            if msg_type == "reset":
                session, change_detector = guidance_engine.create_session(session_id)
                await websocket.send_json({"type": "guidance_reset"})
                continue

            if msg_type == "plan":
                objective = str(msg.get("objective", "")).strip()
                if not objective:
                    await websocket.send_json({"type": "error", "message": "Objective cannot be empty."})
                    continue
                bgr = decode_base64_bgr(str(msg.get("image", "")))
                if bgr is None:
                    await websocket.send_json({"type": "error", "message": "No valid camera/screen frame provided."})
                    continue
                language = str(msg.get("language", "auto"))
                input_mode = str(msg.get("input_mode", "camera"))
                loop = asyncio.get_running_loop()
                try:
                    result = await loop.run_in_executor(
                        None,
                        guidance_engine.plan,
                        session,
                        change_detector,
                        objective,
                        language,
                        input_mode,
                        bgr,
                    )
                    await websocket.send_json(result)
                except Exception as exc:
                    await websocket.send_json({"type": "error", "message": str(exc)})
                continue

            if msg_type == "frame":
                bgr = decode_base64_bgr(str(msg.get("image", "")))
                if bgr is None:
                    continue
                force = bool(msg.get("force", False))
                loop = asyncio.get_running_loop()
                try:
                    result = await loop.run_in_executor(
                        None,
                        guidance_engine.verify_frame,
                        session,
                        change_detector,
                        bgr,
                        force,
                    )
                    await websocket.send_json(result)
                except Exception as exc:
                    await websocket.send_json({"type": "error", "message": str(exc)})
    except WebSocketDisconnect:
        logger.info("Client disconnected from /ws/guide")
    except Exception as exc:
        logger.error("WebSocket /ws/guide error: %s", exc)
        try:
            await websocket.send_json({"type": "error", "message": str(exc)})
        except Exception:
            pass
