import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  ImagePlus,
  Loader2,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import { analyzeUploadedImage, type VisionConfig } from '../services/visionService';
import type { DetectedObject, DetectionResponse } from '../types/axiom';
import { DetectionOverlay } from './DetectionOverlay';
import { EvidenceBadge } from './EvidenceBadge';

interface ImageUploaderProps {
  open: boolean;
  onClose: () => void;
  visionConfig: VisionConfig;
  initialFile?: File | null;
  onExploreModel: (obj: DetectedObject) => void;
  onSelectDetected: (objs: DetectedObject[], selected: DetectedObject | null) => void;
  onOpenSettings: () => void;
}

export function ImageUploader({
  open,
  onClose,
  visionConfig,
  initialFile,
  onExploreModel,
  onSelectDetected,
  onOpenSettings,
}: ImageUploaderProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [mediaSize, setMediaSize] = useState({ width: 0, height: 0 });
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [result, setResult] = useState<DetectionResponse | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || !open) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, imageDataUrl]);

  const processFile = useCallback(
    async (file: File) => {
      setError(null);
      setAnalyzing(true);
      setResult(null);
      setSelectedId(null);
      try {
        const { imageDataUrl: url, result: res } = await analyzeUploadedImage(file, visionConfig);
        setImageDataUrl(url);
        setResult(res);
        const first = res.objects[0] || null;
        setSelectedId(first?.id ?? null);
        onSelectDetected(res.objects, first);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Image analysis failed.');
      } finally {
        setAnalyzing(false);
      }
    },
    [onSelectDetected, visionConfig]
  );

  useEffect(() => {
    if (open && initialFile) {
      void processFile(initialFile);
    }
  }, [open, initialFile, processFile]);

  if (!open) return null;

  const objects = result?.objects || [];
  const selectedObj = objects.find((o) => o.id === selectedId) || null;
  const isPerson = selectedObj?.label.toLowerCase() === 'person';

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processFile(file);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-0 sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Upload and analyze photo"
        onClick={(e) => e.stopPropagation()}
        className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-5xl rounded-none sm:rounded-2xl bg-[#101214] border border-white/12 flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.08]">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
              Photo &amp; Object Analysis
            </h2>
            <p className="text-[11px] text-[#9CA3AF] truncate">
              Backend:{' '}
              {visionConfig.mode === 'python_fastapi'
                ? `Python FastAPI (${visionConfig.pythonUrl})`
                : 'Server Vision (Gemini Multimodal)'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-[#F5F5F2]"
            >
              <Upload className="w-3.5 h-3.5" />
              Choose Image
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close uploader"
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F5F5F2] hover:bg-white/5"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/jpg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void processFile(file);
              e.target.value = '';
            }}
          />
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Image Preview Stage */}
          <div
            ref={stageRef}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`relative flex-1 min-h-[260px] lg:min-h-[420px] bg-[#0B0D0F] flex items-center justify-center overflow-hidden ${
              isDragging ? 'ring-2 ring-inset ring-[#22D3EE]' : ''
            }`}
          >
            {imageDataUrl ? (
              <>
                <img
                  src={imageDataUrl}
                  alt="Uploaded for object detection"
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    setMediaSize({ width: img.naturalWidth, height: img.naturalHeight });
                  }}
                  className="max-w-full max-h-full w-full h-full object-contain select-none"
                />
                {objects.length > 0 && (
                  <DetectionOverlay
                    objects={objects}
                    selectedId={selectedId}
                    onSelect={(obj) => {
                      setSelectedId(obj.id);
                      onSelectDetected(objects, obj);
                    }}
                    containerWidth={stageSize.width}
                    containerHeight={stageSize.height}
                    mediaWidth={mediaSize.width}
                    mediaHeight={mediaSize.height}
                    fit="contain"
                  />
                )}
              </>
            ) : (
              <div className="flex flex-col items-center justify-center p-8 text-center max-w-sm">
                <ImagePlus className="w-10 h-10 text-[#22D3EE]/80 mb-3" />
                <p className="font-display text-sm font-semibold text-[#F5F5F2]">
                  Drop an image here or select a file
                </p>
                <p className="text-xs text-[#9CA3AF] mt-1.5 leading-relaxed">
                  Supports JPG, JPEG, PNG, and WebP. Detects multiple real objects, highlights each region, and links matching interactive 3D models.
                </p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-4 px-4 py-2 rounded-lg bg-[#22D3EE] text-[#0B0D0F] text-xs font-semibold hover:bg-[#38dcf5]"
                >
                  Select Photo
                </button>
              </div>
            )}

            {analyzing && (
              <div className="absolute inset-0 bg-[#0B0D0F]/75 flex flex-col items-center justify-center gap-2 z-20">
                <Loader2 className="w-6 h-6 text-[#22D3EE] animate-spin" />
                <p className="text-xs text-[#F5F5F2]">Running object detection…</p>
              </div>
            )}
          </div>

          {/* Detected Objects Inspector Panel */}
          <aside className="w-full lg:w-[340px] shrink-0 border-t lg:border-t-0 lg:border-l border-white/[0.08] flex flex-col overflow-hidden bg-[#101214]">
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {error && (
                <div className="rounded-lg bg-amber-500/12 border border-amber-400/30 p-3 space-y-2">
                  <div className="flex items-start gap-2 text-xs text-amber-200 leading-relaxed">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                  {visionConfig.mode === 'python_fastapi' && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSettings();
                      }}
                      className="text-[11px] font-medium text-[#22D3EE] underline underline-offset-4"
                    >
                      Configure vision backend in Profile
                    </button>
                  )}
                </div>
              )}

              {result && (
                <div className="flex items-center justify-between text-[11px] text-[#9CA3AF]">
                  <span>
                    {objects.length > 0
                      ? `${objects.length} object${objects.length > 1 ? 's' : ''} detected`
                      : 'No objects detected'}
                  </span>
                  {typeof result.inference_ms === 'number' && (
                    <span className="font-mono tabular-nums">{result.inference_ms} ms</span>
                  )}
                </div>
              )}

              {result && objects.length === 0 && !analyzing && (
                <p className="text-xs text-[#9CA3AF] leading-relaxed">
                  {result.message || 'No clear object detected in this photo. Try a closer angle with better lighting.'}
                </p>
              )}

              {/* Selected Object Details */}
              {selectedObj && (
                <div className="rounded-xl bg-[#0B0D0F] border border-[#22D3EE]/30 p-3.5 space-y-3">
                  <div className="flex items-start gap-3">
                    {selectedObj.cropDataUrl && (
                      <img
                        src={selectedObj.cropDataUrl}
                        alt={selectedObj.label}
                        className="w-16 h-16 rounded-lg object-cover border border-white/10 shrink-0 bg-[#101214]"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-display text-sm font-semibold text-[#F5F5F2]">
                          {selectedObj.label}
                        </h3>
                        <EvidenceBadge type={selectedObj.evidence} compact />
                      </div>
                      <p className="text-[11px] text-[#9CA3AF] mt-0.5">
                        {selectedObj.category} · {Math.round(selectedObj.confidence * 100)}%
                      </p>
                    </div>
                  </div>

                  {selectedObj.explanation && (
                    <p className="text-xs text-[#F5F5F2]/90 leading-relaxed">
                      {selectedObj.explanation}
                    </p>
                  )}

                  {selectedObj.uncertainty_note && (
                    <div className="rounded-lg bg-amber-500/10 border border-amber-400/25 p-2.5 text-[11px] text-amber-200 leading-relaxed">
                      {selectedObj.uncertainty_note}
                    </div>
                  )}

                  {isPerson ? (
                    <div className="rounded-lg bg-amber-500/10 border border-amber-400/25 p-2.5 flex items-start gap-2 text-[11px] text-amber-100 leading-relaxed">
                      <ShieldAlert className="w-4 h-4 shrink-0 text-amber-300 mt-0.5" />
                      <span>
                        Mechanical 3D exploded views and personal identification are disabled for detected people.
                      </span>
                    </div>
                  ) : selectedObj.model_available ? (
                    <button
                      type="button"
                      onClick={() => {
                        onExploreModel(selectedObj);
                        onClose();
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#22D3EE] text-[#0B0D0F] text-xs font-semibold hover:bg-[#38dcf5] transition-colors"
                    >
                      <Box className="w-4 h-4" />
                      Explore 3D Model
                    </button>
                  ) : (
                    <p className="text-[11px] text-[#9CA3AF] border-t border-white/[0.06] pt-2">
                      No matching interactive 3D exploded model exists for &ldquo;{selectedObj.label}&rdquo;.
                    </p>
                  )}
                </div>
              )}

              {/* All detected list */}
              {objects.length > 1 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-[#9CA3AF]">Detected Regions</p>
                  <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
                    {objects.map((obj) => (
                      <button
                        key={obj.id}
                        type="button"
                        onClick={() => {
                          setSelectedId(obj.id);
                          onSelectDetected(objects, obj);
                        }}
                        className={`w-full py-2.5 px-2 flex items-center justify-between gap-2 text-left rounded transition-colors ${
                          selectedId === obj.id ? 'bg-[#22D3EE]/10' : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {obj.cropDataUrl && (
                            <img
                              src={obj.cropDataUrl}
                              alt=""
                              className="w-8 h-8 rounded object-cover border border-white/10 shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-[#F5F5F2] truncate">{obj.label}</p>
                            <p className="text-[10px] font-mono text-[#9CA3AF] tabular-nums">
                              {Math.round(obj.confidence * 100)}%
                              {obj.model_available ? ' · 3D Ready' : ''}
                            </p>
                          </div>
                        </div>
                        {obj.model_available && <Box className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
