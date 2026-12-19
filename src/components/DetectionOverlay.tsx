import { useMemo } from 'react';
import { Box } from 'lucide-react';
import type { DetectedObject } from '../types/axiom';

interface DetectionOverlayProps {
  objects: DetectedObject[];
  selectedId: number | null;
  onSelect: (obj: DetectedObject) => void;
  containerWidth: number;
  containerHeight: number;
  mediaWidth: number;
  mediaHeight: number;
  fit: 'cover' | 'contain';
  mirrored?: boolean;
  interactive?: boolean;
}

/**
 * Renders dynamic electric cyan bounding boxes accurately mapped onto
 * an HTML5 <video> (object-cover) or <img> (object-contain) element.
 */
export function DetectionOverlay({
  objects,
  selectedId,
  onSelect,
  containerWidth,
  containerHeight,
  mediaWidth,
  mediaHeight,
  fit,
  mirrored = false,
  interactive = true,
}: DetectionOverlayProps) {
  const renderedRect = useMemo(() => {
    if (!containerWidth || !containerHeight || !mediaWidth || !mediaHeight) {
      return { x: 0, y: 0, width: containerWidth, height: containerHeight };
    }
    const containerRatio = containerWidth / containerHeight;
    const mediaRatio = mediaWidth / mediaHeight;

    if (fit === 'cover') {
      if (mediaRatio > containerRatio) {
        const width = containerHeight * mediaRatio;
        return { x: (containerWidth - width) / 2, y: 0, width, height: containerHeight };
      }
      const height = containerWidth / mediaRatio;
      return { x: 0, y: (containerHeight - height) / 2, width: containerWidth, height };
    }

    // contain
    if (mediaRatio > containerRatio) {
      const height = containerWidth / mediaRatio;
      return { x: 0, y: (containerHeight - height) / 2, width: containerWidth, height };
    }
    const width = containerHeight * mediaRatio;
    return { x: (containerWidth - width) / 2, y: 0, width, height: containerHeight };
  }, [containerWidth, containerHeight, mediaWidth, mediaHeight, fit]);

  if (objects.length === 0 || !containerWidth || !containerHeight) {
    return null;
  }

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
      {objects.map((obj) => {
        const [rawYmin, rawXmin, rawYmax, rawXmax] = obj.normalized_box;
        const ymin = Math.max(0, Math.min(1, rawYmin));
        const ymax = Math.max(ymin + 0.02, Math.min(1, rawYmax));
        const x1 = mirrored ? 1 - rawXmax : rawXmin;
        const x2 = mirrored ? 1 - rawXmin : rawXmax;
        const xmin = Math.max(0, Math.min(1, x1));
        const xmax = Math.max(xmin + 0.02, Math.min(1, x2));

        const left = renderedRect.x + xmin * renderedRect.width;
        const top = renderedRect.y + ymin * renderedRect.height;
        const width = Math.max(24, (xmax - xmin) * renderedRect.width);
        const height = Math.max(24, (ymax - ymin) * renderedRect.height);

        const isSelected = selectedId === obj.id;
        const isPerson = obj.label.toLowerCase() === 'person';
        const pct = Math.round(obj.confidence * 100);
        const labelTop = top < 28 ? top + 4 : top - 26;

        return (
          <div key={`${obj.tracking_id ?? obj.id}-${obj.label}`}>
            <button
              type="button"
              disabled={!interactive}
              onClick={() => onSelect(obj)}
              aria-label={`Select detected ${obj.label} (${pct}% confidence)`}
              style={{
                left: `${left}px`,
                top: `${top}px`,
                width: `${width}px`,
                height: `${height}px`,
              }}
              className={`absolute rounded-sm border transition-all duration-150 ${
                interactive ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
              } ${
                isSelected
                  ? 'border-[#22D3EE] bg-[#22D3EE]/[0.07] shadow-[0_0_0_1px_rgba(34,211,238,0.45)]'
                  : isPerson
                  ? 'border-amber-300/75 bg-amber-300/[0.03] hover:border-amber-200'
                  : 'border-[#22D3EE]/65 bg-[#22D3EE]/[0.02] hover:border-[#22D3EE]'
              }`}
            >
              {/* Crisp precision corner ticks */}
              <span
                className={`absolute -top-px -left-px w-2.5 h-2.5 border-t-2 border-l-2 ${
                  isPerson ? 'border-amber-300' : 'border-[#22D3EE]'
                }`}
              />
              <span
                className={`absolute -top-px -right-px w-2.5 h-2.5 border-t-2 border-r-2 ${
                  isPerson ? 'border-amber-300' : 'border-[#22D3EE]'
                }`}
              />
              <span
                className={`absolute -bottom-px -left-px w-2.5 h-2.5 border-b-2 border-l-2 ${
                  isPerson ? 'border-amber-300' : 'border-[#22D3EE]'
                }`}
              />
              <span
                className={`absolute -bottom-px -right-px w-2.5 h-2.5 border-b-2 border-r-2 ${
                  isPerson ? 'border-amber-300' : 'border-[#22D3EE]'
                }`}
              />
            </button>

            {/* Compact floating object label chip */}
            <div
              style={{
                left: `${Math.max(6, Math.min(containerWidth - 150, left))}px`,
                top: `${Math.max(6, labelTop)}px`,
              }}
              onClick={interactive ? () => onSelect(obj) : undefined}
              className={`absolute flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#0B0D0F]/92 border text-[11px] leading-tight whitespace-nowrap ${
                interactive ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
              } ${
                isSelected
                  ? 'border-[#22D3EE] text-[#F5F5F2]'
                  : isPerson
                  ? 'border-amber-300/60 text-amber-100'
                  : 'border-[#22D3EE]/50 text-[#F5F5F2]'
              }`}
            >
              <span className="font-medium">{obj.label}</span>
              <span className="font-mono text-[10px] text-[#9CA3AF] tabular-nums">{pct}%</span>
              {obj.tracking_id !== undefined && (
                <span className="font-mono text-[10px] text-[#22D3EE]/80 tabular-nums">
                  #{obj.tracking_id}
                </span>
              )}
              {obj.model_available && <Box className="w-3 h-3 text-[#22D3EE] shrink-0" />}
            </div>
          </div>
        );
      })}
    </div>
  );
}
