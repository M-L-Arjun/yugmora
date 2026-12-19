import type {
  ExplanationDepth,
  InventoryObservation,
  LanguageCode,
  LiveConnectionState,
  ToolCallRequest,
  ToolCallResult,
} from '../types/axiom';

function float32ToInt16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToInt16Float32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

export interface LiveSessionCallbacks {
  onStatus: (status: LiveConnectionState, detail?: string) => void;
  onUserTranscript: (text: string) => void;
  onAssistantTranscript: (text: string) => void;
  onAudioLevel: (level: number) => void;
  onToolCall: (call: ToolCallRequest) => Promise<ToolCallResult>;
  onError: (message: string) => void;
  onInterrupted: () => void;
}

export interface LiveStartOptions {
  wsUrl: string;
  language: LanguageCode;
  depth: ExplanationDepth;
  activeAssetSummary?: string;
  inventoryRecords: InventoryObservation[];
  micStream?: MediaStream | null;
  muted?: boolean;
}

export class AxiomLiveClient {
  private ws: WebSocket | null = null;
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private muted = false;
  private paused = false;
  private intentionallyClosed = false;
  private callbacks: LiveSessionCallbacks;
  private speakingResetTimer: number | null = null;
  private lastInputChunk = '';
  private lastOutputChunk = '';

  constructor(callbacks: LiveSessionCallbacks) {
    this.callbacks = callbacks;
  }

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
  }

  public setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) {
      this.stopPlayback();
      this.callbacks.onStatus('paused');
    } else if (this.isConnected()) {
      this.callbacks.onStatus('live');
    }
  }

  public async connect(options: LiveStartOptions): Promise<void> {
    this.disconnect();
    this.intentionallyClosed = false;
    this.muted = Boolean(options.muted);
    this.paused = false;
    this.lastInputChunk = '';
    this.lastOutputChunk = '';
    this.callbacks.onStatus('connecting');

    // Prepare 24kHz AudioContext for Gemini Live PCM output
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.outputCtx = new AudioCtx({ sampleRate: 24000 });
    if (this.outputCtx.state === 'suspended') {
      await this.outputCtx.resume().catch(() => {});
    }

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(options.wsUrl);
      this.ws = ws;

      const timeout = window.setTimeout(() => {
        if (ws.readyState !== WebSocket.OPEN) {
          ws.close();
          reject(new Error('Live connection timed out. Switching to push-to-talk fallback.'));
        }
      }, 9000);

      ws.onopen = () => {
        window.clearTimeout(timeout);
        ws.send(
          JSON.stringify({
            type: 'start',
            language: options.language,
            depth: options.depth,
            activeAssetSummary: options.activeAssetSummary,
            inventoryRecords: options.inventoryRecords,
          })
        );
      };

      ws.onmessage = async (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }

        const type = String(msg.type || '');

        if (type === 'ready' || (type === 'status' && msg.status === 'live')) {
          this.callbacks.onStatus('live');
          if (options.micStream) {
            this.attachMicrophone(options.micStream).catch(() => {});
          }
          resolve();
        } else if (type === 'status') {
          const st = msg.status as LiveConnectionState;
          this.callbacks.onStatus(st);
        } else if (type === 'audio' && typeof msg.data === 'string') {
          if (!this.paused) {
            this.schedulePcm24k(msg.data);
            this.markSpeaking();
          }
        } else if (type === 'inputTranscription' && typeof msg.text === 'string') {
          const text = msg.text.trim();
          if (text && text !== this.lastInputChunk) {
            this.lastInputChunk = text;
            this.callbacks.onUserTranscript(text);
          }
        } else if (type === 'outputTranscription' && typeof msg.text === 'string') {
          const text = msg.text.trim();
          if (text && text !== this.lastOutputChunk) {
            this.lastOutputChunk = text;
            this.callbacks.onAssistantTranscript(text);
          }
        } else if (type === 'interrupted') {
          this.stopPlayback();
          this.callbacks.onInterrupted();
          this.callbacks.onStatus(this.paused ? 'paused' : 'listening');
        } else if (type === 'turnComplete') {
          // Allow queued audio to finish cleanly before flipping back to listening
          if (!this.paused && this.activeSources.size === 0) {
            this.callbacks.onStatus('listening');
          }
        } else if (type === 'toolCall' && typeof msg.name === 'string') {
          const call: ToolCallRequest = {
            id: String(msg.id || `tc_${Date.now()}`),
            name: msg.name,
            args: (msg.args as Record<string, unknown>) ?? {},
          };
          this.callbacks.onStatus('analyzing');
          const result = await this.callbacks.onToolCall(call);
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(
              JSON.stringify({
                type: 'toolResponse',
                id: call.id,
                name: call.name,
                response: result,
              })
            );
          }
        } else if (type === 'error') {
          const errMsg = String(msg.message || 'Live session error');
          this.callbacks.onError(errMsg);
          reject(new Error(errMsg));
        } else if (type === 'closed') {
          if (!this.intentionallyClosed) {
            this.callbacks.onStatus('disconnected', String(msg.reason || 'Connection closed'));
          }
        }
      };

      ws.onerror = () => {
        window.clearTimeout(timeout);
        const errMsg = 'Unable to connect to Gemini Live WebSocket.';
        this.callbacks.onError(errMsg);
        reject(new Error(errMsg));
      };

      ws.onclose = () => {
        window.clearTimeout(timeout);
        this.teardownAudioInput();
        if (!this.intentionallyClosed) {
          this.callbacks.onStatus('disconnected');
        }
      };
    });
  }

  public async attachMicrophone(stream: MediaStream): Promise<void> {
    this.teardownAudioInput();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.inputCtx = new AudioCtx({ sampleRate: 16000 });
    if (this.inputCtx.state === 'suspended') {
      await this.inputCtx.resume().catch(() => {});
    }

    this.sourceNode = this.inputCtx.createMediaStreamSource(stream);
    this.processor = this.inputCtx.createScriptProcessor(4096, 1, 1);

    this.processor.onaudioprocess = (evt) => {
      const channel = evt.inputBuffer.getChannelData(0);

      // Compute RMS level for real waveform visualization
      let sum = 0;
      for (let i = 0; i < channel.length; i++) {
        sum += channel[i] * channel[i];
      }
      const rms = Math.sqrt(sum / channel.length);
      this.callbacks.onAudioLevel(this.muted || this.paused ? 0 : Math.min(1, rms * 5.2));

      if (this.muted || this.paused || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return;
      }

      const base64 = float32ToInt16Base64(channel);
      this.ws.send(JSON.stringify({ type: 'audio', data: base64 }));
    };

    this.sourceNode.connect(this.processor);
    this.processor.connect(this.inputCtx.destination);
  }

  public sendVideoFrame(base64Jpeg: string): void {
    if (this.paused || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const clean = base64Jpeg.replace(/^data:image\/\w+;base64,/, '');
    this.ws.send(JSON.stringify({ type: 'video', data: clean }));
  }

  public sendText(text: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'text', text }));
    this.callbacks.onStatus('analyzing');
  }

  public updateContext(opts: {
    language: LanguageCode;
    depth: ExplanationDepth;
    activeAssetSummary?: string;
    inventoryRecords: InventoryObservation[];
  }): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'contextUpdate', ...opts }));
  }

  private schedulePcm24k(base64: string): void {
    if (!this.outputCtx) return;
    const floats = base64ToInt16Float32(base64);
    if (floats.length === 0) return;

    const buffer = this.outputCtx.createBuffer(1, floats.length, 24000);
    buffer.copyToChannel(floats as Float32Array<ArrayBuffer>, 0);

    const src = this.outputCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.outputCtx.destination);

    const now = this.outputCtx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextStartTime);
    src.start(startAt);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
      if (this.activeSources.size === 0 && !this.paused && this.isConnected()) {
        this.callbacks.onStatus('listening');
      }
    };
  }

  private markSpeaking(): void {
    this.callbacks.onStatus('speaking');
    if (this.speakingResetTimer) window.clearTimeout(this.speakingResetTimer);
    this.speakingResetTimer = window.setTimeout(() => {
      if (this.activeSources.size === 0 && !this.paused && this.isConnected()) {
        this.callbacks.onStatus('listening');
      }
    }, 600);
  }

  public stopPlayback(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
  }

  private teardownAudioInput(): void {
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.inputCtx) {
      this.inputCtx.close().catch(() => {});
      this.inputCtx = null;
    }
  }

  public disconnect(): void {
    this.intentionallyClosed = true;
    if (this.speakingResetTimer) {
      window.clearTimeout(this.speakingResetTimer);
      this.speakingResetTimer = null;
    }
    this.stopPlayback();
    this.teardownAudioInput();
    if (this.outputCtx) {
      this.outputCtx.close().catch(() => {});
      this.outputCtx = null;
    }
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'stop' }));
        }
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
