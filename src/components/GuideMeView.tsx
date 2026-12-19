import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Compass,
  Globe,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  Pause,
  Play,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getLanguageOption } from '../data/languages';
import {
  startBrowserSpeechRecognition,
  type SpeechRecHandle,
} from '../services/audioFallback';
import {
  FrameChangeDetector,
  GuidanceVoiceController,
  PythonGuidanceSocket,
  captureVideoFrame,
  requestGuidancePlan,
  requestGuidanceVerify,
  requestScreenShareStream,
} from '../services/guidanceService';
import type { VisionConfig } from '../services/visionService';
import type {
  GuidanceAnnotation,
  GuidanceEvent,
  GuidanceInputMode,
  GuidancePlanResponse,
  GuidanceStep,
  GuidanceVerificationStatus,
  GuidanceVerifyResponse,
  LanguageCode,
} from '../types/axiom';
import { GuidanceOverlay } from './GuidanceOverlay';

interface GuideMeViewProps {
  language: LanguageCode;
  visionConfig: VisionConfig;
  onOpenLanguage: () => void;
  onOpenSettings: () => void;
  onSaveGuidanceSession: (summary: {
    objective: string;
    observedApp: string;
    stepsCompleted: number;
    totalSteps: number;
    status: string;
    events: GuidanceEvent[];
  }) => Promise<void>;
}

const QUICK_OBJECTIVES = [
  'Help me open WhatsApp',
  'Connect Bluetooth headphones',
  'Identify the correct component',
  'Teach me how to use this screen',
];

const STATUS_BADGES: Record<
  GuidanceVerificationStatus,
  { label: string; className: string }
> = {
  WAITING_FOR_ACTION: {
    label: 'Waiting for action',
    className: 'bg-white/10 text-[#9CA3AF] border-white/15',
  },
  CORRECT_ACTION: {
    label: 'Verified · Correct',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
  },
  INCORRECT_ACTION: {
    label: 'Mistake detected',
    className: 'bg-amber-500/18 text-amber-200 border-amber-400/40',
  },
  PARTIALLY_COMPLETED: {
    label: 'In progress',
    className: 'bg-sky-500/15 text-sky-200 border-sky-400/35',
  },
  UNEXPECTED_STATE: {
    label: 'Unexpected screen',
    className: 'bg-amber-500/15 text-amber-200 border-amber-400/35',
  },
  INSUFFICIENT_VISUAL_INFORMATION: {
    label: 'Unclear view',
    className: 'bg-white/10 text-amber-200 border-amber-400/30',
  },
  TASK_COMPLETED: {
    label: 'Task completed',
    className: 'bg-[#22D3EE]/18 text-[#22D3EE] border-[#22D3EE]/50',
  },
};

export function GuideMeView({
  language,
  visionConfig,
  onOpenLanguage,
  onOpenSettings,
  onSaveGuidanceSession,
}: GuideMeViewProps) {
  const langOpt = getLanguageOption(language);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const changeDetectorRef = useRef(new FrameChangeDetector(0.032));
  const voiceRef = useRef(new GuidanceVoiceController());
  const pythonWsRef = useRef<PythonGuidanceSocket | null>(null);
  const speechRecRef = useRef<SpeechRecHandle | null>(null);
  const verifyBusyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const [inputMode, setInputMode] = useState<GuidanceInputMode>('camera');
  const [mediaActive, setMediaActive] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [showScreenConsent, setShowScreenConsent] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [videoDims, setVideoDims] = useState({ width: 0, height: 0 });
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [objectiveInput, setObjectiveInput] = useState('');
  const [followUpInput, setFollowUpInput] = useState('');
  const [activeObjective, setActiveObjective] = useState('');
  const [observedApp, setObservedApp] = useState('');
  const [screenSummary, setScreenSummary] = useState('');
  const [steps, setSteps] = useState<GuidanceStep[]>([]);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [annotations, setAnnotations] = useState<GuidanceAnnotation[]>([]);
  const [verificationStatus, setVerificationStatus] =
    useState<GuidanceVerificationStatus>('WAITING_FOR_ACTION');
  const [mistakeBanner, setMistakeBanner] = useState<{
    explanation: string;
    recovery: string;
  } | null>(null);
  const [requiresSupervision, setRequiresSupervision] = useState(false);
  const [sensitivePaused, setSensitivePaused] = useState<{
    active: boolean;
    reason: string;
  }>({ active: false, reason: '' });
  const [events, setEvents] = useState<GuidanceEvent[]>([]);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [monitoringPaused, setMonitoringPaused] = useState(false);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [micListening, setMicListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastInferenceMs, setLastInferenceMs] = useState<number | null>(null);

  // Refs for async verification loop
  const stepsRef = useRef<GuidanceStep[]>(steps);
  stepsRef.current = steps;
  const stepIdxRef = useRef(currentStepIndex);
  stepIdxRef.current = currentStepIndex;
  const objectiveRef = useRef(activeObjective);
  objectiveRef.current = activeObjective;
  const observedAppRef = useRef(observedApp);
  observedAppRef.current = observedApp;
  const eventsRef = useRef<GuidanceEvent[]>(events);
  eventsRef.current = events;
  const sensitiveRef = useRef(sensitivePaused.active);
  sensitiveRef.current = sensitivePaused.active;
  const statusRef = useRef(verificationStatus);
  statusRef.current = verificationStatus;

  const pushEvent = useCallback((ev: Omit<GuidanceEvent, 'id' | 'timestamp'>) => {
    setEvents((prev) => [
      {
        ...ev,
        id: `ge_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      },
      ...prev.slice(0, 24),
    ]);
  }, []);

  useEffect(() => {
    voiceRef.current.setEnabled(voiceEnabled);
  }, [voiceEnabled]);

  useEffect(() => {
    const el = stageRef.current;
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
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const stopMedia = useCallback(() => {
    abortRef.current?.abort();
    pythonWsRef.current?.close();
    pythonWsRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    changeDetectorRef.current.reset();
    setMediaActive(false);
    setAnnotations([]);
  }, []);

  const attachStream = useCallback((stream: MediaStream, mode: GuidanceInputMode) => {
    streamRef.current = stream;
    setInputMode(mode);
    setMediaActive(true);
    setError(null);
    changeDetectorRef.current.reset();

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => {
        stopMedia();
      };
    }

    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      videoRef.current.onloadedmetadata = () => {
        const v = videoRef.current;
        if (v) {
          setVideoDims({ width: v.videoWidth, height: v.videoHeight });
          void v.play().catch(() => {});
        }
      };
      void videoRef.current.play().catch(() => {});
    }
  }, [stopMedia]);

  const startCamera = useCallback(
    async (requestedFacing?: 'environment' | 'user') => {
      stopMedia();
      setError(null);
      const target = requestedFacing ?? facingMode;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: target },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        setFacingMode(target);
        attachStream(stream, 'camera');
      } catch {
        setError('Camera permission denied or unavailable. Try Screen Share Mode instead.');
      }
    },
    [attachStream, facingMode, stopMedia]
  );

  const startScreenShare = useCallback(async () => {
    setShowScreenConsent(false);
    stopMedia();
    setError(null);
    try {
      const stream = await requestScreenShareStream();
      attachStream(stream, 'screen');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Screen sharing could not be started.');
    }
  }, [attachStream, stopMedia]);

  const applyPlanResponse = useCallback(
    (res: GuidancePlanResponse) => {
      setObservedApp(res.observed_app || '');
      setScreenSummary(res.screen_summary || '');
      setSteps(res.steps || []);
      setCurrentStepIndex(res.current_step_index || 0);
      setRequiresSupervision(Boolean(res.requires_human_supervision));
      setLastInferenceMs(typeof res.inference_ms === 'number' ? res.inference_ms : null);
      setMistakeBanner(null);

      if (res.sensitive_screen_detected) {
        setSensitivePaused({
          active: true,
          reason: res.sensitive_reason || 'Sensitive authentication or payment screen detected.',
        });
        setAnnotations([]);
        pushEvent({
          kind: 'privacy',
          status: 'SENSITIVE_PAUSED',
          message: res.sensitive_reason || 'Guidance paused for privacy on sensitive screen.',
          observedApp: res.observed_app,
        });
        void voiceRef.current.speak(
          res.spoken_message || 'Guidance paused for privacy while you complete this sensitive screen.',
          language,
          true
        );
        return;
      }

      setSensitivePaused({ active: false, reason: '' });
      setVerificationStatus('WAITING_FOR_ACTION');
      setAnnotations(res.annotations || []);
      if (res.spoken_message) {
        pushEvent({
          kind: 'plan',
          status: 'WAITING_FOR_ACTION',
          message: res.spoken_message,
          observedApp: res.observed_app,
        });
        void voiceRef.current.speak(res.spoken_message, language, true);
      }
    },
    [language, pushEvent]
  );

  const applyVerifyResponse = useCallback(
    (res: GuidanceVerifyResponse) => {
      setLastInferenceMs(typeof res.inference_ms === 'number' ? res.inference_ms : null);
      if (res.observed_app) setObservedApp(res.observed_app);

      if (res.sensitive_screen_detected) {
        setSensitivePaused({
          active: true,
          reason: res.sensitive_reason || 'Sensitive screen detected. Guidance paused.',
        });
        setAnnotations([]);
        pushEvent({
          kind: 'privacy',
          status: 'SENSITIVE_PAUSED',
          message: res.sensitive_reason || 'Paused automatically on sensitive screen.',
          observedApp: res.observed_app,
        });
        void voiceRef.current.speak(
          res.spoken_message || 'Guidance paused for privacy.',
          language,
          true
        );
        return;
      }

      setVerificationStatus(res.verification_status);
      setAnnotations(res.annotations || []);

      // Update current step record with observed result & recovery info
      const activeIdx = stepIdxRef.current;
      setSteps((prev) =>
        prev.map((st, i) => {
          if (i !== activeIdx) return st;
          const completed =
            res.advance_step &&
            (res.verification_status === 'CORRECT_ACTION' ||
              res.verification_status === 'TASK_COMPLETED');
          return {
            ...st,
            actual_observed_result: res.actual_observed_result || st.actual_observed_result,
            verification_status: res.verification_status,
            recovery_instruction: res.recovery_instruction || '',
            completed: completed || st.completed,
          };
        })
      );

      if (res.verification_status === 'INCORRECT_ACTION' || res.mistake_detected) {
        setMistakeBanner({
          explanation:
            res.mistake_explanation || res.actual_observed_result || 'An unexpected screen appeared.',
          recovery: res.recovery_instruction || 'Return to the previous screen and try again.',
        });
        pushEvent({
          kind: 'mistake',
          status: 'INCORRECT_ACTION',
          message: res.spoken_message || res.mistake_explanation || 'Mistake detected.',
          observedApp: res.observed_app,
        });
      } else if (res.verification_status === 'CORRECT_ACTION') {
        setMistakeBanner(null);
        if (res.advance_step && activeIdx + 1 < stepsRef.current.length) {
          setCurrentStepIndex(activeIdx + 1);
        }
        pushEvent({
          kind: 'verify',
          status: 'CORRECT_ACTION',
          message: res.spoken_message || 'Step verified.',
          observedApp: res.observed_app,
        });
      } else if (res.verification_status === 'TASK_COMPLETED') {
        setMistakeBanner(null);
        pushEvent({
          kind: 'complete',
          status: 'TASK_COMPLETED',
          message: res.spoken_message || 'Task completed.',
          observedApp: res.observed_app,
        });
      } else if (res.spoken_message && res.should_speak) {
        pushEvent({
          kind: 'verify',
          status: res.verification_status,
          message: res.spoken_message,
          observedApp: res.observed_app,
        });
      }

      if (res.spoken_message && res.should_speak) {
        void voiceRef.current.speak(res.spoken_message, language);
      }
    },
    [language, pushEvent]
  );

  const handleStartGuidance = useCallback(
    async (customObjective?: string) => {
      const obj = (customObjective ?? objectiveInput).trim();
      if (!obj) {
        setError('Describe what you want help with first (voice or text).');
        return;
      }
      if (!mediaActive || !videoRef.current) {
        setError('Start Camera Mode or Screen Sharing first so AXIOM can see your task.');
        return;
      }
      const frame = captureVideoFrame(videoRef.current, 1024, 0.74);
      if (!frame) {
        setError('Video stream is still warming up. Wait a moment and try again.');
        return;
      }

      setError(null);
      setActiveObjective(obj);
      setObjectiveInput('');
      setMonitoringPaused(false);
      setSensitivePaused({ active: false, reason: '' });
      setMistakeBanner(null);
      setEvents([]);
      setAnnotations([]);
      changeDetectorRef.current.reset();
      voiceRef.current.reset();
      setIsPlanning(true);

      if (visionConfig.mode === 'python_fastapi') {
        if (!pythonWsRef.current?.isOpen()) {
          const ws = new PythonGuidanceSocket({
            config: visionConfig,
            onPlan: (res) => {
              setIsPlanning(false);
              applyPlanResponse(res);
            },
            onVerify: (res) => {
              setIsVerifying(false);
              applyVerifyResponse(res);
            },
            onError: (msg) => {
              setIsPlanning(false);
              setIsVerifying(false);
              setError(msg);
            },
            onState: () => {},
          });
          ws.connect();
          pythonWsRef.current = ws;
          window.setTimeout(() => {
            if (ws.isOpen()) ws.sendPlan(obj, frame, language, inputMode);
            else {
              setIsPlanning(false);
              setError(
                `Could not connect to Python guidance WebSocket at ${visionConfig.pythonUrl}. Start backend/main.py or switch to Server Vision (Gemini) in Profile.`
              );
            }
          }, 650);
          return;
        }
        pythonWsRef.current.sendPlan(obj, frame, language, inputMode);
        return;
      }

      try {
        const res = await requestGuidancePlan({
          imageBase64: frame,
          objective: obj,
          language,
          inputMode,
        });
        applyPlanResponse(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to create guidance plan.');
      } finally {
        setIsPlanning(false);
      }
    },
    [
      applyPlanResponse,
      applyVerifyResponse,
      inputMode,
      language,
      mediaActive,
      objectiveInput,
      visionConfig,
    ]
  );

  const runVerification = useCallback(
    async (opts?: { force?: boolean; userFollowUp?: string }) => {
      const obj = objectiveRef.current;
      const step = stepsRef.current[stepIdxRef.current];
      const video = videoRef.current;
      if (!obj || !step || !video || !mediaActive || verifyBusyRef.current) return;
      if (sensitiveRef.current && !opts?.force) return;
      if (statusRef.current === 'TASK_COMPLETED' && !opts?.force && !opts?.userFollowUp) return;

      const change = changeDetectorRef.current.evaluate(video);
      if (!change.changed && !opts?.force && !opts?.userFollowUp) return;

      const frame = captureVideoFrame(video, 1024, 0.72);
      if (!frame) return;

      if (visionConfig.mode === 'python_fastapi') {
        if (pythonWsRef.current?.isOpen()) {
          setIsVerifying(true);
          pythonWsRef.current.sendFrame(frame, Boolean(opts?.force));
        }
        return;
      }

      verifyBusyRef.current = true;
      setIsVerifying(true);
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await requestGuidanceVerify({
          imageBase64: frame,
          objective: obj,
          language,
          inputMode,
          currentStepIndex: stepIdxRef.current,
          currentStep: step,
          previousObservedApp: observedAppRef.current,
          recentHistory: eventsRef.current.slice(0, 5).map((e) => `${e.status}: ${e.message}`),
          userFollowUp: opts?.userFollowUp,
          signal: controller.signal,
        });
        applyVerifyResponse(res);
      } catch (err) {
        if (err instanceof Error && err.name !== 'AbortError') {
          setError(err.message);
        }
      } finally {
        verifyBusyRef.current = false;
        setIsVerifying(false);
      }
    },
    [applyVerifyResponse, inputMode, language, mediaActive, visionConfig.mode]
  );

  // Continuous screen-change triggered action verification loop
  useEffect(() => {
    if (!mediaActive || !activeObjective || monitoringPaused || sensitivePaused.active || isPlanning) {
      return;
    }
    const timer = window.setInterval(() => {
      void runVerification();
    }, 2600);
    return () => window.clearInterval(timer);
  }, [mediaActive, activeObjective, monitoringPaused, sensitivePaused.active, isPlanning, runVerification]);

  const handleEndSession = useCallback(() => {
    abortRef.current?.abort();
    pythonWsRef.current?.reset();
    voiceRef.current.interrupt();
    setActiveObjective('');
    setSteps([]);
    setCurrentStepIndex(0);
    setAnnotations([]);
    setObservedApp('');
    setScreenSummary('');
    setMistakeBanner(null);
    setRequiresSupervision(false);
    setSensitivePaused({ active: false, reason: '' });
    setVerificationStatus('WAITING_FOR_ACTION');
    setError(null);
  }, []);

  const handleVoiceObjective = () => {
    voiceRef.current.interrupt();
    if (micListening) {
      speechRecRef.current?.stop();
      setMicListening(false);
      return;
    }
    const handle = startBrowserSpeechRecognition({
      languageCode: language,
      onInterim: (txt) => setObjectiveInput(txt),
      onFinal: (txt) => {
        if (txt) {
          setObjectiveInput(txt);
          if (mediaActive && !activeObjective) {
            void handleStartGuidance(txt);
          }
        }
      },
      onError: (msg) => {
        setError(msg);
        setMicListening(false);
      },
      onEnd: () => setMicListening(false),
    });
    if (handle) {
      speechRecRef.current = handle;
      setMicListening(true);
    }
  };

  const handleFollowUpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = followUpInput.trim();
    if (!q) return;
    setFollowUpInput('');
    pushEvent({ kind: 'followup', status: verificationStatus, message: `You: ${q}` });
    void runVerification({ force: true, userFollowUp: q });
  };

  const toggleFullscreen = async () => {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await el.requestFullscreen();
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    return () => {
      stopMedia();
      voiceRef.current.reset();
      speechRecRef.current?.stop();
    };
  }, [stopMedia]);

  const currentStep = steps[currentStepIndex] || null;
  const completedCount = steps.filter((s) => s.completed).length;
  const badge = STATUS_BADGES[verificationStatus];

  return (
    <div className="flex flex-col lg:flex-row w-full h-full bg-[#0B0D0F] overflow-hidden pb-[64px] md:pb-0">
      {/* LEFT: FULL-BLEED CAMERA / SCREEN SHARE STAGE WITH VISUAL ANNOTATIONS */}
      <div
        ref={stageRef}
        className="relative flex-1 min-h-[42vh] lg:min-h-0 bg-[#0B0D0F] flex flex-col overflow-hidden"
      >
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className={`absolute inset-0 w-full h-full transition-opacity duration-300 ${
            inputMode === 'screen' ? 'object-contain bg-black' : 'object-cover'
          } ${inputMode === 'camera' && facingMode === 'user' ? 'scale-x-[-1]' : ''} ${
            mediaActive ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {/* Visually grounded cyan/amber guidance overlays (hidden when sensitive paused) */}
        {mediaActive && !sensitivePaused.active && annotations.length > 0 && (
          <GuidanceOverlay
            annotations={annotations}
            stepNumber={currentStepIndex + 1}
            containerWidth={stageSize.width}
            containerHeight={stageSize.height}
            mediaWidth={videoDims.width}
            mediaHeight={videoDims.height}
            fit={inputMode === 'screen' ? 'contain' : 'cover'}
            mirrored={inputMode === 'camera' && facingMode === 'user'}
          />
        )}

        {/* Idle input chooser */}
        {!mediaActive && (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center"
            style={{
              background:
                'radial-gradient(circle at 50% 40%, rgba(34,211,238,0.08) 0%, rgba(16,18,20,0.94) 52%, #0B0D0F 100%)',
            }}
          >
            <Compass className="w-10 h-10 text-[#22D3EE] mb-4" />
            <h1 className="font-display text-2xl font-semibold text-[#F5F5F2] tracking-tight">
              Guide Me
            </h1>
            <p className="text-xs sm:text-sm text-[#9CA3AF] mt-2 max-w-md leading-relaxed">
              Share your screen or point your camera at a phone, computer, or device. AXIOM observes each step, verifies your actions, and corrects mistakes in real time.
            </p>
            <div className="mt-6 flex flex-col sm:flex-row items-center gap-3">
              <button
                type="button"
                onClick={() => void startCamera(facingMode)}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-[#22D3EE] text-[#0B0D0F] text-sm font-semibold hover:bg-[#38dcf5] transition-colors"
              >
                <Camera className="w-4 h-4" />
                Camera Mode
              </button>
              <button
                type="button"
                onClick={() => setShowScreenConsent(true)}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-[#101214] border border-white/15 text-sm font-medium text-[#F5F5F2] hover:border-[#22D3EE]/50 transition-colors"
              >
                <MonitorUp className="w-4 h-4 text-[#22D3EE]" />
                Share Screen
              </button>
            </div>
            <p className="text-[11px] text-[#9CA3AF] mt-4 max-w-sm">
              Browser screen annotations appear inside this preview and never overlay outside the browser window.
            </p>
          </div>
        )}

        {/* Top overlay bar */}
        <header className="relative z-20 flex items-center justify-between gap-2 px-4 py-3 bg-gradient-to-b from-[#0B0D0F]/90 to-transparent">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#101214]/90 border border-white/10 text-[11px] font-medium text-[#F5F5F2] whitespace-nowrap">
              {inputMode === 'screen' ? (
                <MonitorUp className="w-3.5 h-3.5 text-[#22D3EE]" />
              ) : (
                <Camera className="w-3.5 h-3.5 text-[#22D3EE]" />
              )}
              {inputMode === 'screen' ? 'Screen Share' : 'Camera'}
            </span>
            {observedApp && (
              <span className="hidden sm:inline text-xs text-[#F5F5F2]/90 truncate max-w-[180px]">
                {observedApp}
              </span>
            )}
            {typeof lastInferenceMs === 'number' && (
              <span className="hidden md:inline font-mono text-[11px] text-[#9CA3AF] tabular-nums">
                {lastInferenceMs} ms
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenLanguage}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#101214]/90 border border-white/10 text-xs text-[#F5F5F2] hover:border-[#22D3EE]/50"
            >
              <Globe className="w-3.5 h-3.5 text-[#22D3EE]" />
              <span className="hidden sm:inline">{langOpt.nativeName}</span>
            </button>
            <button
              type="button"
              onClick={() => setVoiceEnabled((v) => !v)}
              title={voiceEnabled ? 'Mute proactive voice' : 'Enable proactive voice'}
              aria-label={voiceEnabled ? 'Mute voice' : 'Enable voice'}
              className={`p-2 rounded-lg bg-[#101214]/90 border ${
                voiceEnabled ? 'border-[#22D3EE]/40 text-[#22D3EE]' : 'border-white/10 text-[#9CA3AF]'
              }`}
            >
              {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
            {mediaActive && inputMode === 'camera' && (
              <button
                type="button"
                onClick={() => void startCamera(facingMode === 'environment' ? 'user' : 'environment')}
                title="Switch camera"
                aria-label="Switch camera"
                className="p-2 rounded-lg bg-[#101214]/90 border border-white/10 text-[#F5F5F2]"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen preview'}
              className="p-2 rounded-lg bg-[#101214]/90 border border-white/10 text-[#9CA3AF] hover:text-[#F5F5F2]"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            {mediaActive && (
              <button
                type="button"
                onClick={stopMedia}
                aria-label="Stop sharing"
                title="Stop camera / screen share"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/20 border border-rose-400/40 text-xs font-medium text-rose-200 hover:bg-rose-500/30"
              >
                <CameraOff className="w-3.5 h-3.5" />
                Stop
              </button>
            )}
          </div>
        </header>

        {/* Bottom stage privacy pause overlay */}
        {sensitivePaused.active && (
          <div className="relative z-20 m-auto max-w-md mx-4 rounded-xl bg-[#101214]/95 border border-amber-400/50 p-4 text-center space-y-2.5 shadow-2xl">
            <ShieldAlert className="w-7 h-7 text-amber-300 mx-auto" />
            <p className="text-sm font-semibold text-[#F5F5F2]">Guidance Paused for Privacy</p>
            <p className="text-xs text-amber-200 leading-relaxed">
              {sensitivePaused.reason || 'A password, PIN, OTP, or payment screen was detected. Complete it privately, then resume.'}
            </p>
            <button
              type="button"
              onClick={() => {
                setSensitivePaused({ active: false, reason: '' });
                void runVerification({ force: true });
              }}
              className="px-4 py-2 rounded-lg bg-[#22D3EE] text-[#0B0D0F] text-xs font-semibold hover:bg-[#38dcf5]"
            >
              Resume Verification
            </button>
          </div>
        )}
      </div>

      {/* RIGHT: GUIDANCE PLANNER, VERIFICATION & RECOVERY PANEL */}
      <aside className="w-full lg:w-[390px] xl:w-[420px] shrink-0 h-[48vh] lg:h-full bg-[#101214] border-t lg:border-t-0 lg:border-l border-white/[0.08] flex flex-col overflow-hidden">
        {/* Panel Header */}
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-[#F5F5F2] truncate">
              {activeObjective || 'Start a Guided Task'}
            </h2>
            <p className="text-[11px] text-[#9CA3AF] truncate">
              {visionConfig.mode === 'python_fastapi'
                ? 'Python FastAPI (/ws/guide)'
                : 'Server Multimodal Vision'}
            </p>
          </div>
          {activeObjective && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setMonitoringPaused((p) => !p)}
                title={monitoringPaused ? 'Resume monitoring' : 'Pause monitoring'}
                className="p-2 rounded-lg border border-white/10 text-[#F5F5F2] hover:bg-white/5"
              >
                {monitoringPaused ? <Play className="w-3.5 h-3.5 text-[#22D3EE]" /> : <Pause className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() =>
                  void onSaveGuidanceSession({
                    objective: activeObjective,
                    observedApp,
                    stepsCompleted: completedCount,
                    totalSteps: steps.length,
                    status: verificationStatus,
                    events,
                  })
                }
                title="Save guidance session"
                className="p-2 rounded-lg border border-white/10 text-[#F5F5F2] hover:bg-white/5"
              >
                <Save className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleEndSession}
                title="End guidance task"
                className="p-2 rounded-lg border border-white/10 text-rose-300 hover:bg-rose-500/10"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            </div>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div className="rounded-lg bg-amber-500/12 border border-amber-400/35 p-3 text-xs text-amber-200 space-y-1.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-[11px] font-medium text-[#22D3EE] underline underline-offset-4"
              >
                Check Vision Backend in Profile
              </button>
            </div>
          )}

          {!activeObjective ? (
            <div className="space-y-4">
              <p className="text-xs text-[#9CA3AF] leading-relaxed">
                Tell AXIOM your goal in English, Telugu, Hindi, or mixed code-switching. AXIOM plans steps from what is actually visible and verifies each action automatically.
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleStartGuidance();
                }}
                className="space-y-2.5"
              >
                <textarea
                  rows={2}
                  value={objectiveInput}
                  onChange={(e) => setObjectiveInput(e.target.value)}
                  placeholder='e.g. "Help me open WhatsApp" or "Bluetooth headphones ఎలా కనెక్ట్ చేయాలి?"'
                  className="w-full px-3 py-2.5 rounded-xl bg-[#0B0D0F] border border-white/12 text-sm text-[#F5F5F2] placeholder:text-[#9CA3AF]/60 focus:outline-none focus:border-[#22D3EE] resize-none"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleVoiceObjective}
                    aria-label="Speak objective"
                    className={`min-w-[42px] min-h-[40px] flex items-center justify-center rounded-lg border transition-colors ${
                      micListening
                        ? 'bg-[#22D3EE]/20 border-[#22D3EE] text-[#22D3EE]'
                        : 'border-white/12 text-[#F5F5F2] hover:bg-white/5'
                    }`}
                  >
                    {micListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>
                  <button
                    type="submit"
                    disabled={isPlanning || !objectiveInput.trim()}
                    className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#22D3EE] text-[#0B0D0F] text-xs font-semibold hover:bg-[#38dcf5] disabled:opacity-50"
                  >
                    {isPlanning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {isPlanning ? 'Analyzing view…' : 'Start Guided Task'}
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                <p className="text-[11px] font-medium text-[#9CA3AF]">Quick objective prompts</p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_OBJECTIVES.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setObjectiveInput(q)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#0B0D0F] border border-white/10 text-[11px] text-[#F5F5F2] hover:border-[#22D3EE]/50 transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Live status & progress */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium ${badge.className}`}
                >
                  {isVerifying && <Loader2 className="w-3 h-3 animate-spin" />}
                  {badge.label}
                </span>
                <span className="font-mono text-[11px] text-[#9CA3AF] tabular-nums">
                  {completedCount} / {steps.length} verified
                </span>
              </div>

              {requiresSupervision && (
                <div className="rounded-lg bg-amber-500/12 border border-amber-400/35 p-3 flex items-start gap-2 text-xs text-amber-100 leading-relaxed">
                  <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <span>
                    Consequential procedure detected. Consult approved SOP documentation and ensure qualified human supervision.
                  </span>
                </div>
              )}

              {/* Intelligent Mistake Recovery Card */}
              {mistakeBanner && (
                <div className="rounded-xl bg-amber-500/12 border border-amber-400/45 p-3.5 space-y-1.5">
                  <p className="text-[11px] font-semibold text-amber-300">Correction · Resume Task</p>
                  <p className="text-xs text-[#F5F5F2] leading-relaxed">{mistakeBanner.explanation}</p>
                  <p className="text-xs text-amber-100 font-medium leading-relaxed">
                    Recovery: {mistakeBanner.recovery}
                  </p>
                </div>
              )}

              {/* Current Active Step Card */}
              {currentStep && (
                <div className="rounded-xl bg-[#0B0D0F] border border-[#22D3EE]/35 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-[#22D3EE]">
                      STEP {currentStepIndex + 1} OF {steps.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => void runVerification({ force: true })}
                      disabled={isVerifying || sensitivePaused.active}
                      className="text-[11px] font-medium text-[#22D3EE] hover:underline underline-offset-4 disabled:opacity-50"
                    >
                      Verify Now
                    </button>
                  </div>
                  <p className="text-sm font-medium text-[#F5F5F2] leading-relaxed">
                    {currentStep.instruction}
                  </p>
                  <p className="text-[11px] text-[#9CA3AF]">
                    Expected: {currentStep.expected_result}
                  </p>
                  {currentStep.actual_observed_result && (
                    <p className="text-[11px] text-[#F5F5F2]/80 border-t border-white/[0.06] pt-1.5">
                      Observed: {currentStep.actual_observed_result}
                    </p>
                  )}
                </div>
              )}

              {screenSummary && (
                <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
                  Initial view: {screenSummary}
                </p>
              )}

              {/* All Steps List */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-[#9CA3AF]">Task Plan</p>
                <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
                  {steps.map((st, idx) => (
                    <div
                      key={idx}
                      className={`py-2.5 flex items-start gap-2.5 text-xs ${
                        idx === currentStepIndex ? 'text-[#F5F5F2]' : 'text-[#9CA3AF]'
                      }`}
                    >
                      <span className="shrink-0 mt-0.5">
                        {st.completed ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-300" />
                        ) : (
                          <span
                            className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-mono ${
                              idx === currentStepIndex
                                ? 'bg-[#22D3EE] text-[#0B0D0F] font-bold'
                                : 'bg-white/10 text-[#9CA3AF]'
                            }`}
                          >
                            {idx + 1}
                          </span>
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className={st.completed ? 'line-through opacity-75' : ''}>{st.instruction}</p>
                        {st.recovery_instruction && !st.completed && (
                          <p className="text-[11px] text-amber-200 mt-0.5">
                            Tip: {st.recovery_instruction}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Recent verification log */}
              {events.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-white/[0.08]">
                  <p className="text-[11px] font-medium text-[#9CA3AF]">Live Guidance Log</p>
                  <div className="space-y-2 max-h-36 overflow-y-auto">
                    {events.slice(0, 8).map((ev) => (
                      <div key={ev.id} className="text-[11px] leading-snug">
                        <span className="font-mono text-[#9CA3AF]/70 mr-1.5">{ev.timestamp}</span>
                        <span className={ev.kind === 'mistake' ? 'text-amber-200' : 'text-[#F5F5F2]/90'}>
                          {ev.message}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Follow-up question bar while task is active */}
        {activeObjective && (
          <form
            onSubmit={handleFollowUpSubmit}
            className="px-4 py-3 border-t border-white/[0.08] flex items-center gap-2"
          >
            <input
              type="text"
              value={followUpInput}
              onChange={(e) => setFollowUpInput(e.target.value)}
              placeholder="Ask a follow-up question…"
              className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-xs text-[#F5F5F2] placeholder:text-[#9CA3AF]/60 focus:outline-none focus:border-[#22D3EE]"
            />
            <button
              type="submit"
              disabled={!followUpInput.trim() || isVerifying}
              aria-label="Send follow-up"
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg bg-[#22D3EE] text-[#0B0D0F] disabled:opacity-40"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        )}
      </aside>

      {/* SCREEN SHARING EXPLICIT CONSENT MODAL */}
      {showScreenConsent && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
          onClick={() => setShowScreenConsent(false)}
        >
          <div
            role="dialog"
            aria-label="Screen sharing consent"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-[#101214] border border-white/12 p-6 space-y-4 shadow-2xl"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[#F5F5F2]">
                Share Your Screen for Guidance
              </h2>
              <p className="text-sm text-[#9CA3AF] mt-1.5 leading-relaxed">
                AXIOM uses browser screen capture strictly while this session is active to read buttons, menus, and progress in real time.
              </p>
            </div>
            <ul className="text-xs text-[#9CA3AF] space-y-2 border-t border-b border-white/[0.08] py-3">
              <li>Only changed frames are analyzed — identical frames are skipped automatically.</li>
              <li>Guidance pauses automatically if password, PIN, OTP, or payment screens appear.</li>
              <li>AXIOM never clicks or operates applications on your behalf.</li>
              <li>You can stop sharing at any moment from the top bar or your browser controls.</li>
            </ul>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowScreenConsent(false)}
                className="flex-1 py-2.5 px-4 rounded-lg border border-white/12 text-sm text-[#9CA3AF] hover:text-[#F5F5F2]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void startScreenShare()}
                className="flex-1 py-2.5 px-4 rounded-lg bg-[#22D3EE] text-[#0B0D0F] text-sm font-semibold hover:bg-[#38dcf5]"
              >
                Allow &amp; Share
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
