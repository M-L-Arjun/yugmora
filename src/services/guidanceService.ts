import type {
  GuidanceInputMode,
  GuidancePlanResponse,
  GuidanceStep,
  GuidanceVerifyResponse,
  LanguageCode,
} from '../types/axiom';
import { speakFallback, stopFallbackSpeech } from './audioFallback';
import type { VisionConfig } from './visionService';

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

/**
 * Downsampled grayscale block-diffing to skip sending identical unchanged frames.
 */
export class FrameChangeDetector {
  private prev: Uint8Array | null = null;
  private readonly w = 64;
  private readonly h = 36;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;

  constructor(private readonly threshold = 0.032) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  evaluate(video: HTMLVideoElement): { changed: boolean; score: number } {
    if (!this.ctx || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      return { changed: false, score: 0 };
    }
    this.ctx.drawImage(video, 0, 0, this.w, this.h);
    const data = this.ctx.getImageData(0, 0, this.w, this.h).data;
    const gray = new Uint8Array(this.w * this.h);
    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      gray[p] = Math.round(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
    }

    if (!this.prev) {
      this.prev = gray;
      return { changed: true, score: 1 };
    }

    let sum = 0;
    for (let i = 0; i < gray.length; i += 1) {
      sum += Math.abs(gray[i] - this.prev[i]);
    }
    const score = sum / (gray.length * 255);
    if (score >= this.threshold) {
      this.prev = gray;
      return { changed: true, score: Math.round(score * 1000) / 1000 };
    }
    return { changed: false, score: Math.round(score * 1000) / 1000 };
  }

  reset() {
    this.prev = null;
  }
}

/**
 * Proactive anti-repetition speech controller supporting Telugu, Hindi, English, and interruption.
 */
export class GuidanceVoiceController {
  private lastText = '';
  private lastTs = 0;
  private enabled = true;

  setEnabled(val: boolean) {
    this.enabled = val;
    if (!val) stopFallbackSpeech();
  }

  interrupt() {
    stopFallbackSpeech();
  }

  async speak(text: string, language: LanguageCode, force = false): Promise<void> {
    if (!this.enabled) return;
    const clean = text.trim();
    if (!clean) return;
    const now = Date.now();
    if (!force && clean === this.lastText && now - this.lastTs < 12000) return;
    if (!force && now - this.lastTs < 1800) return;
    this.lastText = clean;
    this.lastTs = now;
    stopFallbackSpeech();
    await speakFallback(clean, language).catch(() => {});
  }

  reset() {
    this.lastText = '';
    this.lastTs = 0;
    stopFallbackSpeech();
  }
}

export function captureVideoFrame(
  video: HTMLVideoElement,
  maxDim = 1024,
  quality = 0.72
): string | null {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
  const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

export async function requestScreenShareStream(): Promise<MediaStream> {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    throw new Error(
      'Screen sharing (getDisplayMedia) is not supported on this browser or device. Use Camera Mode instead.'
    );
  }
  return navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 10, max: 15 } },
    audio: false,
  });
}

export async function requestGuidancePlan(opts: {
  imageBase64: string;
  objective: string;
  language: LanguageCode;
  inputMode: GuidanceInputMode;
}): Promise<GuidancePlanResponse> {
  const res = await fetch('/api/guidance/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: opts.imageBase64,
      mimeType: 'image/jpeg',
      objective: opts.objective,
      language: opts.language,
      inputMode: opts.inputMode,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(String(data.error || `Guidance planning failed (HTTP ${res.status})`));
  }
  return data as unknown as GuidancePlanResponse;
}

export async function requestGuidanceVerify(opts: {
  imageBase64: string;
  objective: string;
  language: LanguageCode;
  inputMode: GuidanceInputMode;
  currentStepIndex: number;
  currentStep: GuidanceStep;
  previousObservedApp?: string;
  recentHistory?: string[];
  userFollowUp?: string;
  signal?: AbortSignal;
}): Promise<GuidanceVerifyResponse> {
  const res = await fetch('/api/guidance/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: opts.imageBase64,
      mimeType: 'image/jpeg',
      objective: opts.objective,
      language: opts.language,
      inputMode: opts.inputMode,
      currentStepIndex: opts.currentStepIndex,
      currentStep: {
        expected_start_state: opts.currentStep.expected_start_state,
        instruction: opts.currentStep.instruction,
        expected_result: opts.currentStep.expected_result,
      },
      previousObservedApp: opts.previousObservedApp,
      recentHistory: opts.recentHistory,
      userFollowUp: opts.userFollowUp,
    }),
    signal: opts.signal,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(String(data.error || `Action verification failed (HTTP ${res.status})`));
  }
  return data as unknown as GuidanceVerifyResponse;
}

/**
 * WebSocket client connecting to Python FastAPI /ws/guide endpoint.
 */
export class PythonGuidanceSocket {
  private ws: WebSocket | null = null;
  private url: string;
  private onPlan: (res: GuidancePlanResponse) => void;
  private onVerify: (res: GuidanceVerifyResponse) => void;
  private onError: (msg: string) => void;
  private onState: (connected: boolean) => void;

  constructor(opts: {
    config: VisionConfig;
    onPlan: (res: GuidancePlanResponse) => void;
    onVerify: (res: GuidanceVerifyResponse) => void;
    onError: (msg: string) => void;
    onState: (connected: boolean) => void;
  }) {
    const clean = normalizeBaseUrl(opts.config.pythonUrl);
    const wsBase = clean.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    this.url = `${wsBase}/ws/guide`;
    this.onPlan = opts.onPlan;
    this.onVerify = opts.onVerify;
    this.onError = opts.onError;
    this.onState = opts.onState;
  }

  connect() {
    this.close();
    try {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      ws.onopen = () => this.onState(true);
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data || '{}')) as Record<string, unknown>;
          if (msg.type === 'guidance_plan') {
            this.onPlan(msg as unknown as GuidancePlanResponse);
          } else if (msg.type === 'guidance_verification') {
            this.onVerify(msg as unknown as GuidanceVerifyResponse);
          } else if (msg.type === 'error') {
            this.onError(String(msg.message || 'Python guidance backend error.'));
          }
        } catch {
          // ignore malformed frame
        }
      };
      ws.onerror = () => {
        this.onState(false);
        this.onError(
          `Cannot reach Python guidance WebSocket at ${this.url}. Ensure backend/main.py is running or switch Vision Backend to Server Vision (Gemini) in Profile.`
        );
      };
      ws.onclose = () => this.onState(false);
    } catch {
      this.onState(false);
      this.onError(`Invalid Python WebSocket URL: ${this.url}`);
    }
  }

  sendPlan(objective: string, image: string, language: LanguageCode, inputMode: GuidanceInputMode) {
    if (!this.isOpen()) return;
    this.ws!.send(
      JSON.stringify({ type: 'plan', objective, image, language, input_mode: inputMode })
    );
  }

  sendFrame(image: string, force = false) {
    if (!this.isOpen()) return;
    this.ws!.send(JSON.stringify({ type: 'frame', image, force }));
  }

  reset() {
    if (!this.isOpen()) return;
    this.ws!.send(JSON.stringify({ type: 'reset' }));
  }

  isOpen() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  close() {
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
