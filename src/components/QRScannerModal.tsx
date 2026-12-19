import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { AlertCircle, CheckCircle2, QrCode, X } from 'lucide-react';
import { backendAdapter } from '../services/backendAdapter';
import type { AssetRecord } from '../types/axiom';
import { EvidenceBadge } from './EvidenceBadge';

interface QRScannerModalProps {
  open: boolean;
  onClose: () => void;
  onAssetResolved: (asset: AssetRecord, rawCode: string) => void;
  onBarcodeOnly?: (barcode: string) => void;
  onOpenGenerator?: () => void;
  mode?: 'asset' | 'barcode';
}

export function QRScannerModal({
  open,
  onClose,
  onAssetResolved,
  onBarcodeOnly,
  onOpenGenerator,
  mode = 'asset',
}: QRScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [camError, setCamError] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [resultState, setResultState] = useState<{
    rawCode: string;
    asset: AssetRecord | null;
    matched: boolean;
  } | null>(null);
  const lastDecodedRef = useRef<string>('');

  const handleDecoded = async (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;
    if (mode === 'barcode' && onBarcodeOnly) {
      onBarcodeOnly(trimmed);
      onClose();
      return;
    }
    const resolved = await backendAdapter.resolveScan(trimmed);
    setResultState(resolved);
  };

  useEffect(() => {
    if (!open) {
      setResultState(null);
      setCamError(null);
      lastDecodedRef.current = '';
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let rafId = 0;

    // Optional native BarcodeDetector for EAN / UPC / GS1 / Code128
    const BarcodeDetectorCtor = (window as unknown as {
      BarcodeDetector?: new (opts: { formats: string[] }) => {
        detect: (src: HTMLVideoElement | HTMLCanvasElement) => Promise<Array<{ rawValue: string }>>;
      };
    }).BarcodeDetector;

    const nativeDetector = BarcodeDetectorCtor
      ? (() => {
          try {
            return new BarcodeDetectorCtor({
              formats: ['qr_code', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'data_matrix'],
            });
          } catch {
            return null;
          }
        })()
      : null;

    const start = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        const scanLoop = async () => {
          if (cancelled) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (video && canvas && video.readyState >= 2) {
            const w = video.videoWidth;
            const h = video.videoHeight;
            if (w > 0 && h > 0) {
              canvas.width = Math.min(640, w);
              canvas.height = Math.round((canvas.width / w) * h);
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

                let detected = '';
                if (nativeDetector) {
                  try {
                    const codes = await nativeDetector.detect(canvas);
                    if (codes.length > 0 && codes[0].rawValue) {
                      detected = codes[0].rawValue;
                    }
                  } catch {
                    // fallback to jsQR below
                  }
                }

                if (!detected) {
                  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                  const qr = jsQR(imgData.data, imgData.width, imgData.height, {
                    inversionAttempts: 'dontInvert',
                  });
                  if (qr?.data) detected = qr.data;
                }

                if (detected && detected !== lastDecodedRef.current) {
                  lastDecodedRef.current = detected;
                  await handleDecoded(detected);
                }
              }
            }
          }
          rafId = window.setTimeout(scanLoop, 180) as unknown as number;
        };
        scanLoop();
      } catch {
        setCamError(
          'Camera access unavailable or denied. You can enter a registered asset ID (e.g. AX-001) or barcode manually below.'
        );
      }
    };

    start();

    return () => {
      cancelled = true;
      window.clearTimeout(rafId);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [open, mode]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={mode === 'barcode' ? 'Scan Product Barcode' : 'Scan QR or Asset Code'}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[90vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#101214] border border-white/10 overflow-hidden shadow-2xl"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <QrCode className="w-4 h-4 text-[#22D3EE]" />
            <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
              {mode === 'barcode' ? 'Barcode & Label Scanner' : 'QR & Asset Scanner'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanner"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F5F5F2] hover:bg-white/5"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-[#0B0D0F] border border-white/10">
            <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
            <canvas ref={canvasRef} className="hidden" />
            {/* Minimal corner reticle */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative w-48 h-48">
                <span className="absolute top-0 left-0 w-7 h-7 border-t-2 border-l-2 border-[#22D3EE]" />
                <span className="absolute top-0 right-0 w-7 h-7 border-t-2 border-r-2 border-[#22D3EE]" />
                <span className="absolute bottom-0 left-0 w-7 h-7 border-b-2 border-l-2 border-[#22D3EE]" />
                <span className="absolute bottom-0 right-0 w-7 h-7 border-b-2 border-r-2 border-[#22D3EE]" />
              </div>
            </div>
            {camError && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#0B0D0F]/92 p-6 text-center">
                <p className="text-xs text-[#9CA3AF] leading-relaxed">{camError}</p>
              </div>
            )}
          </div>

          <p className="text-[11px] text-[#9CA3AF]">
            Supports QR codes via jsQR and UPC / EAN / GS1 / Code 128 on browsers with native BarcodeDetector. External URLs are never opened automatically.
          </p>

          {/* Lookup result */}
          {resultState && (
            <div
              className={`rounded-xl p-4 border ${
                resultState.matched && resultState.asset
                  ? 'bg-[#22D3EE]/[0.07] border-[#22D3EE]/35'
                  : 'bg-amber-500/[0.08] border-amber-400/35'
              }`}
            >
              {resultState.matched && resultState.asset ? (
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs text-[#22D3EE] mb-0.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Registered asset matched (Sample)
                      </div>
                      <h3 className="font-display text-base font-semibold text-[#F5F5F2]">
                        {resultState.asset.name}
                      </h3>
                      <p className="text-xs text-[#9CA3AF] font-mono tabular-nums mt-0.5">
                        {resultState.asset.assetId} · Rev {resultState.asset.revision} ·{' '}
                        {resultState.asset.category}
                      </p>
                    </div>
                    <EvidenceBadge type={resultState.asset.evidence} compact />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onAssetResolved(resultState.asset!, resultState.rawCode);
                        onClose();
                      }}
                      className="flex-1 py-2.5 px-4 rounded-lg bg-[#22D3EE] text-[#0B0D0F] text-sm font-semibold hover:bg-[#38dcf5] transition-colors"
                    >
                      Load Asset Record
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        lastDecodedRef.current = '';
                        setResultState(null);
                      }}
                      className="py-2.5 px-3 rounded-lg border border-white/15 text-xs text-[#F5F5F2] hover:bg-white/5"
                    >
                      Rescan
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs text-amber-300 font-medium">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    Unregistered code detected
                  </div>
                  <p className="text-xs text-[#F5F5F2] font-mono break-all bg-black/30 rounded px-2.5 py-1.5">
                    {resultState.rawCode}
                  </p>
                  <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
                    This code is not registered in AXIOM&apos;s trusted asset registry. For safety, unknown QR codes never load sample objects or open external URLs automatically.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Manual entry */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleDecoded(manualInput);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder={mode === 'barcode' ? 'Enter EAN / UPC barcode…' : 'Enter Asset ID (e.g. AX-001)…'}
              className="flex-1 px-3 py-2.5 rounded-lg bg-[#0B0D0F] border border-white/15 text-sm text-[#F5F5F2] placeholder:text-[#9CA3AF]/60 focus:outline-none focus:border-[#22D3EE]"
            />
            <button
              type="submit"
              className="px-4 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-[#F5F5F2] whitespace-nowrap"
            >
              Lookup
            </button>
          </form>

          {onOpenGenerator && mode === 'asset' && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenGenerator();
              }}
              className="w-full py-2 text-xs text-[#22D3EE] hover:underline underline-offset-4"
            >
              Open Printable Demo QR Generator (AX-001)
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
