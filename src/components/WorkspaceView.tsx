import { useEffect, useState } from 'react';
import { Box, QrCode, Trash2, Users } from 'lucide-react';
import { DEMO_USERS, SAMPLE_ASSETS } from '../data/sampleAssets';
import { backendAdapter } from '../services/backendAdapter';
import type {
  ActivityEvent,
  AssetRecord,
  ComponentAnnotation,
  SavedSession,
  UserProfile,
} from '../types/axiom';
import { EvidenceBadge } from './EvidenceBadge';

interface WorkspaceViewProps {
  currentUser: UserProfile;
  onChangeUser: (u: UserProfile) => void;
  sessions: SavedSession[];
  onDeleteSession: (id: string) => void;
  onOpenAssetIn3D: (asset: AssetRecord) => void;
  onOpenQrGenerator: () => void;
}

export function WorkspaceView({
  currentUser,
  onChangeUser,
  sessions,
  onDeleteSession,
  onOpenAssetIn3D,
  onOpenQrGenerator,
}: WorkspaceViewProps) {
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [annotations, setAnnotations] = useState<ComponentAnnotation[]>([]);
  const adapterStatus = backendAdapter.getStatus();

  useEffect(() => {
    backendAdapter.listActivity().then(setActivity);
    backendAdapter.listAnnotations().then(setAnnotations);
  }, [sessions.length]);

  return (
    <div className="h-full overflow-y-auto bg-[#0B0D0F] px-4 sm:px-8 py-6 pb-[88px] md:pb-10">
      <div className="max-w-5xl mx-auto space-y-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F5F5F2] tracking-tight">
              Enterprise Workspace
            </h1>
            <p className="text-sm text-[#9CA3AF] mt-1">
              Local demo storage active — connect Serverpod + PostgreSQL for live multi-device team sync.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenQrGenerator}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-white/12 bg-[#101214] text-xs font-medium text-[#F5F5F2] hover:border-[#22D3EE]/50 whitespace-nowrap"
          >
            <QrCode className="w-4 h-4 text-[#22D3EE]" />
            Print Demo QR Tags
          </button>
        </div>

        {/* Sync honesty bar */}
        <div className="rounded-xl bg-[#101214] border border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-[#9CA3AF]">
            <Users className="w-4 h-4 text-[#22D3EE]" />
            <span>
              Storage adapter:{' '}
              <span className="text-[#F5F5F2] font-medium">{adapterStatus.adapterName}</span>
            </span>
          </div>
          <span className="text-[11px] text-amber-200">
            Sample team workspace · Local browser persistence only
          </span>
        </div>

        {/* Sample demo role switcher */}
        <section className="space-y-3">
          <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
            Sample Workspace Members
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {DEMO_USERS.map((user) => {
              const active = user.id === currentUser.id;
              return (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => onChangeUser(user)}
                  className={`p-4 rounded-xl text-left border transition-colors ${
                    active
                      ? 'bg-[#22D3EE]/[0.08] border-[#22D3EE]/45'
                      : 'bg-[#101214] border-white/[0.08] hover:border-white/20'
                  }`}
                >
                  <p className="text-sm font-semibold text-[#F5F5F2]">{user.name}</p>
                  <p className="text-xs text-[#22D3EE] mt-0.5">{user.role}</p>
                  <p className="text-[11px] text-[#9CA3AF] mt-1">{user.department}</p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Registered Assets */}
        <section className="space-y-3">
          <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
            Registered Sample Assets
          </h2>
          <div className="divide-y divide-white/[0.08] border-t border-b border-white/[0.08]">
            {SAMPLE_ASSETS.map((asset) => (
              <div key={asset.assetId} className="py-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-xs font-mono text-[#22D3EE] tabular-nums">
                      {asset.assetId}
                    </span>
                    <span className="text-sm font-medium text-[#F5F5F2] truncate">{asset.name}</span>
                    <EvidenceBadge type={asset.evidence} compact />
                  </div>
                  <p className="text-xs text-[#9CA3AF] mt-0.5">
                    {asset.category} · Rev {asset.revision} ·{' '}
                    {asset.has3DModel ? 'Interactive 3D ready' : 'Catalog placeholder'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenAssetIn3D(asset)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/12 text-xs font-medium text-[#F5F5F2] hover:border-[#22D3EE]/50 shrink-0"
                >
                  <Box className="w-3.5 h-3.5 text-[#22D3EE]" />
                  Open
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Saved Sessions Gallery */}
        <section className="space-y-3">
          <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
            Saved Inspection Sessions ({sessions.length})
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {sessions.map((ses) => (
              <div
                key={ses.id}
                className="rounded-xl bg-[#101214] border border-white/[0.08] p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#F5F5F2]">{ses.title}</h3>
                    <button
                      type="button"
                      onClick={() => onDeleteSession(ses.id)}
                      aria-label={`Delete session ${ses.title}`}
                      className="text-[#9CA3AF] hover:text-rose-400 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-xs text-[#9CA3AF] leading-relaxed">{ses.summary}</p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[11px] text-[#9CA3AF]">
                  <span>
                    {ses.authorName} · {ses.language.toUpperCase()} · {ses.depth}
                    {ses.isSampleData && ' · Sample'}
                  </span>
                  <EvidenceBadge type={ses.evidence} compact />
                </div>
              </div>
            ))}
            {sessions.length === 0 && (
              <p className="text-sm text-[#9CA3AF] py-4">
                No saved sessions yet. Save one from the Live camera information sheet.
              </p>
            )}
          </div>
        </section>

        {/* Component Annotations & Activity */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="space-y-3">
            <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
              Component Annotations
            </h2>
            <div className="divide-y divide-white/[0.06] border-t border-white/[0.08]">
              {annotations.slice(0, 6).map((a) => (
                <div key={a.id} className="py-3 space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#9CA3AF]">
                    <span>
                      {a.authorName} · {a.assetId} / {a.componentId.replace(/_/g, ' ')}
                    </span>
                    <EvidenceBadge type={a.evidence} compact />
                  </div>
                  <p className="text-xs text-[#F5F5F2] leading-relaxed">{a.note}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
              Recent Activity
            </h2>
            <div className="divide-y divide-white/[0.06] border-t border-white/[0.08]">
              {activity.slice(0, 6).map((ev) => (
                <div key={ev.id} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs text-[#F5F5F2]">
                      <span className="font-medium">{ev.actor}</span>{' '}
                      <span className="text-[#9CA3AF]">{ev.action}</span>
                    </p>
                    <p className="text-[11px] text-[#9CA3AF] mt-0.5">{ev.target}</p>
                  </div>
                  <EvidenceBadge type={ev.evidence} compact />
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
