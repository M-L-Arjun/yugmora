import { useMemo } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import type { GuidanceAnnotation } from '../types/axiom';

interface GuidanceOverlayProps {
  annotations: GuidanceAnnotation[];
  stepNumber: number;
  containerWidth: number;
  containerHeight: number;
  mediaWidth: number;
  mediaHeight: number;
  fit: 'cover' | 'contain';
  mirrored?: boolean;
}

/**
 * Displays visually grounded cyan target outlines, pulsating indicators,
 * directional arrows, step numbers, and correction highlights accurately
 * aligned to the live camera or shared screen preview.
 * Renders nothing when element localization is absent or uncertain.
 */
export function GuidanceOverlay({
  annotations,
  stepNumber,
  containerWidth,
  containerHeight,
  mediaWidth,
  mediaHeight,
  fit,
  mirrored = false,
}: GuidanceOverlayProps) {
  const rect = useMemo(() => {
    if (!containerWidth || !containerHeight || !mediaWidth || !mediaHeight) {
      return { x: 0, y: 0, width: containerWidth, height: containerHeight };
    }
    const cRatio = containerWidth / containerHeight;
    const mRatio = mediaWidth / mediaHeight;
    if (fit === 'cover') {
      if (mRatio > cRatio) {
        const width = containerHeight * mRatio;
        return { x: (containerWidth - width) / 2, y: 0, width, height: containerHeight };
      }
      const height = containerWidth / mRatio;
      return { x: 0, y: (containerHeight - height) / 2, width: containerWidth, height };
    }
    if (mRatio > cRatio) {
      const height = containerWidth / mRatio;
      return { x: 0, y: (containerHeight - height) / 2, width: containerWidth, height };
    }
    const width = containerHeight * mRatio;
    return { x: (containerWidth - width) / 2, y: 0, width, height: containerHeight };
  }, [containerWidth, containerHeight, mediaWidth, mediaHeight, fit]);

  if (!annotations.length || !containerWidth || !containerHeight) return null;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
      {annotations.map((ann, idx) => {
        const [ry1, rx1, ry2, rx2] = ann.normalized_box;
        const y1 = Math.max(0, Math.min(1, ry1));
        const y2 = Math.max(y1 + 0.02, Math.min(1, ry2));
        const tx1 = mirrored ? 1 - rx2 : rx1;
        const tx2 = mirrored ? 1 - rx1 : rx2;
        const x1 = Math.max(0, Math.min(1, tx1));
        const x2 = Math.max(x1 + 0.02, Math.min(1, tx2));

        const left = rect.x + x1 * rect.width;
        const top = rect.y + y1 * rect.height;
        const width = Math.max(28, (x2 - x1) * rect.width);
        const height = Math.max(28, (y2 - y1) * rect.height);

        const isError = ann.kind === 'error' || ann.kind === 'correction';
        const borderTone = isError ? 'border-amber-300' : 'border-[#22D3EE]';
        const bgTone = isError ? 'bg-amber-300/[0.08]' : 'bg-[#22D3EE]/[0.08]';
        const labelTop = top < 34 ? top + height + 8 : top - 30;
        const DirectionIcon =
          ann.direction === 'up'
            ? ArrowUp
            : ann.direction === 'left'
            ? ArrowLeft
            : ann.direction === 'right'
            ? ArrowRight
            : ArrowDown;

        return (
          <div key={`${ann.label}-${idx}`}>
            {/* Pulsating target ring around localized element */}
            <div
              style={{
                left: `${left - 4}px`,
                top: `${top - 4}px`,
                width: `${width + 8}px`,
                height: `${height + 8}px`,
              }}
              className={`absolute rounded-md border-2 ${borderTone}/50 animate-pulse`}
            />

            {/* Main outline box */}
            <div
              style={{
                left: `${left}px`,
                top: `${top}px`,
                width: `${width}px`,
                height: `${height}px`,
              }}
              className={`absolute rounded-md border-2 ${borderTone} ${bgTone}`}
            >
              {/* Step badge on top-left corner */}
              <span
                className={`absolute -top-2.5 -left-2.5 w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center shadow-md ${
                  isError ? 'bg-amber-300 text-[#0B0D0F]' : 'bg-[#22D3EE] text-[#0B0D0F]'
                }`}
              >
                {stepNumber}
              </span>
            </div>

            {/* Directional label chip pointing to target */}
            <div
              style={{
                left: `${Math.max(8, Math.min(containerWidth - 180, left))}px`,
                top: `${Math.max(8, Math.min(containerHeight - 36, labelTop))}px`,
              }}
              className={`absolute inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0B0D0F]/92 border text-[11px] font-medium whitespace-nowrap shadow-lg ${
                isError ? 'border-amber-300/70 text-amber-100' : 'border-[#22D3EE]/80 text-[#F5F5F2]'
              }`}
            >
              <DirectionIcon
                className={`w-3.5 h-3.5 shrink-0 ${isError ? 'text-amber-300' : 'text-[#22D3EE]'}`}
              />
              <span>{ann.label}</span>
              <span className="font-mono text-[10px] text-[#9CA3AF] tabular-nums">
                {Math.round(ann.confidence * 100)}%
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
