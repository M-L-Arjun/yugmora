import { useState } from 'react';
import type { EvidenceType } from '../types/axiom';

const EVIDENCE_META: Record<
  EvidenceType,
  { label: string; colorClass: string; description: string }
> = {
  OBSERVED: {
    label: 'Observed',
    colorClass: 'text-[#F5F5F2]',
    description: 'Directly visible through the camera or label photo.',
  },
  REFERENCED: {
    label: 'Referenced',
    colorClass: 'text-[#22D3EE]',
    description: 'Retrieved from a registered asset record or reference document.',
  },
  MEASURED: {
    label: 'Measured',
    colorClass: 'text-sky-300',
    description: 'Obtained from a calibrated physical measurement instrument.',
  },
  CONFIRMED: {
    label: 'Confirmed',
    colorClass: 'text-emerald-300',
    description: 'Explicitly reviewed and confirmed by a human operator.',
  },
  INFERRED: {
    label: 'Inferred',
    colorClass: 'text-amber-300',
    description: 'Estimated by AI from partial visual evidence — verify before acting.',
  },
  ILLUSTRATIVE: {
    label: 'Illustrative',
    colorClass: 'text-cyan-200/90',
    description: 'Demonstration 3D geometry created for spatial explanation, not a CAD scan.',
  },
};

interface EvidenceBadgeProps {
  type: EvidenceType;
  detail?: string;
  compact?: boolean;
}

export function EvidenceBadge({ type, detail, compact = false }: EvidenceBadgeProps) {
  const [open, setOpen] = useState(false);
  const meta = EVIDENCE_META[type];

  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title={detail || meta.description}
        className={`inline-flex items-center gap-1 text-[11px] font-medium tracking-wide whitespace-nowrap shrink-0 underline decoration-white/20 underline-offset-4 hover:decoration-[#22D3EE] transition-colors ${meta.colorClass}`}
      >
        {compact ? meta.label : `Evidence: ${meta.label}`}
      </button>
      {open && (
        <div
          role="dialog"
          onClick={(e) => e.stopPropagation()}
          className="absolute left-0 top-full mt-2 z-50 w-64 rounded-lg bg-[#15181C] border border-white/15 p-3 shadow-xl text-left"
        >
          <div className="flex items-center justify-between mb-1">
            <span className={`text-xs font-semibold ${meta.colorClass}`}>{meta.label}</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[11px] text-[#9CA3AF] hover:text-[#F5F5F2] px-1"
            >
              Close
            </button>
          </div>
          <p className="text-xs leading-relaxed text-[#9CA3AF]">{detail || meta.description}</p>
        </div>
      )}
    </span>
  );
}
