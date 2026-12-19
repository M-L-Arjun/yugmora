import { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Globe,
  Loader2,
  QrCode,
  RotateCcw,
  Server,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { getLanguageOption } from '../data/languages';
import { backendAdapter } from '../services/backendAdapter';
import { checkPythonBackendHealth } from '../services/visionService';
import type {
  BackendHealth,
  ExplanationDepth,
  LanguageCode,
  PythonHealthStatus,
  UserProfile,
  VisionBackendMode,
} from '../types/axiom';

interface ProfileViewProps {
  language: LanguageCode;
  depth: ExplanationDepth;
  health: BackendHealth | null;
  currentUser: UserProfile;
  visionBackendMode: VisionBackendMode;
  pythonBackendUrl: string;
  onChangeVisionBackendMode: (mode: VisionBackendMode) => void;
  onChangePythonBackendUrl: (url: string) => void;
  onOpenLanguage: () => void;
  onChangeDepth: (d: ExplanationDepth) => void;
  onResetDemoData: () => Promise<void>;
  onOpenQrGenerator: () => void;
}

const VERIFICATION_STEPS = [
  { id: 'TEST 01', title: 'Empty Wall / Idle View', detail: 'Point camera at a blank wall. Confirm no Bluetooth speaker or fake object appears.' },
  { id: 'TEST 02', title: 'Dynamic Swapping', detail: 'Show a water bottle, remove it, then show a smartphone, tablet, or laptop. Confirm labels update.' },
  { id: 'TEST 03', title: 'Multiple Objects', detail: 'Show two objects together. Confirm separate bounding boxes and tap each to inspect.' },
  { id: 'TEST 04', title: 'Person Safety Rule', detail: 'Step into frame. Confirm label is "Person" and mechanical 3D exploded view is disabled.' },
  { id: 'TEST 05', title: 'Upload Image Analysis', detail: 'Use Upload Image on Live with a JPG/PNG/WebP photo to inspect regions, crops, and 3D links.' },
  { id: 'TEST 06', title: '6-Model 3D Library', detail: 'Explore water bottle, smartphone, tablet, laptop, Bluetooth speaker, and electric motor.' },
  { id: 'TEST 07', title: 'Local Python Backend', detail: 'Run backend/main.py on port 8000, switch Vision Backend to Python FastAPI, and test connection.' },
];

export function ProfileView({
  language,
  depth,
  health,
  currentUser,
  visionBackendMode,
  pythonBackendUrl,
  onChangeVisionBackendMode,
  onChangePythonBackendUrl,
  onOpenLanguage,
  onChangeDepth,
  onResetDemoData,
  onOpenQrGenerator,
}: ProfileViewProps) {
  const langOpt = getLanguageOption(language);
  const adapter = backendAdapter.getStatus();
  const [resetNotice, setResetNotice] = useState(false);
  const [testingPython, setTestingPython] = useState(false);
  const [pythonStatus, setPythonStatus] = useState<PythonHealthStatus | null>(null);

  const handleTestPython = async () => {
    setTestingPython(true);
    const status = await checkPythonBackendHealth(pythonBackendUrl);
    setPythonStatus(status);
    setTestingPython(false);
  };

  const handleReset = async () => {
    await onResetDemoData();
    setResetNotice(true);
    window.setTimeout(() => setResetNotice(false), 3000);
  };

  return (
    <div className="h-full overflow-y-auto bg-[#0B0D0F] px-4 sm:px-8 py-6 pb-[88px] md:pb-10">
      <div className="max-w-3xl mx-auto space-y-8">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F5F5F2] tracking-tight">
            Profile &amp; Settings
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            Signed in as {currentUser.name} ({currentUser.role}).
          </p>
        </div>

        {/* VISION BACKEND SWITCH */}
        <section className="space-y-4 border-t border-white/[0.08] pt-6">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#22D3EE]" />
            <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
              Computer Vision Backend
            </h2>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onChangeVisionBackendMode('server_gemini_vision')}
              className={`p-4 rounded-xl border text-left transition-colors ${
                visionBackendMode === 'server_gemini_vision'
                  ? 'bg-[#22D3EE]/10 border-[#22D3EE]/60'
                  : 'bg-[#101214] border-white/10 hover:border-white/25'
              }`}
            >
              <p className="text-sm font-semibold text-[#F5F5F2]">Server Vision (Gemini)</p>
              <p className="text-xs text-[#9CA3AF] mt-1 leading-relaxed">
                Works immediately inside this preview using server-side multimodal bounding-box detection.
              </p>
            </button>

            <button
              type="button"
              onClick={() => onChangeVisionBackendMode('python_fastapi')}
              className={`p-4 rounded-xl border text-left transition-colors ${
                visionBackendMode === 'python_fastapi'
                  ? 'bg-[#22D3EE]/10 border-[#22D3EE]/60'
                  : 'bg-[#101214] border-white/10 hover:border-white/25'
              }`}
            >
              <p className="text-sm font-semibold text-[#F5F5F2]">Python FastAPI Backend</p>
              <p className="text-xs text-[#9CA3AF] mt-1 leading-relaxed">
                Connects directly to your local OpenCV + YOLO + OWLv2 + CLIP WebSocket server.
              </p>
            </button>
          </div>

          <div className="rounded-xl bg-[#101214] border border-white/[0.08] p-4 space-y-3">
            <label className="text-xs text-[#9CA3AF] block">
              Local Python FastAPI URL
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={pythonBackendUrl}
                onChange={(e) => onChangePythonBackendUrl(e.target.value)}
                placeholder="http://localhost:8000"
                className="flex-1 px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-xs font-mono text-[#F5F5F2] focus:outline-none focus:border-[#22D3EE]"
              />
              <button
                type="button"
                onClick={handleTestPython}
                disabled={testingPython}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#22D3EE] text-[#0B0D0F] text-xs font-semibold hover:bg-[#38dcf5] disabled:opacity-60 whitespace-nowrap"
              >
                {testingPython && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Test Connection
              </button>
            </div>

            {pythonStatus && (
              <div
                className={`rounded-lg p-3 border text-xs space-y-1 ${
                  pythonStatus.ok
                    ? 'bg-emerald-500/10 border-emerald-400/25 text-emerald-200'
                    : 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                }`}
              >
                <div className="flex items-center gap-2 font-medium">
                  {pythonStatus.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {pythonStatus.ok
                      ? `Connected · Device: ${pythonStatus.device?.toUpperCase() || 'CPU'}`
                      : pythonStatus.error}
                  </span>
                </div>
                {pythonStatus.ok && (
                  <p className="text-[11px] opacity-90 font-mono pl-6">
                    YOLO: {pythonStatus.yolo_loaded ? 'ready' : 'off'} · OWLv2:{' '}
                    {pythonStatus.owlv2_loaded ? 'ready' : 'off'} · CLIP:{' '}
                    {pythonStatus.clip_loaded ? 'ready' : 'off'}
                  </p>
                )}
              </div>
            )}
            <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
              When Python FastAPI mode is active and unreachable, AXIOM displays an explicit connection error instead of faking detections.
            </p>
          </div>
        </section>

        {/* Language & Explanation Mode */}
        <section className="space-y-4 border-t border-white/[0.08] pt-6">
          <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
            Language &amp; Learning Mode
          </h2>
          <div className="flex items-center justify-between gap-4 py-2">
            <div>
              <p className="text-sm font-medium text-[#F5F5F2]">Preferred Language</p>
              <p className="text-xs text-[#9CA3AF]">
                {langOpt.nativeName} · {langOpt.englishName} ({langOpt.scriptFamily})
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenLanguage}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-white/12 bg-[#101214] text-xs font-medium text-[#F5F5F2] hover:border-[#22D3EE]/50"
            >
              <Globe className="w-3.5 h-3.5 text-[#22D3EE]" />
              Change
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2">
            <div>
              <p className="text-sm font-medium text-[#F5F5F2]">Default Explanation Depth</p>
              <p className="text-xs text-[#9CA3AF]">Applies to AI answers and 3D component descriptions</p>
            </div>
            <div className="inline-grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#101214] border border-white/[0.08]">
              {(['beginner', 'intermediate', 'expert'] as ExplanationDepth[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChangeDepth(m)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors ${
                    depth === m ? 'bg-[#22D3EE]/15 text-[#22D3EE]' : 'text-[#9CA3AF]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Runtime Status */}
        <section className="space-y-4 border-t border-white/[0.08] pt-6">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-[#22D3EE]" />
            <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
              Runtime &amp; Storage
            </h2>
          </div>
          <div className="rounded-xl bg-[#101214] border border-white/[0.08] p-4 space-y-2.5 text-xs">
            <div className="flex justify-between gap-4">
              <span className="text-[#9CA3AF]">Server Gemini Key</span>
              <span className={health?.hasGeminiKey ? 'text-emerald-300' : 'text-amber-300'}>
                {health?.hasGeminiKey ? 'Configured server-side' : 'Missing in Secrets'}
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-[#9CA3AF]">Live Voice Model</span>
              <span className="font-mono text-[#F5F5F2]">{health?.liveModel || 'gemini-4-live'}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-[#9CA3AF]">Multimodal Vision Model</span>
              <span className="font-mono text-[#F5F5F2]">{health?.visionModel || 'gemini-helium'}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-[#9CA3AF]">Workspace Adapter</span>
              <span className="text-[#F5F5F2]">{adapter.adapterName}</span>
            </div>
          </div>
        </section>

        {/* Privacy & Actions */}
        <section className="space-y-3 border-t border-white/[0.08] pt-6">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#22D3EE]" />
            <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
              Privacy &amp; Data Controls
            </h2>
          </div>
          <ul className="text-xs text-[#9CA3AF] space-y-1.5 leading-relaxed list-disc pl-5">
            <li>Camera and microphone tracks release immediately when stopped.</li>
            <li>Detected people are labelled strictly as &ldquo;Person&rdquo; with mechanical 3D views disabled.</li>
            <li>All procedural 3D models are explicitly labelled as illustrative reference geometry.</li>
          </ul>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-white/12 text-xs font-medium text-[#F5F5F2] hover:border-amber-400/50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Local Demo Data
            </button>
            <button
              type="button"
              onClick={onOpenQrGenerator}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-white/12 text-xs font-medium text-[#22D3EE] hover:border-[#22D3EE]/50"
            >
              <QrCode className="w-3.5 h-3.5" />
              Printable Demo QR Tags
            </button>
            {resetNotice && (
              <span className="text-xs text-emerald-300">Demo records restored.</span>
            )}
          </div>
        </section>

        {/* Verification Checklist */}
        <section className="space-y-3 border-t border-white/[0.08] pt-6">
          <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
            Testing Checklist
          </h2>
          <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.08]">
            {VERIFICATION_STEPS.map((st) => (
              <div key={st.id} className="py-3">
                <p className="text-[11px] font-mono text-[#22D3EE]">{st.id}</p>
                <p className="text-sm font-medium text-[#F5F5F2] mt-0.5">{st.title}</p>
                <p className="text-xs text-[#9CA3AF] mt-1 leading-relaxed">{st.detail}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
