# AXIOM — Enterprise Spatial Intelligence & Live Computer Vision

AXIOM connects real-time camera object detection, uploaded photo analysis, object-specific interactive 3D exploded views, QR asset lookup, and multilingual voice guidance (English, Telugu, Hindi + 9 additional Indian regional languages).

## Architecture

1. **Frontend (React + TypeScript + Three.js)** — Preserves the `#0B0D0F` / `#22D3EE` spatial UI with dynamic cyan bounding boxes, drag-and-drop image upload, 6 procedural exploded 3D models (`water_bottle`, `smartphone`, `tablet`, `laptop`, `bluetooth_speaker`, `electric_motor`), and strict privacy handling for detected `Person` objects.
2. **Built-in Live Server (`server.ts`, port 3000)** — Immediate working preview using server-side multimodal Gemini vision (`gemini-helium`) for real bounding-box detection & uploaded image analysis, plus Gemini Live API (`gemini-4-live`) for real-time voice conversation.
3. **Optional Local Python FastAPI CV Backend (`backend/`, port 8000)** — Runs Ultralytics YOLO + OWLv2 open-vocabulary detection + CLIP secondary classification (Smartphone vs Tablet, Bottle vs Flask, Laptop vs Monitor, Speaker vs Enclosure) + IoU object tracking + OpenCV preprocessing + SQLite persistence.

Switch between **Server Vision (Gemini)** and **Python FastAPI Backend** directly in **Profile > Vision Backend**. When Python FastAPI is selected and offline, AXIOM shows an explicit connection error — it never switches silently to fake or hardcoded detections.

## Running the Python FastAPI Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate
pip install --upgrade pip
pip install -r requirements.txt
cp .env.example .env
uvicorn main:app --host 0.0.0.0 --port 8000
```

Models (`yolov8s.pt`, `google/owlv2-base-patch16-ensemble`, `openai/clip-vit-base-patch32`) are downloaded automatically from Ultralytics / Hugging Face on first startup and kept in memory across frames.

## Hardware Recommendations

- **GPU (Recommended):** NVIDIA CUDA GPU (6 GB+ VRAM) or Apple Silicon MPS for 6–10 FPS YOLO + OWLv2 + CLIP inference.
- **CPU Only:** Automatically switches to lower FPS (`TARGET_INFERENCE_FPS_CPU=2.0`) and drops stale frames to avoid lag.

## Optional Image-to-3D Reconstruction

Set `ENABLE_IMAGE_TO_3D=true` in `backend/.env` only on a CUDA host with `trimesh`, `rembg`, and TripoSR installed. Single-photo reconstruction produces an exterior mesh only; internal assemblies remain clearly labelled illustrative reference models.
