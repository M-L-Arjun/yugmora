import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Camera,
  CameraOff,
  ChevronDown,
  ChevronUp,
  Globe,
  ImagePlus,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  Save,
  Send,
  Settings,
  ShieldAlert,
  Square,
  ZoomIn,
} from 'lucide-react';
import { getLanguageOption, getStrings } from '../data/languages';
import {
  startBrowserSpeechRecognition,
  type SpeechRecHandle,
} from '../services/audioFallback';
import type {
  BackendHealth,
  DetectedObject,
  ExplanationDepth,
  LanguageCode,
  LiveConnectionState,
  TranscriptEntry,
  VisionBackendMode,
} from '../types/axiom';
import { DetectionOverlay } from './DetectionOverlay';
import { EvidenceBadge } from './EvidenceBadge';

interface LiveViewProps {
  language: LanguageCode;
  depth: ExplanationDepth;
  health: BackendHealth | null;
  liveState: LiveConnectionState;
  audioLevel: number;
  visionBackendMode: VisionBackendMode;
  detectedObjects: DetectedObject[];
  selectedDetectionId: number | null;
  onSelectDetection: (obj: DetectedObject) => void;
  detectionError: string | null;
  isDetecting: boolean;
  lastInferenceMs: number | null;
  transcript: TranscriptEntry[];
  lastError: string | null;
  isMuted: boolean;
  isPaused: boolean;
  cameraEnabled: boolean;
  facingMode: 'environment' | 'user';
  onStartCamera: (facing?: 'environment' | 'user') => Promise<MediaStream | null>;
  onStopCamera: () => void;
  onStartLiveSession: () => void;
  onEndLiveSession: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onSwitchCamera: () => void;
  onSendText: (text: string) => void;
  onSendVideoFrame: (base64Jpeg: string) => void;
  onOpenLanguage: () => void;
  onOpenSettings: () => void;
  onOpenQr: () => void;
  onOpenUpload: (file?: File) => void;
  onExploreSelectedModel: () => void;
  onSaveSession: () => void;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  onStopSpeechPlayback: () => void;
}

const STATUS_DISPLAY: Record<LiveConnectionState, { label: string; tone: string }> = {
  disconnected: { label: 'Ready', tone: 'text-[#9CA3AF]' },
  connecting: { label: 'Connecting voice…', tone: 'text-amber-300' },
  live: { label: 'Voice Live', tone: 'text-[#22D3EE]' },
  listening: { label: 'Listening', tone: 'text-[#22D3EE]' },
  analyzing: { label: 'Analyzing…', tone: 'text-sky-300' },
  speaking: { label: 'Speaking', tone: 'text-[#22D3EE]' },
  paused: { label: 'Paused', tone: 'text-amber-300' },
  fallback: { label: 'Text / PTT Mode', tone: 'text-amber-200' },
};

export function LiveView({
  language,
  depth,
  health,
  liveState,
  audioLevel,
  visionBackendMode,
  detectedObjects,
  selectedDetectionId,
  onSelectDetection,
  detectionError,
  isDetecting,
  lastInferenceMs,
  transcript,
  lastError,
  isMuted,
  isPaused,
  cameraEnabled,
  facingMode,
  onStartCamera,
  onStopCamera,
  onStartLiveSession,
  onEndLiveSession,
  onToggleMute,
  onTogglePause,
  onSwitchCamera,
  onSendText,
  onSendVideoFrame,
  onOpenLanguage,
  onOpenSettings,
  onOpenQr,
  onOpenUpload,
  onExploreSelectedModel,
  onSaveSession,
  videoRef,
  onStopSpeechPlayback,
}: LiveViewProps) {
  const s = getStrings(language);
  const langOpt = getLanguageOption(language);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const frameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const speechRecRef = useRef<SpeechRecHandle | null>(null);

  const [showConsent, setShowConsent] = useState(false);
  const [consentAction, setConsentAction] = useState<'camera' | 'voice'>('camera');
  const [infoOpen, setInfoOpen] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [pttListening, setPttListening] = useState(false);
  const [pttInterim, setPttInterim] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [videoDims, setVideoDims] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await el.requestFullscreen();
    } catch {
      // ignore unsupported
    }
  };

  const isSessionActive =
    liveState === 'live' ||
    liveState === 'listening' ||
    liveState === 'analyzing' ||
    liveState === 'speaking' ||
    liveState === 'connecting' ||
    liveState === 'paused';

  // Periodically send video frames to Gemini Live voice session when active
  useEffect(() => {
    if (!isSessionActive || isPaused || !cameraEnabled) return;
    const interval = window.setInterval(() => {
      const video = videoRef.current;
      const canvas = frameCanvasRef.current;
      if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return;
      const maxDim = 640;
      const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      onSendVideoFrame(canvas.toDataURL('image/jpeg', 0.65));
    }, 1100);
    return () => window.clearInterval(interval);
  }, [isSessionActive, isPaused, cameraEnabled, onSendVideoFrame, videoRef]);

  const selectedObj =
    detectedObjects.find((o) => o.id === selectedDetectionId) || detectedObjects[0] || null;
  const isPerson = selectedObj?.label.toLowerCase() === 'person';

  const latestAssistant = [...transcript].reverse().find((t) => t.role === 'assistant');
  const latestUser = [...transcript].reverse().find((t) => t.role === 'user');
  const statusInfo = STATUS_DISPLAY[liveState];

  const handleOpenCameraOnly = () => {
    setLocalError(null);
    if (cameraEnabled) {
      onStopCamera();
      return;
    }
    setConsentAction('camera');
    setShowConsent(true);
  };

  const handlePrimaryLivePress = () => {
    setLocalError(null);
    if (isSessionActive) {
      onEndLiveSession();
      return;
    }
    if (!cameraEnabled) {
      setConsentAction('voice');
      setShowConsent(true);
      return;
    }
    onStartLiveSession();
  };

  const handleAcceptConsent = async () => {
    setShowConsent(false);
    setLocalError(null);
    await onStartCamera(facingMode);
    if (consentAction === 'voice') {
      onStartLiveSession();
    }
  };

  const handlePushToTalk = () => {
    onStopSpeechPlayback();
    if (pttListening) {
      speechRecRef.current?.stop();
      setPttListening(false);
      return;
    }
    setLocalError(null);
    setPttInterim('');
    const handle = startBrowserSpeechRecognition({
      languageCode: language,
      onInterim: (txt) => setPttInterim(txt),
      onFinal: (txt) => {
        setPttInterim('');
        if (txt) onSendText(txt);
      },
      onError: (msg) => {
        setLocalError(msg);
        setPttListening(false);
      },
      onEnd: () => {
        setPttListening(false);
        setPttInterim('');
      },
    });
    if (handle) {
      speechRecRef.current = handle;
      setPttListening(true);
    }
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = textInput.trim();
    if (!trimmed) return;
    onSendText(trimmed);
    setTextInput('');
  };

  const barHeights = [0.45, 0.72, 1.0, 0.78, 0.52].map((mult) => {
    const base = liveState === 'speaking' ? 14 : 6;
    const dyn = liveState === 'speaking' ? 18 : Math.round(audioLevel * 28 * mult);
    return Math.min(34, base + dyn);
  });

  return (
    <div
      ref={containerRef}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file) onOpenUpload(file);
      }}
      className={`relative flex flex-col w-full h-full bg-[#0B0D0F] overflow-hidden ${
        isDragging ? 'ring-2 ring-inset ring-[#22D3EE]' : ''
      }`}
    >
      <canvas ref={frameCanvasRef} className="hidden" />

      {/* REAL LIVE CAMERA STREAM */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          setVideoDims({ width: v.videoWidth, height: v.videoHeight });
          void v.play().catch(() => {});
        }}
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
          cameraEnabled ? 'opacity-100' : 'opacity-0'
        } ${facingMode === 'user' ? 'scale-x-[-1]' : ''}`}
      />

      {/* DYNAMIC REAL-TIME BOUNDING BOX OVERLAY */}
      {cameraEnabled && detectedObjects.length > 0 && (
        <DetectionOverlay
          objects={detectedObjects}
          selectedId={selectedObj?.id ?? null}
          onSelect={onSelectDetection}
          containerWidth={stageSize.width}
          containerHeight={stageSize.height}
          mediaWidth={videoDims.width}
          mediaHeight={videoDims.height}
          fit="cover"
          mirrored={facingMode === 'user'}
        />
      )}

      {/* IDLE BACKDROP (NO PREDEFINED SPEAKER OR FAKE RETICLE) */}
      {!cameraEnabled && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center"
          style={{
            background:
              'radial-gradient(circle at 50% 38%, rgba(34,211,238,0.08) 0%, rgba(16,18,20,0.92) 48%, #0B0D0F 100%)',
          }}
        >
          <div className="mb-7 space-y-2">
            <span className="font-display text-3xl sm:text-4xl font-semibold tracking-[0.26em] text-[#F5F5F2] block">
              AXIOM
            </span>
            <p className="text-xs sm:text-sm text-[#9CA3AF] max-w-xs mx-auto leading-relaxed">
              {s.tagline}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-3">
            <button
              type="button"
              onClick={handleOpenCameraOnly}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#22D3EE] text-[#0B0D0F] text-sm font-semibold hover:bg-[#38dcf5] transition-colors shadow-lg shadow-[#22D3EE]/15"
            >
              <Camera className="w-4 h-4" />
              Start Live Detection
            </button>
            <button
              type="button"
              onClick={() => onOpenUpload()}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-[#101214] border border-white/15 text-sm font-medium text-[#F5F5F2] hover:border-[#22D3EE]/50 transition-colors"
            >
              <ImagePlus className="w-4 h-4 text-[#22D3EE]" />
              Upload Image
            </button>
          </div>

          <p className="text-[11px] text-[#9CA3AF] mt-4 max-w-sm leading-relaxed">
            Point your camera at real objects or drop an image anywhere here. Active engine:{' '}
            <span className="text-[#F5F5F2]">
              {visionBackendMode === 'python_fastapi'
                ? 'Python FastAPI (YOLO + OWLv2 + CLIP)'
                : 'Server Vision (Gemini Multimodal)'}
            </span>
            .
          </p>

          {health && !health.hasGeminiKey && visionBackendMode === 'server_gemini_vision' && (
            <p className="text-[11px] text-amber-300 mt-3 max-w-sm">
              GEMINI_API_KEY is missing on the server. Add it in Secrets or switch to your local Python FastAPI backend in Profile.
            </p>
          )}
        </div>
      )}

      {/* Drag & drop overlay */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-[#0B0D0F]/75">
          <div className="px-6 py-4 rounded-xl bg-[#101214] border border-[#22D3EE] text-sm font-medium text-[#22D3EE]">
            Drop photo to detect objects
          </div>
        </div>
      )}

      {/* Subtle legibility scrims */}
      {cameraEnabled && (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#0B0D0F]/85 via-[#0B0D0F]/35 to-transparent" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-[#0B0D0F]/95 via-[#0B0D0F]/65 to-transparent" />
        </>
      )}

      {/* TOP BAR OVERLAY */}
      <header className="relative z-20 flex items-center justify-between px-4 sm:px-6 pt-safe py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="md:hidden font-display text-base font-semibold tracking-[0.22em] text-[#F5F5F2] whitespace-nowrap shrink-0">
            AXIOM
          </span>
          <span className={`text-xs font-medium whitespace-nowrap ${statusInfo.tone}`}>
            {cameraEnabled
              ? isDetecting
                ? 'Scanning…'
                : detectedObjects.length > 0
                ? `${detectedObjects.length} detected`
                : 'Point at an object'
              : statusInfo.label}
          </span>
          {cameraEnabled && typeof lastInferenceMs === 'number' && (
            <span className="hidden sm:inline font-mono text-[11px] text-[#9CA3AF] tabular-nums">
              · {lastInferenceMs} ms
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenLanguage}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-[#101214]/85 border border-white/10 text-xs font-medium text-[#F5F5F2] hover:border-[#22D3EE]/50 transition-colors whitespace-nowrap"
          >
            <Globe className="w-3.5 h-3.5 text-[#22D3EE]" />
            <span>{langOpt.nativeName}</span>
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-[#101214]/85 border border-white/10 text-[#9CA3AF] hover:text-[#F5F5F2] transition-colors"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open profile and settings"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-[#101214]/85 border border-white/10 text-[#9CA3AF] hover:text-[#F5F5F2] transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* CENTER EMPTY PROMPT WHEN CAMERA ACTIVE AND NOTHING DETECTED */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center pointer-events-none px-4">
        {cameraEnabled && detectedObjects.length === 0 && !detectionError && (
          <div className="px-4 py-2 rounded-lg bg-[#0B0D0F]/75 border border-white/10 text-xs text-[#F5F5F2]/90">
            Point your camera at an object.
          </div>
        )}
      </div>

      {/* LOWER OVERLAY: ERRORS, SELECTED OBJECT CARD, TRANSCRIPT & CONTROLS */}
      <div className="relative z-20 px-4 sm:px-6 pb-[74px] md:pb-5 space-y-2.5 max-w-4xl mx-auto w-full">
        {detectionError && (
          <div className="rounded-lg bg-amber-500/15 border border-amber-400/35 px-3.5 py-2 flex items-center justify-between gap-3 text-xs text-amber-200">
            <span className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="truncate">{detectionError}</span>
            </span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="text-[11px] font-medium text-[#22D3EE] underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Settings
            </button>
          </div>
        )}

        {(lastError || localError) && (
          <div className="rounded-lg bg-amber-500/12 border border-amber-400/30 px-3.5 py-2 text-xs text-amber-200">
            {localError || lastError}
          </div>
        )}

        {/* SELECTED REAL DETECTED OBJECT BAR */}
        {selectedObj && (
          <div className="rounded-xl bg-[#101214]/92 border border-[#22D3EE]/35 px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-display text-sm font-semibold text-[#F5F5F2] truncate">
                  {selectedObj.label}
                </span>
                <span className="font-mono text-[11px] text-[#22D3EE] tabular-nums">
                  {Math.round(selectedObj.confidence * 100)}%
                </span>
                <EvidenceBadge type={selectedObj.evidence} compact />
              </div>
              {selectedObj.explanation && (
                <p className="text-[11px] text-[#9CA3AF] truncate mt-0.5">
                  {selectedObj.explanation}
                </p>
              )}
              {selectedObj.uncertainty_note && (
                <p className="text-[11px] text-amber-200 mt-0.5">
                  {selectedObj.uncertainty_note}
                </p>
              )}
            </div>

            {isPerson ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/12 border border-amber-400/25 text-[11px] text-amber-200 shrink-0 whitespace-nowrap">
                <ShieldAlert className="w-3.5 h-3.5" />
                3D disabled
              </span>
            ) : selectedObj.model_available ? (
              <button
                type="button"
                onClick={onExploreSelectedModel}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#22D3EE] text-[#0B0D0F] text-xs font-semibold shadow-lg shadow-[#22D3EE]/20 hover:bg-[#38dcf5] shrink-0 whitespace-nowrap"
              >
                <ZoomIn className="w-3.5 h-3.5" />
                Explore 3D
              </button>
            ) : (
              <span className="text-[11px] text-[#9CA3AF] shrink-0 whitespace-nowrap">
                No 3D model
              </span>
            )}
          </div>
        )}

        {/* Live transcript subtitles */}
        {(pttInterim || latestUser || latestAssistant) && (
          <div className="rounded-xl bg-[#101214]/90 border border-white/[0.09] px-4 py-2.5 space-y-1">
            {(pttInterim || latestUser) && (
              <p className="text-xs text-[#9CA3AF] leading-snug">
                <span className="text-[#F5F5F2]/80 font-medium mr-1.5">You:</span>
                {pttInterim || latestUser?.text}
              </p>
            )}
            {latestAssistant && (
              <div className="flex items-start justify-between gap-3">
                <p dir={langOpt.rtl ? 'rtl' : 'ltr'} className="text-sm text-[#F5F5F2] leading-relaxed">
                  {latestAssistant.text}
                </p>
                <EvidenceBadge type={latestAssistant.evidence || 'INFERRED'} compact />
              </div>
            )}
          </div>
        )}

        {/* Quick text command / question input */}
        <form onSubmit={handleTextSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder={s.askPlaceholder}
            className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#101214]/90 border border-white/10 text-sm text-[#F5F5F2] placeholder:text-[#9CA3AF]/70 focus:outline-none focus:border-[#22D3EE]"
          />
          <button
            type="submit"
            disabled={!textInput.trim()}
            aria-label="Send question"
            className="min-w-[42px] min-h-[42px] flex items-center justify-center rounded-xl bg-[#101214]/90 border border-white/10 text-[#22D3EE] disabled:text-[#9CA3AF]/40 hover:bg-white/5 transition-colors"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>

        {/* Bottom Control Cluster */}
        <div className="flex items-center justify-between gap-2 pt-1">
          {/* Left: Upload, QR & Camera toggle */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenUpload()}
              aria-label="Upload image"
              title="Upload image"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-[#101214]/90 border border-white/12 text-[#22D3EE] hover:border-[#22D3EE]/50 transition-colors"
            >
              <ImagePlus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onOpenQr}
              aria-label="Scan QR code"
              title={s.scanQr}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-[#101214]/90 border border-white/12 text-[#F5F5F2] hover:border-[#22D3EE]/50 transition-colors"
            >
              <QrCode className="w-4 h-4" />
            </button>
            {cameraEnabled ? (
              <>
                <button
                  type="button"
                  onClick={onSwitchCamera}
                  aria-label="Switch camera"
                  title="Switch camera"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-[#101214]/90 border border-white/12 text-[#F5F5F2] hover:border-[#22D3EE]/50 transition-colors"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onStopCamera}
                  aria-label="Stop camera"
                  title="Stop camera"
                  className="hidden sm:flex min-w-[44px] min-h-[44px] items-center justify-center rounded-full bg-[#101214]/90 border border-white/12 text-[#9CA3AF] hover:text-[#F5F5F2] transition-colors"
                >
                  <CameraOff className="w-4 h-4" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleOpenCameraOnly}
                aria-label="Start camera"
                title="Start camera"
                className="hidden sm:flex min-w-[44px] min-h-[44px] items-center justify-center rounded-full bg-[#101214]/90 border border-white/12 text-[#F5F5F2] hover:border-[#22D3EE]/50 transition-colors"
              >
                <Camera className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Center: Optional Voice AI session (decoupled from camera!) */}
          <div className="flex items-center gap-2">
            {isSessionActive && (
              <>
                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
                  className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full border transition-colors ${
                    isMuted
                      ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                      : 'bg-[#101214]/90 border-white/12 text-[#F5F5F2]'
                  }`}
                >
                  {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={onTogglePause}
                  aria-label={isPaused ? 'Resume live session' : 'Pause live session'}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-[#101214]/90 border border-white/12 text-[#F5F5F2]"
                >
                  {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handlePrimaryLivePress}
              aria-label={isSessionActive ? 'End voice session' : 'Start voice assistant'}
              className={`inline-flex items-center gap-2.5 h-[52px] px-5 rounded-full font-semibold text-sm transition-colors shadow-lg ${
                isSessionActive
                  ? 'bg-[#15181C] border border-[#22D3EE]/60 text-[#22D3EE]'
                  : 'bg-[#22D3EE] text-[#0B0D0F] hover:bg-[#38dcf5]'
              }`}
            >
              {isSessionActive ? (
                <>
                  <span className="flex items-center gap-0.5 h-6" aria-hidden="true">
                    {barHeights.map((h, i) => (
                      <span
                        key={i}
                        className="w-0.5 rounded-full bg-[#22D3EE] transition-all duration-100"
                        style={{ height: `${h}px` }}
                      />
                    ))}
                  </span>
                  <Square className="w-3.5 h-3.5 fill-current" />
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  <span className="whitespace-nowrap">Voice AI</span>
                </>
              )}
            </button>

            {!isSessionActive && (
              <button
                type="button"
                onClick={handlePushToTalk}
                title="Push-to-talk"
                aria-label="Push-to-talk"
                className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full border transition-colors ${
                  pttListening
                    ? 'bg-[#22D3EE]/20 border-[#22D3EE] text-[#22D3EE]'
                    : 'bg-[#101214]/90 border-white/12 text-[#9CA3AF] hover:text-[#F5F5F2]'
                }`}
              >
                <span className="text-[10px] font-semibold">PTT</span>
              </button>
            )}
          </div>

          {/* Right: 3D Library & Collapsible Info Sheet */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onExploreSelectedModel}
              title="Open 3D Explorer"
              aria-label="Open 3D Explorer"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-[#101214]/90 border border-white/12 text-[#22D3EE] hover:border-[#22D3EE]/60 transition-colors"
            >
              <Box className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setInfoOpen((v) => !v)}
              aria-label={infoOpen ? 'Collapse details' : 'Expand details'}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-[#101214]/90 border border-white/12 text-[#F5F5F2] hover:border-white/25 transition-colors"
            >
              {infoOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* COLLAPSIBLE SESSION & OBJECT INFO */}
        {infoOpen && (
          <div className="rounded-xl bg-[#101214]/95 border border-white/12 p-4 space-y-3 max-h-56 overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#F5F5F2]">
                  {selectedObj?.label || 'No object currently detected'}
                </h3>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  {selectedObj?.category || 'Point the camera at an object or upload a photo.'}
                </p>
              </div>
              <button
                type="button"
                onClick={onSaveSession}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-[#F5F5F2] whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                Save Session
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#9CA3AF]">
              <span>Mode: {depth}</span>
              <span>·</span>
              <span>Language: {langOpt.englishName}</span>
              <span>·</span>
              <span>
                Backend: {visionBackendMode === 'python_fastapi' ? 'Python FastAPI' : 'Gemini Vision'}
              </span>
            </div>
            {detectedObjects.length > 0 && (
              <div className="space-y-1 pt-2 border-t border-white/[0.08]">
                <p className="text-[11px] text-[#9CA3AF]">Visible objects ({detectedObjects.length})</p>
                <div className="flex flex-wrap gap-1.5">
                  {detectedObjects.map((o) => (
                    <button
                      key={`${o.tracking_id ?? o.id}-${o.label}`}
                      type="button"
                      onClick={() => onSelectDetection(o)}
                      className={`px-2.5 py-1 rounded-md text-xs border transition-colors ${
                        selectedObj?.id === o.id
                          ? 'bg-[#22D3EE]/15 border-[#22D3EE]/50 text-[#22D3EE]'
                          : 'border-white/10 text-[#F5F5F2]'
                      }`}
                    >
                      {o.label} ({Math.round(o.confidence * 100)}%)
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* PRIVACY CONSENT SHEET */}
      {showConsent && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
          onClick={() => setShowConsent(false)}
        >
          <div
            role="dialog"
            aria-label="Camera access"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-[#101214] border border-white/12 p-6 space-y-4 shadow-2xl"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[#F5F5F2]">
                {consentAction === 'voice' ? 'Enable Camera & Voice' : 'Enable Live Camera'}
              </h2>
              <p className="text-sm text-[#9CA3AF] mt-1.5 leading-relaxed">
                AXIOM analyzes real frames from your camera to detect objects dynamically. No predefined objects are assumed.
              </p>
            </div>
            <ul className="text-xs text-[#9CA3AF] space-y-2 border-t border-b border-white/[0.08] py-3">
              <li>Compressed frames are analyzed by your selected vision backend ({visionBackendMode === 'python_fastapi' ? 'local Python FastAPI' : 'Server Gemini Vision'}).</li>
              <li>Video streams are not recorded. Stopping the camera immediately releases hardware tracks.</li>
            </ul>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowConsent(false)}
                className="flex-1 py-2.5 px-4 rounded-lg border border-white/12 text-sm text-[#9CA3AF] hover:text-[#F5F5F2]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleAcceptConsent}
                className="flex-1 py-2.5 px-4 rounded-lg bg-[#22D3EE] text-[#0B0D0F] text-sm font-semibold hover:bg-[#38dcf5]"
              >
                Allow &amp; Start
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
