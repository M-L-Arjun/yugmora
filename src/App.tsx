import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ExploreView } from './components/ExploreView';
import { GuideMeView } from './components/GuideMeView';
import { ImageUploader } from './components/ImageUploader';
import { InventoryView } from './components/InventoryView';
import { LanguageSelector } from './components/LanguageSelector';
import { LiveView } from './components/LiveView';
import { DesktopSidebar, MobileBottomNav } from './components/NavChrome';
import { ProfileView } from './components/ProfileView';
import { QRGeneratorModal } from './components/QRGeneratorModal';
import { QRScannerModal } from './components/QRScannerModal';
import { WorkspaceView } from './components/WorkspaceView';
import { getModelDefinition, resolveModelForLabel } from './data/modelRegistry';
import { DEMO_USERS } from './data/sampleAssets';
import { speakFallback, stopFallbackSpeech } from './services/audioFallback';
import { backendAdapter } from './services/backendAdapter';
import { AxiomLiveClient } from './services/liveClient';
import {
  ClientObjectTracker,
  PythonVisionSocket,
  detectObjectsViaServerGemini,
} from './services/visionService';
import type {
  AssetRecord,
  BackendHealth,
  DetectedObject,
  ExplanationDepth,
  InventoryObservation,
  LanguageCode,
  LiveConnectionState,
  NavTab,
  SavedSession,
  SupportedModelId,
  ToolCallRequest,
  ToolCallResult,
  TranscriptEntry,
  UserProfile,
  Viewer3DState,
  VisionBackendMode,
} from './types/axiom';

const STORAGE_VISION_MODE = 'axiom_vision_mode_v2';
const STORAGE_PYTHON_URL = 'axiom_python_url_v2';

const INITIAL_VIEWER_STATE: Viewer3DState = {
  modelId: '',
  exploded: 0,
  transparency: 0,
  selectedComponentId: null,
  isolatedComponentId: null,
  showConnections: false,
  viewMode: 'standard',
  cameraFocusTarget: null,
  resetCounter: 0,
};

function makeContextSummary(
  detected: DetectedObject[],
  selected: DetectedObject | null,
  activeModelId: SupportedModelId | null
): string {
  const parts: string[] = [];
  if (detected.length === 0) {
    parts.push('Live detections: NONE (no clear object currently detected).');
  } else {
    const list = detected
      .map(
        (d) =>
          `[id=${d.id}] ${d.label} (${Math.round(d.confidence * 100)}%${
            d.model_available ? `, model=${d.model_id}` : ', no 3D model'
          })`
      )
      .join('; ');
    parts.push(`Currently detected objects: ${list}.`);
  }
  if (selected) {
    parts.push(`Selected object: ${selected.label}${selected.explanation ? ` — ${selected.explanation}` : ''}`);
  }
  if (activeModelId) {
    const def = getModelDefinition(activeModelId);
    if (def) {
      parts.push(
        `Open 3D Model: ${def.id} (${def.name}). Valid component IDs: ${def.components
          .map((c) => c.id)
          .join(', ')}.`
      );
    }
  } else {
    parts.push('Open 3D Model: none.');
  }
  return parts.join('\n');
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('live');
  const [language, setLanguage] = useState<LanguageCode>('auto');
  const [depth, setDepth] = useState<ExplanationDepth>('beginner');
  const [currentUser, setCurrentUser] = useState<UserProfile>(DEMO_USERS[0]);
  const [health, setHealth] = useState<BackendHealth | null>(null);

  // Vision backend config (persisted cleanly in localStorage)
  const [visionBackendMode, setVisionBackendMode] = useState<VisionBackendMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_VISION_MODE);
      return saved === 'python_fastapi' ? 'python_fastapi' : 'server_gemini_vision';
    } catch {
      return 'server_gemini_vision';
    }
  });
  const [pythonBackendUrl, setPythonBackendUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_PYTHON_URL) || 'http://localhost:8000';
    } catch {
      return 'http://localhost:8000';
    }
  });

  // REAL dynamic state — starts completely empty (NO default speaker!)
  const [detectedObjects, setDetectedObjects] = useState<DetectedObject[]>([]);
  const [selectedDetectionId, setSelectedDetectionId] = useState<number | null>(null);
  const [activeModelId, setActiveModelId] = useState<SupportedModelId | null>(null);
  const [viewerState, setViewerState] = useState<Viewer3DState>(INITIAL_VIEWER_STATE);

  const [detectionError, setDetectionError] = useState<string | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const [lastInferenceMs, setLastInferenceMs] = useState<number | null>(null);

  // Persistent data
  const [inventory, setInventory] = useState<InventoryObservation[]>([]);
  const [sessions, setSessions] = useState<SavedSession[]>([]);

  // Live camera & voice state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const liveClientRef = useRef<AxiomLiveClient | null>(null);
  const trackerRef = useRef(new ClientObjectTracker());
  const pythonWsRef = useRef<PythonVisionSocket | null>(null);
  const detectBusyRef = useRef(false);
  const detectAbortRef = useRef<AbortController | null>(null);

  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [liveState, setLiveState] = useState<LiveConnectionState>('disconnected');
  const [audioLevel, setAudioLevel] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [lastError, setLastError] = useState<string | null>(null);

  // Modals & uploader
  const [langModalOpen, setLangModalOpen] = useState(false);
  const [qrScanOpen, setQrScanOpen] = useState(false);
  const [qrGenOpen, setQrGenOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pendingUploadFile, setPendingUploadFile] = useState<File | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Refs for latest state in async loops/tools
  const detectedRef = useRef<DetectedObject[]>(detectedObjects);
  detectedRef.current = detectedObjects;
  const selectedDetIdRef = useRef<number | null>(selectedDetectionId);
  selectedDetIdRef.current = selectedDetectionId;
  const activeModelIdRef = useRef<SupportedModelId | null>(activeModelId);
  activeModelIdRef.current = activeModelId;
  const inventoryRef = useRef<InventoryObservation[]>(inventory);
  inventoryRef.current = inventory;
  const currentUserRef = useRef<UserProfile>(currentUser);
  currentUserRef.current = currentUser;
  const languageRef = useRef<LanguageCode>(language);
  languageRef.current = language;
  const depthRef = useRef<ExplanationDepth>(depth);
  depthRef.current = depth;
  const transcriptRef = useRef<TranscriptEntry[]>(transcript);
  transcriptRef.current = transcript;

  const selectedDetection =
    detectedObjects.find((o) => o.id === selectedDetectionId) || detectedObjects[0] || null;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3000);
  }, []);

  const appendTranscript = useCallback(
    (entry: Omit<TranscriptEntry, 'id' | 'timestamp'>) => {
      setTranscript((prev) => [
        ...prev.slice(-40),
        {
          ...entry,
          id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
        },
      ]);
    },
    []
  );

  // Persist vision config
  const handleChangeVisionMode = useCallback((mode: VisionBackendMode) => {
    setVisionBackendMode(mode);
    setDetectionError(null);
    setDetectedObjects([]);
    setSelectedDetectionId(null);
    trackerRef.current.reset();
    try {
      localStorage.setItem(STORAGE_VISION_MODE, mode);
    } catch {
      // ignore
    }
  }, []);

  const handleChangePythonUrl = useCallback((url: string) => {
    setPythonBackendUrl(url);
    try {
      localStorage.setItem(STORAGE_PYTHON_URL, url);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    backendAdapter.getHealth().then(setHealth);
    backendAdapter.listInventory().then(setInventory);
    backendAdapter.listSessions().then(setSessions);
    const unsub = backendAdapter.watchGallery(setSessions);
    return () => unsub();
  }, []);

  const updateViewer = useCallback((patch: Partial<Viewer3DState>) => {
    setViewerState((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetViewer = useCallback(() => {
    setViewerState((prev) => ({
      ...INITIAL_VIEWER_STATE,
      modelId: prev.modelId,
      resetCounter: prev.resetCounter + 1,
    }));
  }, []);

  const openModelById = useCallback(
    (modelId: SupportedModelId, explode = 0.85) => {
      const def = getModelDefinition(modelId);
      if (!def) return;
      setActiveModelId(modelId);
      setViewerState({
        ...INITIAL_VIEWER_STATE,
        modelId: def.id,
        exploded: explode,
        resetCounter: 1,
      });
      setActiveTab('explore');
      showToast(`Opened 3D Explorer · ${def.name}`);
    },
    [showToast]
  );

  // Real-time object detection pipeline (Server Gemini Vision OR Python FastAPI WebSocket)
  useEffect(() => {
    if (!cameraEnabled || isPaused || activeTab !== 'live') {
      pythonWsRef.current?.close();
      pythonWsRef.current = null;
      detectAbortRef.current?.abort();
      detectBusyRef.current = false;
      setIsDetecting(false);
      return;
    }

    const captureFrame = (maxDim = 640, quality = 0.65): string | null => {
      const v = videoRef.current;
      if (!v || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return null;
      const scale = Math.min(1, maxDim / Math.max(v.videoWidth, v.videoHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(v.videoWidth * scale));
      c.height = Math.max(1, Math.round(v.videoHeight * scale));
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(v, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', quality);
    };

    if (visionBackendMode === 'python_fastapi') {
      const ws = new PythonVisionSocket({
        pythonUrl: pythonBackendUrl,
        onResult: (res) => {
          setDetectionError(null);
          setLastInferenceMs(res.inference_ms ?? null);
          setDetectedObjects(res.objects);
          setSelectedDetectionId((prev) =>
            prev && res.objects.some((o) => o.id === prev) ? prev : res.objects[0]?.id ?? null
          );
        },
        onError: (msg) => {
          setDetectionError(msg);
          setDetectedObjects([]);
          setSelectedDetectionId(null);
        },
        onState: (connected) => {
          setIsDetecting(connected);
        },
      });
      ws.connect();
      pythonWsRef.current = ws;

      const timer = window.setInterval(() => {
        if (!ws.isOpen()) return;
        const jpeg = captureFrame(640, 0.72);
        if (jpeg) ws.sendFrame(jpeg);
      }, 280);

      return () => {
        window.clearInterval(timer);
        ws.close();
        pythonWsRef.current = null;
      };
    }

    // Server-side Gemini multimodal vision (paced loop, drops stale frames)
    let cancelled = false;
    const runPass = async () => {
      if (cancelled || detectBusyRef.current) return;
      const jpeg = captureFrame(640, 0.62);
      if (!jpeg) return;

      detectBusyRef.current = true;
      setIsDetecting(true);
      const controller = new AbortController();
      detectAbortRef.current = controller;

      try {
        const res = await detectObjectsViaServerGemini(jpeg, 'image/jpeg', 'live', controller.signal);
        if (cancelled) return;
        const tracked = trackerRef.current.update(res.objects);
        setDetectionError(null);
        setLastInferenceMs(res.inference_ms ?? null);
        setDetectedObjects(tracked);
        setSelectedDetectionId((prev) =>
          prev && tracked.some((o) => o.id === prev) ? prev : tracked[0]?.id ?? null
        );
      } catch (err) {
        if (!cancelled && err instanceof Error && err.name !== 'AbortError') {
          setDetectionError(err.message);
        }
      } finally {
        detectBusyRef.current = false;
        if (!cancelled) setIsDetecting(false);
      }
    };

    const initialTimer = window.setTimeout(() => void runPass(), 450);
    const interval = window.setInterval(() => void runPass(), 1450);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
      detectAbortRef.current?.abort();
      detectBusyRef.current = false;
      setIsDetecting(false);
    };
  }, [cameraEnabled, isPaused, activeTab, visionBackendMode, pythonBackendUrl]);

  // Context-aware tool executor wired strictly to current real detections & 6-model registry
  const executeToolCall = useCallback(
    async (call: ToolCallRequest): Promise<ToolCallResult> => {
      const args = call.args || {};
      const detList = detectedRef.current;
      const currentModel = getModelDefinition(activeModelIdRef.current);

      const validateCompId = (raw: unknown): string | null => {
        if (!currentModel) return null;
        const candidate = String(raw || '').trim().toLowerCase();
        const exact = currentModel.components.find((c) => c.id === candidate);
        if (exact) return exact.id;
        const fuzzy = currentModel.components.find(
          (c) =>
            c.name.toLowerCase().includes(candidate) ||
            candidate.includes(c.id.replace(/_/g, ' '))
        );
        return fuzzy ? fuzzy.id : null;
      };

      try {
        switch (call.name) {
          case 'getCurrentDetections': {
            if (detList.length === 0) {
              return { ok: true, message: 'No objects are currently detected in the camera view.' };
            }
            return {
              ok: true,
              message: detList
                .map((d) => `${d.label} (${Math.round(d.confidence * 100)}%, 3D=${d.model_available})`)
                .join('; '),
              data: { count: detList.length, objects: detList as unknown as Record<string, unknown> },
            };
          }

          case 'selectObject': {
            const labelQuery = String(args.label || args.objectId || '').toLowerCase();
            const match = detList.find(
              (d) =>
                d.label.toLowerCase().includes(labelQuery) ||
                String(d.id) === labelQuery
            );
            if (!match) {
              return { ok: false, message: `No detected object matches "${labelQuery}".` };
            }
            setSelectedDetectionId(match.id);
            return { ok: true, message: `Selected ${match.label}.` };
          }

          case 'open3DModel':
          case 'openModel': {
            const requested = String(args.modelId || '').trim().toLowerCase();
            let resolved: SupportedModelId | null = resolveModelForLabel(requested);
            if (!resolved && getModelDefinition(requested)) {
              resolved = requested as SupportedModelId;
            }
            if (!resolved) {
              const sel = detList.find((d) => d.id === selectedDetIdRef.current) || detList[0];
              if (sel?.label.toLowerCase() === 'person') {
                return { ok: false, message: 'Mechanical 3D exploded views are disabled for a detected Person.' };
              }
              resolved = sel?.model_id ?? null;
            }
            if (!resolved) {
              return {
                ok: false,
                message: 'No matching 3D model is available for the currently detected object.',
              };
            }
            openModelById(resolved, args.exploded === false ? 0 : 0.9);
            return { ok: true, message: `Opened 3D exploded model: ${resolved}.` };
          }

          case 'explodeModel':
          case 'toggleExplodedView': {
            if (!currentModel) return { ok: false, message: 'No 3D model is currently open.' };
            const level =
              typeof args.level === 'number'
                ? Math.max(0, Math.min(1, args.level))
                : args.exploded === false
                ? 0
                : 1;
            setActiveTab('explore');
            setViewerState((prev) => ({ ...prev, exploded: level }));
            return { ok: true, message: `Exploded view set to ${Math.round(level * 100)}%.` };
          }

          case 'reassembleModel': {
            if (!currentModel) return { ok: false, message: 'No 3D model is currently open.' };
            setViewerState((prev) => ({ ...prev, exploded: 0 }));
            return { ok: true, message: 'Model reassembled.' };
          }

          case 'highlightComponent': {
            const cid = validateCompId(args.componentId);
            if (!cid || !currentModel) {
              return { ok: false, message: 'Component not found in the active 3D model.' };
            }
            setActiveTab('explore');
            setViewerState((prev) => ({
              ...prev,
              exploded: Math.max(prev.exploded, 0.72),
              selectedComponentId: cid,
              isolatedComponentId: null,
              cameraFocusTarget: cid,
            }));
            return { ok: true, message: `Highlighted ${cid}.` };
          }

          case 'isolateComponent': {
            const cid = validateCompId(args.componentId);
            if (!cid) return { ok: false, message: 'Component not found in the active 3D model.' };
            setActiveTab('explore');
            setViewerState((prev) => ({
              ...prev,
              selectedComponentId: cid,
              isolatedComponentId: cid,
              cameraFocusTarget: cid,
            }));
            return { ok: true, message: `Isolated ${cid}.` };
          }

          case 'zoomToComponent': {
            const cid = validateCompId(args.componentId);
            if (!cid) return { ok: false, message: 'Component not found in the active 3D model.' };
            setActiveTab('explore');
            setViewerState((prev) => ({
              ...prev,
              exploded: Math.max(prev.exploded, 0.8),
              selectedComponentId: cid,
              cameraFocusTarget: null,
            }));
            window.setTimeout(() => {
              setViewerState((prev) => ({ ...prev, cameraFocusTarget: cid }));
            }, 30);
            return { ok: true, message: `Zoomed to ${cid}.` };
          }

          case 'changeTransparency':
          case 'setTransparency': {
            const val = typeof args.opacity === 'number' ? Math.max(0, Math.min(0.85, args.opacity)) : 0.72;
            setActiveTab('explore');
            setViewerState((prev) => ({
              ...prev,
              transparency: val,
              viewMode: val > 0.2 ? 'xray' : 'standard',
            }));
            return { ok: true, message: `Transparency set to ${Math.round(val * 100)}%.` };
          }

          case 'resetView':
          case 'resetModel': {
            resetViewer();
            return { ok: true, message: '3D view reset.' };
          }

          case 'explainComponent': {
            const cid = validateCompId(args.componentId);
            const comp = cid && currentModel ? currentModel.components.find((c) => c.id === cid) : null;
            if (!comp) return { ok: false, message: 'Component not found in the active 3D model.' };
            return { ok: true, message: comp.explanations[depthRef.current] };
          }

          case 'resolveAsset': {
            const res = await backendAdapter.resolveScan(String(args.query || ''));
            if (res.matched && res.asset) {
              const mapped = resolveModelForLabel(res.asset.name);
              if (mapped) openModelById(mapped, 0.2);
              return { ok: true, message: `Resolved ${res.asset.assetId}: ${res.asset.name}` };
            }
            return { ok: false, message: 'No matching registered asset found.' };
          }

          case 'getInventoryRecords': {
            return {
              ok: true,
              message: `Found ${inventoryRef.current.length} inventory lot(s).`,
              data: { records: inventoryRef.current.slice(0, 20) as unknown as Record<string, unknown> },
            };
          }

          case 'compareExpiryDates': {
            const query = String(args.productQuery || '').toLowerCase();
            const dated = inventoryRef.current
              .filter(
                (r) =>
                  (!query ||
                    r.productName.toLowerCase().includes(query) ||
                    r.barcode.includes(query)) &&
                  (r.expiryDate || r.useByDate || r.bestBeforeDate)
              )
              .sort((a, b) =>
                (a.expiryDate || a.useByDate || a.bestBeforeDate).localeCompare(
                  b.expiryDate || b.useByDate || b.bestBeforeDate
                )
              );
            if (!dated.length) return { ok: true, message: 'No dated inventory lots matched.' };
            const first = dated[0];
            return {
              ok: true,
              message: `Earliest lot: ${first.productName}, Batch ${first.batchNumber}, Date ${
                first.expiryDate || first.useByDate || first.bestBeforeDate
              }.`,
            };
          }

          case 'saveObservation': {
            const note = String(args.note || '').trim();
            if (!note) return { ok: false, message: 'Note cannot be empty.' };
            await backendAdapter.addAnnotation({
              assetId: activeModelIdRef.current ? `MODEL:${activeModelIdRef.current}` : 'LIVE',
              componentId: viewerState.selectedComponentId || 'general',
              authorName: currentUserRef.current.name,
              authorRole: currentUserRef.current.role,
              note,
              evidence: 'OBSERVED',
            });
            showToast('Observation saved');
            return { ok: true, message: 'Saved observation.' };
          }

          default:
            return { ok: false, message: `Unknown tool: ${call.name}` };
        }
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : 'Tool error' };
      }
    },
    [openModelById, resetViewer, showToast, viewerState.selectedComponentId]
  );

  // Camera lifecycle (independent of Gemini Live!)
  const stopCamera = useCallback(() => {
    detectAbortRef.current?.abort();
    pythonWsRef.current?.close();
    pythonWsRef.current = null;
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    trackerRef.current.reset();
    setCameraEnabled(false);
    setDetectedObjects([]);
    setSelectedDetectionId(null);
    setLastInferenceMs(null);
    setDetectionError(null);
  }, []);

  const startCamera = useCallback(
    async (requestedFacing?: 'environment' | 'user'): Promise<MediaStream | null> => {
      const targetFacing = requestedFacing ?? facingMode;
      stopCamera();
      setLastError(null);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        camStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.onloadedmetadata = () => {
            void videoRef.current?.play().catch(() => {});
          };
          void videoRef.current.play().catch(() => {});
        }
        setFacingMode(targetFacing);
        setCameraEnabled(true);
        return stream;
      } catch {
        setLastError('Camera permission denied or unavailable. You can still upload a photo to analyze objects.');
        setCameraEnabled(false);
        return null;
      }
    },
    [facingMode, stopCamera]
  );

  const handleSwitchCamera = useCallback(async () => {
    await startCamera(facingMode === 'environment' ? 'user' : 'environment');
  }, [facingMode, startCamera]);

  const stopMicrophone = useCallback(() => {
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
  }, []);

  const endLiveSession = useCallback(() => {
    liveClientRef.current?.disconnect();
    liveClientRef.current = null;
    stopMicrophone();
    stopFallbackSpeech();
    setAudioLevel(0);
    setLiveState('disconnected');
  }, [stopMicrophone]);

  const startLiveSession = useCallback(async () => {
    setLastError(null);
    stopFallbackSpeech();

    if (!health?.hasGeminiKey) {
      setLiveState('fallback');
      setLastError('GEMINI_API_KEY is missing on the server. Live detection still works via Python backend if configured.');
      return;
    }

    let micStream: MediaStream | null = null;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      micStreamRef.current = micStream;
    } catch {
      setLastError('Microphone access denied. Continuing with text queries.');
    }

    const sel =
      detectedRef.current.find((d) => d.id === selectedDetIdRef.current) ||
      detectedRef.current[0] ||
      null;

    const client = new AxiomLiveClient({
      onStatus: (status, detail) => {
        setLiveState(status);
        if (detail && status === 'disconnected') setLastError(detail);
      },
      onUserTranscript: (text) => appendTranscript({ role: 'user', text, language: languageRef.current }),
      onAssistantTranscript: (text) =>
        appendTranscript({ role: 'assistant', text, language: languageRef.current, evidence: 'INFERRED' }),
      onAudioLevel: (level) => setAudioLevel(level),
      onToolCall: executeToolCall,
      onError: (msg) => setLastError(msg),
      onInterrupted: () => stopFallbackSpeech(),
    });
    liveClientRef.current = client;

    try {
      const { wsUrl } = backendAdapter.startLiveSession();
      await client.connect({
        wsUrl,
        language: languageRef.current,
        depth: depthRef.current,
        activeAssetSummary: makeContextSummary(detectedRef.current, sel, activeModelIdRef.current),
        inventoryRecords: inventoryRef.current,
        micStream,
        muted: isMuted,
      });
      showToast('Voice assistant connected');
    } catch (err) {
      client.disconnect();
      liveClientRef.current = null;
      stopMicrophone();
      setLiveState('fallback');
      setLastError(`${err instanceof Error ? err.message : 'Voice session unavailable.'} Detection & text chat remain active.`);
    }
  }, [appendTranscript, executeToolCall, health?.hasGeminiKey, isMuted, showToast, stopMicrophone]);

  const handleChangeLanguage = useCallback((next: LanguageCode) => {
    setLanguage(next);
    const sel = detectedRef.current.find((d) => d.id === selectedDetIdRef.current) || null;
    liveClientRef.current?.updateContext({
      language: next,
      depth: depthRef.current,
      activeAssetSummary: makeContextSummary(detectedRef.current, sel, activeModelIdRef.current),
      inventoryRecords: inventoryRef.current,
    });
  }, []);

  const handleChangeDepth = useCallback((next: ExplanationDepth) => {
    setDepth(next);
    const sel = detectedRef.current.find((d) => d.id === selectedDetIdRef.current) || null;
    liveClientRef.current?.updateContext({
      language: languageRef.current,
      depth: next,
      activeAssetSummary: makeContextSummary(detectedRef.current, sel, activeModelIdRef.current),
      inventoryRecords: inventoryRef.current,
    });
  }, []);

  const handleSendText = useCallback(
    async (text: string) => {
      setLastError(null);
      appendTranscript({ role: 'user', text, language: languageRef.current });

      if (liveClientRef.current?.isConnected()) {
        liveClientRef.current.sendText(text);
        return;
      }

      const prevState = liveState;
      setLiveState('analyzing');
      try {
        let frameBase64: string | undefined;
        const v = videoRef.current;
        if (v && cameraEnabled && v.readyState >= 2 && v.videoWidth) {
          const c = document.createElement('canvas');
          const scale = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
          c.width = Math.round(v.videoWidth * scale);
          c.height = Math.round(v.videoHeight * scale);
          const ctx = c.getContext('2d');
          if (ctx) {
            ctx.drawImage(v, 0, 0, c.width, c.height);
            frameBase64 = c.toDataURL('image/jpeg', 0.68);
          }
        }

        const sel =
          detectedRef.current.find((d) => d.id === selectedDetIdRef.current) ||
          detectedRef.current[0] ||
          null;

        const res = await fetch('/api/analyze-frame', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: frameBase64,
            mimeType: 'image/jpeg',
            question: text,
            language: languageRef.current,
            depth: depthRef.current,
            activeAssetSummary: makeContextSummary(detectedRef.current, sel, activeModelIdRef.current),
            inventoryRecords: inventoryRef.current,
            history: transcriptRef.current
              .filter((t) => t.role === 'user' || t.role === 'assistant')
              .slice(-6)
              .map((t) => ({ role: t.role as 'user' | 'assistant', text: t.text })),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Analysis failed');

        if (Array.isArray(data.toolCalls)) {
          for (const tc of data.toolCalls) await executeToolCall(tc as ToolCallRequest);
        }

        const reply = String(data.text || '');
        if (reply) {
          appendTranscript({ role: 'assistant', text: reply, language: languageRef.current, evidence: 'INFERRED' });
          setLiveState('speaking');
          await speakFallback(reply, languageRef.current);
        }
        setLiveState(prevState === 'fallback' ? 'fallback' : 'disconnected');
      } catch (err) {
        setLastError(err instanceof Error ? err.message : 'Unable to reach AI server.');
        setLiveState('fallback');
      }
    },
    [appendTranscript, cameraEnabled, executeToolCall, liveState]
  );

  const handleExploreSelectedModel = useCallback(() => {
    if (selectedDetection?.model_available && selectedDetection.model_id) {
      openModelById(selectedDetection.model_id, 0.9);
      return;
    }
    setActiveTab('explore');
  }, [openModelById, selectedDetection]);

  const handleSaveSession = useCallback(async () => {
    const label = selectedDetection?.label || (activeModelId ? getModelDefinition(activeModelId)?.name : null) || 'Live Session';
    const latestAssistant = [...transcriptRef.current].reverse().find((t) => t.role === 'assistant');
    await backendAdapter.saveSession({
      title: `${label} Inspection`,
      objectName: label,
      language,
      depth,
      summary: latestAssistant?.text.slice(0, 180) || `Detected ${detectedObjects.length} object(s).`,
      transcriptCount: transcriptRef.current.length,
      authorName: currentUser.name,
      authorRole: currentUser.role,
      evidence: 'OBSERVED',
      isSampleData: false,
    });
    showToast('Session saved to Workspace');
  }, [activeModelId, currentUser.name, currentUser.role, depth, detectedObjects.length, language, selectedDetection?.label, showToast]);

  const handleOpenAssetIn3D = useCallback(
    (asset: AssetRecord) => {
      const mapped = resolveModelForLabel(asset.name);
      if (mapped) {
        openModelById(mapped, 0.25);
      } else {
        setActiveModelId(null);
        setActiveTab('explore');
      }
    },
    [openModelById]
  );

  useEffect(() => {
    return () => {
      liveClientRef.current?.disconnect();
      stopMicrophone();
      stopCamera();
      stopFallbackSpeech();
    };
  }, [stopCamera, stopMicrophone]);

  return (
    <div className="flex w-full h-[100dvh] bg-[#0B0D0F] text-[#F5F5F2] overflow-hidden">
      <DesktopSidebar
        activeTab={activeTab}
        onSelect={setActiveTab}
        language={language}
        activeAssetName={selectedDetection?.label || (activeModelId ? getModelDefinition(activeModelId)?.name : undefined)}
      />

      <main className="relative flex-1 min-w-0 h-full overflow-hidden">
        <AnimatePresence mode="wait">
          {activeTab === 'live' && (
            <motion.div
              key="live"
              initial={{ opacity: 0.92 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, scale: 1.02 }}
              transition={{ duration: 0.2 }}
              className="w-full h-full"
            >
              <LiveView
                language={language}
                depth={depth}
                health={health}
                liveState={liveState}
                audioLevel={audioLevel}
                visionBackendMode={visionBackendMode}
                detectedObjects={detectedObjects}
                selectedDetectionId={selectedDetectionId}
                onSelectDetection={(obj) => setSelectedDetectionId(obj.id)}
                detectionError={detectionError}
                isDetecting={isDetecting}
                lastInferenceMs={lastInferenceMs}
                transcript={transcript}
                lastError={lastError}
                isMuted={isMuted}
                isPaused={isPaused}
                cameraEnabled={cameraEnabled}
                facingMode={facingMode}
                onStartCamera={startCamera}
                onStopCamera={stopCamera}
                onStartLiveSession={startLiveSession}
                onEndLiveSession={endLiveSession}
                onToggleMute={() => {
                  const next = !isMuted;
                  setIsMuted(next);
                  liveClientRef.current?.setMuted(next);
                }}
                onTogglePause={() => {
                  const next = !isPaused;
                  setIsPaused(next);
                  liveClientRef.current?.setPaused(next);
                }}
                onSwitchCamera={handleSwitchCamera}
                onSendText={handleSendText}
                onSendVideoFrame={(jpeg) => liveClientRef.current?.sendVideoFrame(jpeg)}
                onOpenLanguage={() => setLangModalOpen(true)}
                onOpenSettings={() => setActiveTab('profile')}
                onOpenQr={() => setQrScanOpen(true)}
                onOpenUpload={(file) => {
                  setPendingUploadFile(file || null);
                  setUploadOpen(true);
                }}
                onExploreSelectedModel={handleExploreSelectedModel}
                onSaveSession={handleSaveSession}
                videoRef={videoRef}
                onStopSpeechPlayback={stopFallbackSpeech}
              />
            </motion.div>
          )}

          {activeTab === 'guide' && (
            <motion.div
              key="guide"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="w-full h-full"
            >
              <GuideMeView
                language={language}
                visionConfig={{ mode: visionBackendMode, pythonUrl: pythonBackendUrl }}
                onOpenLanguage={() => setLangModalOpen(true)}
                onOpenSettings={() => setActiveTab('profile')}
                onSaveGuidanceSession={async (summary) => {
                  await backendAdapter.saveSession({
                    title: `Guide Me · ${summary.objective}`,
                    objectName: summary.observedApp || 'Guided task',
                    language,
                    depth,
                    summary: `${summary.stepsCompleted}/${summary.totalSteps} steps verified (${summary.status}).`,
                    transcriptCount: summary.events.length,
                    authorName: currentUser.name,
                    authorRole: currentUser.role,
                    evidence: 'OBSERVED',
                    isSampleData: false,
                    notes: summary.events
                      .slice(0, 6)
                      .map((e) => `[${e.timestamp}] ${e.message}`)
                      .join('\n'),
                  });
                  showToast('Guidance session saved to Workspace');
                }}
              />
            </motion.div>
          )}

          {activeTab === 'explore' && (
            <motion.div
              key="explore"
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.24 }}
              className="w-full h-full"
            >
              <ExploreView
                activeModelId={activeModelId}
                onSelectModelId={(id) => openModelById(id, 0.25)}
                selectedDetection={selectedDetection}
                language={language}
                depth={depth}
                onChangeDepth={handleChangeDepth}
                viewerState={viewerState}
                onUpdateViewer={updateViewer}
                onResetViewer={resetViewer}
                onReturnToLive={() => setActiveTab('live')}
                currentUser={currentUser}
              />
            </motion.div>
          )}

          {activeTab === 'inventory' && (
            <motion.div
              key="inventory"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="w-full h-full"
            >
              <InventoryView
                records={inventory}
                language={language}
                currentUser={currentUser}
                onAddObservation={async (obs) => {
                  const created = await backendAdapter.submitDateObservation(obs);
                  setInventory((prev) => [created, ...prev]);
                  showToast('Inventory lot saved');
                }}
                onConfirmObservation={async (id, updates) => {
                  const updated = await backendAdapter.confirmObservation(id, currentUser.name, updates);
                  if (updated) {
                    setInventory((prev) => prev.map((r) => (r.id === id ? updated : r)));
                    showToast('Lot confirmed');
                  }
                }}
                onDeleteObservation={async (id) => {
                  await backendAdapter.deleteObservation(id);
                  setInventory((prev) => prev.filter((r) => r.id !== id));
                  showToast('Lot removed');
                }}
              />
            </motion.div>
          )}

          {activeTab === 'workspace' && (
            <motion.div
              key="workspace"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="w-full h-full"
            >
              <WorkspaceView
                currentUser={currentUser}
                onChangeUser={(u) => {
                  setCurrentUser(u);
                  showToast(`Switched profile to ${u.name}`);
                }}
                sessions={sessions}
                onDeleteSession={async (id) => {
                  await backendAdapter.deleteSession(id);
                  showToast('Session deleted');
                }}
                onOpenAssetIn3D={handleOpenAssetIn3D}
                onOpenQrGenerator={() => setQrGenOpen(true)}
              />
            </motion.div>
          )}

          {activeTab === 'profile' && (
            <motion.div
              key="profile"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="w-full h-full"
            >
              <ProfileView
                language={language}
                depth={depth}
                health={health}
                currentUser={currentUser}
                visionBackendMode={visionBackendMode}
                pythonBackendUrl={pythonBackendUrl}
                onChangeVisionBackendMode={handleChangeVisionMode}
                onChangePythonBackendUrl={handleChangePythonUrl}
                onOpenLanguage={() => setLangModalOpen(true)}
                onChangeDepth={handleChangeDepth}
                onResetDemoData={async () => {
                  await backendAdapter.resetDemoData();
                  setInventory(await backendAdapter.listInventory());
                  setSessions(await backendAdapter.listSessions());
                  setActiveModelId(null);
                  setDetectedObjects([]);
                  setSelectedDetectionId(null);
                  showToast('Demo data restored');
                }}
                onOpenQrGenerator={() => setQrGenOpen(true)}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {toast && (
          <div className="pointer-events-none fixed top-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-[#15181C] border border-[#22D3EE]/35 text-xs font-medium text-[#F5F5F2] shadow-xl whitespace-nowrap">
            {toast}
          </div>
        )}
      </main>

      <MobileBottomNav activeTab={activeTab} onSelect={setActiveTab} language={language} />

      <LanguageSelector
        open={langModalOpen}
        selected={language}
        onSelect={handleChangeLanguage}
        onClose={() => setLangModalOpen(false)}
      />

      <ImageUploader
        open={uploadOpen}
        initialFile={pendingUploadFile}
        visionConfig={{ mode: visionBackendMode, pythonUrl: pythonBackendUrl }}
        onClose={() => {
          setUploadOpen(false);
          setPendingUploadFile(null);
        }}
        onSelectDetected={(objs, selected) => {
          setDetectedObjects(objs);
          setSelectedDetectionId(selected?.id ?? null);
        }}
        onExploreModel={(obj) => {
          if (obj.model_available && obj.model_id) {
            openModelById(obj.model_id, 0.9);
          }
        }}
        onOpenSettings={() => setActiveTab('profile')}
      />

      <QRScannerModal
        open={qrScanOpen}
        onClose={() => setQrScanOpen(false)}
        onOpenGenerator={() => setQrGenOpen(true)}
        onAssetResolved={(asset) => {
          showToast(`Loaded ${asset.assetId} · ${asset.name}`);
          handleOpenAssetIn3D(asset);
        }}
      />

      <QRGeneratorModal
        open={qrGenOpen}
        onClose={() => setQrGenOpen(false)}
        onLoadAsset={(asset) => {
          showToast(`Selected ${asset.assetId}`);
          handleOpenAssetIn3D(asset);
        }}
      />
    </div>
  );
}
