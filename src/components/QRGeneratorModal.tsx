import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Printer, X } from 'lucide-react';
import { SAMPLE_ASSETS } from '../data/sampleAssets';
import type { AssetRecord } from '../types/axiom';

interface QRGeneratorModalProps {
  open: boolean;
  onClose: () => void;
  onLoadAsset?: (asset: AssetRecord) => void;
}

export function QRGeneratorModal({ open, onClose, onLoadAsset }: QRGeneratorModalProps) {
  const [selectedId, setSelectedId] = useState('AX-001');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const asset = SAMPLE_ASSETS.find((a) => a.assetId === selectedId) || SAMPLE_ASSETS[0];

  useEffect(() => {
    if (!open) return;
    QRCode.toDataURL(asset.qrPayload, {
      width: 360,
      margin: 2,
      color: { dark: '#0B0D0F', light: '#FFFFFF' },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(''));
  }, [open, asset.qrPayload]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Demo QR Code Generator"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-[#101214] border border-white/10 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
              Demo QR Generator
            </h2>
            <p className="text-xs text-[#9CA3AF]">Sample demonstration records for scanning</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR generator"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F5F5F2] hover:bg-white/5"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_ASSETS.map((a) => (
              <button
                key={a.assetId}
                type="button"
                onClick={() => setSelectedId(a.assetId)}
                className={`px-3 py-1.5 rounded-md text-xs font-mono transition-colors ${
                  selectedId === a.assetId
                    ? 'bg-[#22D3EE] text-[#0B0D0F] font-semibold'
                    : 'bg-white/5 text-[#9CA3AF] hover:text-[#F5F5F2]'
                }`}
              >
                {a.assetId}
              </button>
            ))}
          </div>

          <div
            id="axiom-printable-qr"
            className="rounded-xl bg-white text-[#0B0D0F] p-6 flex flex-col items-center text-center"
          >
            <p className="text-xs font-semibold tracking-[0.22em] text-neutral-500 mb-3">
              AXIOM · SAMPLE ASSET TAG
            </p>
            {qrDataUrl && (
              <img
                src={qrDataUrl}
                alt={`QR code for ${asset.assetId} ${asset.name}`}
                className="w-48 h-48 object-contain"
              />
            )}
            <h3 className="font-display text-lg font-semibold mt-3">{asset.name}</h3>
            <p className="text-xs font-mono text-neutral-600 mt-1 tabular-nums">
              {asset.assetId} · Rev {asset.revision} · {asset.qrPayload}
            </p>
            <p className="text-[11px] text-neutral-500 mt-2">{asset.category}</p>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-white/10 hover:bg-white/15 text-sm font-medium text-[#F5F5F2] transition-colors"
            >
              <Printer className="w-4 h-4" />
              Print Tag
            </button>
            {onLoadAsset && (
              <button
                type="button"
                onClick={() => {
                  onLoadAsset(asset);
                  onClose();
                }}
                className="flex-1 py-2.5 px-4 rounded-lg bg-[#22D3EE] text-[#0B0D0F] text-sm font-semibold hover:bg-[#38dcf5] transition-colors"
              >
                Select Asset
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
