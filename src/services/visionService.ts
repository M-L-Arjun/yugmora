import type {
  DetectedObject,
  DetectionResponse,
  PythonHealthStatus,
  SupportedModelId,
  VisionBackendMode,
} from '../types/axiom';
import { resolveModelForLabel } from '../data/modelRegistry';

export interface VisionConfig {
  mode: VisionBackendMode;
  pythonUrl: string;
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function computeIoU(
  a: [number, number, number, number],
  b: [number, number, number, number]
): number {
  const [ay1, ax1, ay2, ax2] = a;
  const [by1, bx1, by2, bx2] = b;
  const ix1 = Math.max(ax1, bx1);
  const iy1 = Math.max(ay1, by1);
  const ix2 = Math.min(ax2, bx2);
  const iy2 = Math.min(ay2, by2);
  const iw = Math.max(0, ix2 - ix1);
  const ih = Math.max(0, iy2 - iy1);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const areaA = Math.max(0, ax2 - ax1) * Math.max(0, ay2 - ay1);
  const areaB = Math.max(0, bx2 - bx1) * Math.max(0, by2 - by1);
  return inter / (areaA + areaB - inter + 1e-6);
}

interface TrackEntry {
  trackingId: number;
  label: string;
  box: [number, number, number, number];
  confidence: number;
  missed: number;
  obj: DetectedObject;
}

/**
 * Lightweight client-side IoU object tracker for Server Gemini Vision mode.
 * Stabilizes bounding boxes and labels while clearing vanished objects quickly.
 */
export class ClientObjectTracker {
  private nextId = 1;
  private tracks = new Map<number, TrackEntry>();
  private readonly maxMissed = 1;
  private readonly alpha = 0.62;

  update(detections: DetectedObject[]): DetectedObject[] {
    const usedTracks = new Set<number>();
    const results: DetectedObject[] = [];

    for (const det of detections) {
      let bestId: number | null = null;
      let bestIou = 0.25;

      for (const [tid, tr] of this.tracks.entries()) {
        if (usedTracks.has(tid)) continue;
        if (tr.label.toLowerCase() !== det.label.toLowerCase()) continue;
        const iou = computeIoU(tr.box, det.normalized_box);
        if (iou > bestIou) {
          bestIou = iou;
          bestId = tid;
        }
      }

      if (bestId !== null) {
        const tr = this.tracks.get(bestId)!;
        usedTracks.add(bestId);
        const smoothedBox: [number, number, number, number] = [
          tr.box[0] * (1 - this.alpha) + det.normalized_box[0] * this.alpha,
          tr.box[1] * (1 - this.alpha) + det.normalized_box[1] * this.alpha,
          tr.box[2] * (1 - this.alpha) + det.normalized_box[2] * this.alpha,
          tr.box[3] * (1 - this.alpha) + det.normalized_box[3] * this.alpha,
        ];
        const smoothedConf = tr.confidence * 0.35 + det.confidence * 0.65;
        const updated: DetectedObject = {
          ...det,
          tracking_id: bestId,
          normalized_box: smoothedBox,
          confidence: Math.round(smoothedConf * 1000) / 1000,
        };
        this.tracks.set(bestId, {
          trackingId: bestId,
          label: det.label,
          box: smoothedBox,
          confidence: smoothedConf,
          missed: 0,
          obj: updated,
        });
        results.push(updated);
      } else {
        const tid = this.nextId++;
        usedTracks.add(tid);
        const created: DetectedObject = {
          ...det,
          tracking_id: tid,
        };
        this.tracks.set(tid, {
          trackingId: tid,
          label: det.label,
          box: det.normalized_box,
          confidence: det.confidence,
          missed: 0,
          obj: created,
        });
        results.push(created);
      }
    }

    // Prune tracks that disappeared
    for (const [tid, tr] of this.tracks.entries()) {
      if (!usedTracks.has(tid)) {
        tr.missed += 1;
        if (tr.missed > this.maxMissed) {
          this.tracks.delete(tid);
        }
      }
    }

    return results;
  }

  reset() {
    this.tracks.clear();
  }
}

function normalizeDetectedObject(raw: Record<string, unknown>, idx: number): DetectedObject {
  const label = String(raw.label || 'Unknown Object').trim();
  const isPerson =
    label.toLowerCase() === 'person' ||
    label.toLowerCase().includes('human');
  const finalLabel = isPerson ? 'Person' : label;

  const rawNorm = Array.isArray(raw.normalized_box)
    ? (raw.normalized_box as number[])
    : null;
  const rawBbox = Array.isArray(raw.bounding_box)
    ? (raw.bounding_box as number[])
    : [0, 0, 0, 0];

  let normBox: [number, number, number, number] = [0.2, 0.2, 0.8, 0.8];
  if (rawNorm && rawNorm.length === 4) {
    normBox = [
      Math.max(0, Math.min(1, Number(rawNorm[0]) || 0)),
      Math.max(0, Math.min(1, Number(rawNorm[1]) || 0)),
      Math.max(0, Math.min(1, Number(rawNorm[2]) || 0)),
      Math.max(0, Math.min(1, Number(rawNorm[3]) || 0)),
    ];
  } else if (rawBbox.length === 4) {
    // Support either 0..1 or 0..1000 fallback formats
    const maxVal = Math.max(...rawBbox.map((v) => Math.abs(Number(v) || 0)));
    const denom = maxVal > 1.5 && maxVal <= 1000 ? 1000 : 1;
    const [x1, y1, x2, y2] = rawBbox.map((v) => Math.max(0, Math.min(1, (Number(v) || 0) / denom)));
    normBox = [y1, x1, y2, x2];
  }

  // Strictly resolve to the 6 supported models (returns null for Person & unsupported objects)
  const resolvedModelId = (isPerson ? null : (raw.model_id as SupportedModelId | null) ?? resolveModelForLabel(finalLabel)) || null;
  const modelAvailable = !isPerson && Boolean(resolvedModelId);

  return {
    id: Number(raw.id) || idx + 1,
    tracking_id: raw.tracking_id !== undefined ? Number(raw.tracking_id) : undefined,
    label: finalLabel,
    category: isPerson ? 'Human' : String(raw.category || 'General Object'),
    confidence: Math.max(0, Math.min(1, Number(raw.confidence) || 0)),
    normalized_box: normBox,
    bounding_box: [
      Number(rawBbox[0]) || 0,
      Number(rawBbox[1]) || 0,
      Number(rawBbox[2]) || 0,
      Number(rawBbox[3]) || 0,
    ],
    explanation: isPerson
      ? 'Human detected. Mechanical 3D exploded views and identity inference are disabled.'
      : raw.explanation
      ? String(raw.explanation)
      : undefined,
    uncertainty_note: raw.uncertainty_note ? String(raw.uncertainty_note) : undefined,
    secondary_candidates: Array.isArray(raw.secondary_candidates)
      ? (raw.secondary_candidates as Array<{ label: string; score: number }>)
      : undefined,
    evidence: 'OBSERVED',
    detector: String(raw.detector || 'vision'),
    model_id: modelAvailable ? resolvedModelId : null,
    model_available: modelAvailable,
    supports_exploded_view: modelAvailable,
    cropDataUrl: typeof raw.crop_base64 === 'string' && raw.crop_base64 ? raw.crop_base64 : undefined,
  };
}

export async function checkPythonBackendHealth(pythonUrl: string): Promise<PythonHealthStatus> {
  const base = normalizeBaseUrl(pythonUrl);
  if (!base) {
    return { ok: false, url: pythonUrl, error: 'Python backend URL is empty.' };
  }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(`${base}/api/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        url: base,
        error: `Backend responded with HTTP ${res.status}.`,
      };
    }
    const data = (await res.json()) as Record<string, unknown>;
    return {
      ok: true,
      url: base,
      status: String(data.status || 'ok'),
      device: String(data.device || 'cpu'),
      yolo_loaded: Boolean(data.yolo_loaded),
      owlv2_loaded: Boolean(data.owlv2_loaded),
      clip_loaded: Boolean(data.clip_loaded),
      reconstruction_enabled: Boolean(data.reconstruction_enabled),
    };
  } catch (err) {
    return {
      ok: false,
      url: base,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Connection timed out. Is the local Python FastAPI server running?'
          : 'Could not reach Python FastAPI backend. Start uvicorn on port 8000 or switch to Server Vision in Profile.',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function detectObjectsViaServerGemini(
  imageBase64: string,
  mimeType: string,
  mode: 'live' | 'upload',
  signal?: AbortSignal
): Promise<DetectionResponse> {
  const endpoint = mode === 'upload' ? '/api/analyze-upload' : '/api/detect-objects';
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64, mimeType, mode }),
    signal,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(String(data.error || `Detection request failed (HTTP ${res.status})`));
  }
  const rawObjects = Array.isArray(data.objects) ? data.objects : [];
  return {
    backend: String(data.backend || 'server_gemini_vision'),
    model: data.model ? String(data.model) : undefined,
    inference_ms: typeof data.inference_ms === 'number' ? data.inference_ms : undefined,
    objects: rawObjects.map((o, idx) => normalizeDetectedObject(o as Record<string, unknown>, idx)),
    message: data.message ? String(data.message) : undefined,
    timestamp: Date.now(),
  };
}

export async function analyzeUploadedImage(
  file: File,
  config: VisionConfig
): Promise<{ imageDataUrl: string; result: DetectionResponse }> {
  const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  if (!validTypes.includes(file.type.toLowerCase())) {
    throw new Error('Unsupported file type. Please upload a JPG, JPEG, PNG, or WebP image.');
  }

  const imageDataUrl = await fileToDataUrl(file);

  if (config.mode === 'python_fastapi') {
    const base = normalizeBaseUrl(config.pythonUrl);
    const form = new FormData();
    form.append('file', file);
    let res: Response;
    try {
      res = await fetch(`${base}/api/analyze-image`, {
        method: 'POST',
        body: form,
      });
    } catch {
      throw new Error(
        `Unable to reach Python FastAPI backend at ${base}. Start the Python backend or switch Vision Backend to Server Vision (Gemini) in Profile.`
      );
    }
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(String(data.detail || data.error || `Python backend error (HTTP ${res.status})`));
    }
    const rawObjects = Array.isArray(data.objects) ? data.objects : [];
    const objs = await attachClientCrops(
      imageDataUrl,
      rawObjects.map((o, idx) => normalizeDetectedObject(o as Record<string, unknown>, idx))
    );
    return {
      imageDataUrl,
      result: {
        backend: 'python_fastapi',
        inference_ms: typeof data.inference_ms === 'number' ? data.inference_ms : undefined,
        device: data.device ? String(data.device) : undefined,
        objects: objs,
        message: data.message ? String(data.message) : undefined,
        timestamp: Date.now(),
      },
    };
  }

  // Server-side Gemini multimodal vision
  const compressed = await resizeDataUrl(imageDataUrl, 1280, 0.85);
  const res = await detectObjectsViaServerGemini(compressed.dataUrl, compressed.mimeType, 'upload');
  const objsWithCrops = await attachClientCrops(imageDataUrl, res.objects);
  return {
    imageDataUrl,
    result: {
      ...res,
      objects: objsWithCrops,
    },
  };
}

export class PythonVisionSocket {
  private ws: WebSocket | null = null;
  private url: string;
  private onResult: (res: DetectionResponse) => void;
  private onError: (msg: string) => void;
  private onState: (connected: boolean) => void;
  private busy = false;

  constructor(opts: {
    pythonUrl: string;
    onResult: (res: DetectionResponse) => void;
    onError: (msg: string) => void;
    onState: (connected: boolean) => void;
  }) {
    const clean = normalizeBaseUrl(opts.pythonUrl);
    const wsBase = clean.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    this.url = `${wsBase}/ws/detect`;
    this.onResult = opts.onResult;
    this.onError = opts.onError;
    this.onState = opts.onState;
  }

  connect() {
    this.close();
    try {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      ws.onopen = () => {
        this.busy = false;
        this.onState(true);
      };
      ws.onmessage = (evt) => {
        this.busy = false;
        try {
          const payload = JSON.parse(String(evt.data || '{}')) as Record<string, unknown>;
          if (payload.type === 'error') {
            this.onError(String(payload.message || 'Python backend detection error.'));
            return;
          }
          const rawList = Array.isArray(payload.objects) ? payload.objects : [];
          this.onResult({
            backend: 'python_fastapi',
            inference_ms:
              typeof payload.inference_ms === 'number' ? payload.inference_ms : undefined,
            device: payload.device ? String(payload.device) : undefined,
            fps: typeof payload.fps === 'number' ? payload.fps : undefined,
            objects: rawList.map((o, idx) =>
              normalizeDetectedObject(o as Record<string, unknown>, idx)
            ),
            message: payload.message ? String(payload.message) : undefined,
            timestamp: Date.now(),
          });
        } catch {
          // Ignore malformed message
        }
      };
      ws.onerror = () => {
        this.onState(false);
        this.onError(
          `Cannot connect to Python FastAPI WebSocket at ${this.url}. Ensure the local Python backend is running or switch Vision Backend in Profile.`
        );
      };
      ws.onclose = () => {
        this.onState(false);
      };
    } catch {
      this.onState(false);
      this.onError(`Invalid Python WebSocket URL: ${this.url}`);
    }
  }

  sendFrame(jpegDataUrl: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.busy) return;
    this.busy = true;
    this.ws.send(JSON.stringify({ type: 'frame', image: jpegDataUrl, timestamp: Date.now() }));
  }

  isOpen() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  close() {
    this.busy = false;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function resizeDataUrl(
  src: string,
  maxDim: number,
  quality: number
): Promise<{ dataUrl: string; mimeType: string }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ dataUrl: src, mimeType: 'image/jpeg' });
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve({ dataUrl: canvas.toDataURL('image/jpeg', quality), mimeType: 'image/jpeg' });
    };
    img.onerror = () => resolve({ dataUrl: src, mimeType: 'image/jpeg' });
    img.src = src;
  });
}

async function attachClientCrops(
  imageDataUrl: string,
  objects: DetectedObject[]
): Promise<DetectedObject[]> {
  if (objects.length === 0) return objects;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const enriched = objects.map((obj) => {
        if (obj.cropDataUrl) return obj;
        const [ymin, xmin, ymax, xmax] = obj.normalized_box;
        const sx = Math.max(0, Math.floor(xmin * img.width));
        const sy = Math.max(0, Math.floor(ymin * img.height));
        const sw = Math.max(16, Math.min(img.width - sx, Math.ceil((xmax - xmin) * img.width)));
        const sh = Math.max(16, Math.min(img.height - sy, Math.ceil((ymax - ymin) * img.height)));
        const canvas = document.createElement('canvas');
        const outScale = Math.min(1, 220 / Math.max(sw, sh));
        canvas.width = Math.max(1, Math.round(sw * outScale));
        canvas.height = Math.max(1, Math.round(sh * outScale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return obj;
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        return { ...obj, cropDataUrl: canvas.toDataURL('image/jpeg', 0.82) };
      });
      resolve(enriched);
    };
    img.onerror = () => resolve(objects);
    img.src = imageDataUrl;
  });
}
