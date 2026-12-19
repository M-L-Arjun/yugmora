import { useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  QrCode,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  DateLabelKind,
  InventoryObservation,
  LanguageCode,
  UserProfile,
} from '../types/axiom';
import { EvidenceBadge } from './EvidenceBadge';
import { QRScannerModal } from './QRScannerModal';

type InventoryFilter =
  | 'all'
  | 'expiring_soon'
  | 'expired'
  | 'date_unknown'
  | 'recently_added'
  | 'requires_review';

interface InventoryViewProps {
  records: InventoryObservation[];
  language: LanguageCode;
  currentUser: UserProfile;
  onAddObservation: (obs: Omit<InventoryObservation, 'id' | 'observedAt'>) => Promise<void>;
  onConfirmObservation: (id: string, updates?: Partial<InventoryObservation>) => Promise<void>;
  onDeleteObservation: (id: string) => Promise<void>;
}

function getEffectiveDate(rec: InventoryObservation): { date: string; kind: DateLabelKind } {
  if (rec.expiryDate) return { date: rec.expiryDate, kind: 'expiry' };
  if (rec.useByDate) return { date: rec.useByDate, kind: 'use_by' };
  if (rec.bestBeforeDate) return { date: rec.bestBeforeDate, kind: 'best_before' };
  return { date: '', kind: 'unknown' };
}

function daysUntil(isoDate: string): number | null {
  if (!isoDate) return null;
  const target = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - now.getTime()) / 86400000);
}

const FILTERS: Array<{ id: InventoryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'expiring_soon', label: 'Expiring Soon' },
  { id: 'expired', label: 'Expired' },
  { id: 'date_unknown', label: 'Date Unknown' },
  { id: 'recently_added', label: 'Recent' },
  { id: 'requires_review', label: 'Needs Review' },
];

export function InventoryView({
  records,
  language,
  currentUser,
  onAddObservation,
  onConfirmObservation,
  onDeleteObservation,
}: InventoryViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [filter, setFilter] = useState<InventoryFilter>('all');
  const [scannerOpen, setScannerOpen] = useState(false);

  // Add / Extract label draft form (human confirmation required before saving!)
  const [formOpen, setFormOpen] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [extractMsg, setExtractMsg] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    productName: '',
    barcode: '',
    manufacturer: '',
    batchNumber: '',
    manufacturingDate: '',
    expiryDate: '',
    bestBeforeDate: '',
    useByDate: '',
    rawLabelText: '',
    quantity: '',
    storageLocation: '',
    uncertaintyNote: '',
  });

  // Inventory Q&A strictly grounded in stored records
  const [qaInput, setQaInput] = useState('');
  const [qaLoading, setQaLoading] = useState(false);
  const [qaAnswer, setQaAnswer] = useState<string | null>(null);

  const filteredRecords = useMemo(() => {
    const nowMs = Date.now();
    return records.filter((rec) => {
      const eff = getEffectiveDate(rec);
      const diff = daysUntil(eff.date);
      if (filter === 'all') return true;
      if (filter === 'expiring_soon') return diff !== null && diff >= 0 && diff <= 30;
      if (filter === 'expired') return diff !== null && diff < 0;
      if (filter === 'date_unknown') return !eff.date;
      if (filter === 'recently_added') return nowMs - new Date(rec.observedAt).getTime() < 86400000 * 3;
      if (filter === 'requires_review') return rec.status !== 'confirmed';
      return true;
    });
  }, [records, filter]);

  const stats = useMemo(() => {
    let confirmedQty = 0;
    let expiringSoon = 0;
    let expired = 0;
    let needsReview = 0;
    for (const r of records) {
      if (r.status === 'confirmed' && typeof r.quantity === 'number') confirmedQty += r.quantity;
      if (r.status !== 'confirmed') needsReview += 1;
      const diff = daysUntil(getEffectiveDate(r).date);
      if (diff !== null && diff < 0) expired += 1;
      else if (diff !== null && diff <= 30) expiringSoon += 1;
    }
    return { confirmedQty, expiringSoon, expired, needsReview };
  }, [records]);

  const handleLabelImage = async (file: File) => {
    setFormOpen(true);
    setExtracting(true);
    setExtractMsg(null);

    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read image'));
        reader.readAsDataURL(file);
      });

      const res = await fetch('/api/extract-label', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType: file.type || 'image/jpeg',
          barcode: draft.barcode || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Label extraction failed');

      const ex = data.extracted || {};
      setDraft((prev) => ({
        ...prev,
        productName: ex.productName || prev.productName,
        manufacturer: ex.manufacturer || prev.manufacturer,
        barcode: ex.barcodeVisible || prev.barcode,
        batchNumber: ex.batchNumber || prev.batchNumber,
        manufacturingDate: ex.manufacturingDate || prev.manufacturingDate,
        expiryDate: ex.expiryDate || prev.expiryDate,
        bestBeforeDate: ex.bestBeforeDate || prev.bestBeforeDate,
        useByDate: ex.useByDate || prev.useByDate,
        rawLabelText: ex.rawLabelText || prev.rawLabelText,
        uncertaintyNote: ex.uncertaintyNote || '',
      }));

      setExtractMsg(
        ex.needsCloseUp
          ? 'Text partially unclear — please capture a closer photo or verify before saving.'
          : 'Label extracted. Please review and confirm exact printed dates before saving.'
      );
    } catch (err) {
      setExtractMsg(err instanceof Error ? err.message : 'Unable to extract label text.');
    } finally {
      setExtracting(false);
    }
  };

  const handleSaveObservation = async (markConfirmed: boolean) => {
    if (!draft.productName.trim()) {
      setExtractMsg('Product name is required.');
      return;
    }
    const primaryKind: DateLabelKind = draft.expiryDate
      ? 'expiry'
      : draft.useByDate
      ? 'use_by'
      : draft.bestBeforeDate
      ? 'best_before'
      : 'unknown';

    await onAddObservation({
      productName: draft.productName.trim(),
      barcode: draft.barcode.trim(),
      manufacturer: draft.manufacturer.trim(),
      batchNumber: draft.batchNumber.trim(),
      manufacturingDate: draft.manufacturingDate,
      expiryDate: draft.expiryDate,
      bestBeforeDate: draft.bestBeforeDate,
      useByDate: draft.useByDate,
      primaryDateKind: primaryKind,
      rawLabelText: draft.rawLabelText.trim(),
      quantity: draft.quantity ? Number(draft.quantity) : null,
      storageLocation: draft.storageLocation.trim(),
      confirmedBy: markConfirmed ? currentUser.name : null,
      confirmedAt: markConfirmed ? new Date().toISOString() : null,
      status: markConfirmed ? 'confirmed' : 'requires_review',
      uncertaintyNote: draft.uncertaintyNote || undefined,
      evidence: markConfirmed ? 'CONFIRMED' : 'OBSERVED',
      isSampleData: false,
    });

    setDraft({
      productName: '',
      barcode: '',
      manufacturer: '',
      batchNumber: '',
      manufacturingDate: '',
      expiryDate: '',
      bestBeforeDate: '',
      useByDate: '',
      rawLabelText: '',
      quantity: '',
      storageLocation: '',
      uncertaintyNote: '',
    });
    setFormOpen(false);
    setExtractMsg(null);
  };

  const handleAskInventory = async (questionOverride?: string) => {
    const q = (questionOverride ?? qaInput).trim();
    if (!q) return;
    setQaLoading(true);
    setQaAnswer(null);
    if (!questionOverride) setQaInput('');
    try {
      const res = await fetch('/api/compare-inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, language, records }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Inventory query failed');
      setQaAnswer(data.text);
    } catch (err) {
      setQaAnswer(err instanceof Error ? err.message : 'Unable to query inventory records.');
    } finally {
      setQaLoading(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#0B0D0F] px-4 sm:px-8 py-6 pb-[88px] md:pb-10">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F5F5F2] tracking-tight">
              Inventory &amp; Lot Intelligence
            </h1>
            <p className="text-sm text-[#9CA3AF] mt-1">
              Track individual batches sharing the same barcode. Sample demonstration records are labelled.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-white/12 bg-[#101214] text-xs font-medium text-[#F5F5F2] hover:border-[#22D3EE]/50 whitespace-nowrap"
            >
              <QrCode className="w-4 h-4 text-[#22D3EE]" />
              Scan Barcode
            </button>
            <button
              type="button"
              onClick={() => {
                setFormOpen((v) => !v);
                setExtractMsg(null);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#22D3EE] text-[#0B0D0F] text-xs font-semibold hover:bg-[#38dcf5] whitespace-nowrap"
            >
              <Camera className="w-4 h-4" />
              Log Lot
            </button>
          </div>
        </div>

        {/* Summary strip (strictly computed from real stored records) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-y border-white/[0.08] py-4">
          <div>
            <p className="text-xs text-[#9CA3AF]">Confirmed Units</p>
            <p className="font-display text-2xl font-semibold text-[#F5F5F2] tabular-nums mt-0.5">
              {stats.confirmedQty}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9CA3AF]">Expiring ≤ 30d</p>
            <p className="font-display text-2xl font-semibold text-amber-300 tabular-nums mt-0.5">
              {stats.expiringSoon}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9CA3AF]">Expired Lots</p>
            <p className="font-display text-2xl font-semibold text-rose-400 tabular-nums mt-0.5">
              {stats.expired}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9CA3AF]">Needs Review</p>
            <p className="font-display text-2xl font-semibold text-[#22D3EE] tabular-nums mt-0.5">
              {stats.needsReview}
            </p>
          </div>
        </div>

        {/* Natural-language batch comparison Q&A */}
        <div className="rounded-xl bg-[#101214] border border-white/[0.08] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-[#F5F5F2]">Ask Inventory Intelligence</p>
            <div className="flex flex-wrap gap-3 text-[11px] text-[#22D3EE]">
              <button
                type="button"
                onClick={() => handleAskInventory('Which batch expires first?')}
                className="hover:underline underline-offset-4"
              >
                Which batch expires first?
              </button>
              <button
                type="button"
                onClick={() => handleAskInventory('How many confirmed items do we have?')}
                className="hover:underline underline-offset-4"
              >
                Confirmed counts
              </button>
              <button
                type="button"
                onClick={() => handleAskInventory('ఈ రెండు బ్యాచ్‌లలో ఏది ముందు ఎక్స్‌పైర్ అవుతుంది?')}
                className="hover:underline underline-offset-4"
              >
                తెలుగులో అడగండి
              </button>
            </div>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAskInventory();
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={qaInput}
              onChange={(e) => setQaInput(e.target.value)}
              placeholder="Ask about stored lots, expiry dates, or confirmed counts…"
              className="flex-1 px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-sm text-[#F5F5F2] placeholder:text-[#9CA3AF]/60 focus:outline-none focus:border-[#22D3EE]"
            />
            <button
              type="submit"
              disabled={qaLoading || !qaInput.trim()}
              className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-40 text-xs font-medium text-[#F5F5F2] inline-flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              Ask
            </button>
          </form>
          {qaLoading && <p className="text-xs text-[#9CA3AF]">Comparing stored lot records…</p>}
          {qaAnswer && (
            <div className="rounded-lg bg-[#0B0D0F] border border-white/[0.08] p-3 text-sm text-[#F5F5F2] leading-relaxed whitespace-pre-line">
              {qaAnswer}
            </div>
          )}
        </div>

        {/* Log / Extract new lot observation */}
        {formOpen && (
          <div className="rounded-xl bg-[#101214] border border-[#22D3EE]/30 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
                  New Lot Observation
                </h2>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  Standard barcodes rarely contain expiry dates — upload or capture a close-up of the printed label for OCR extraction.
                </p>
              </div>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleLabelImage(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={extracting}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#22D3EE]/40 text-[#22D3EE] text-xs font-medium hover:bg-[#22D3EE]/10"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {extracting ? 'Reading Label…' : 'Photo of Label'}
                </button>
              </div>
            </div>

            {extractMsg && (
              <p className="text-xs text-amber-200 bg-amber-500/10 border border-amber-400/25 rounded-lg px-3 py-2">
                {extractMsg}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className="space-y-1 text-xs text-[#9CA3AF]">
                Product Name *
                <input
                  type="text"
                  value={draft.productName}
                  onChange={(e) => setDraft({ ...draft, productName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-sm text-[#F5F5F2] focus:outline-none focus:border-[#22D3EE]"
                />
              </label>
              <label className="space-y-1 text-xs text-[#9CA3AF]">
                Barcode (EAN / UPC)
                <input
                  type="text"
                  value={draft.barcode}
                  onChange={(e) => setDraft({ ...draft, barcode: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-sm font-mono text-[#F5F5F2] focus:outline-none focus:border-[#22D3EE]"
                />
              </label>
              <label className="space-y-1 text-xs text-[#9CA3AF]">
                Batch / Lot Number
                <input
                  type="text"
                  value={draft.batchNumber}
                  onChange={(e) => setDraft({ ...draft, batchNumber: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-sm font-mono text-[#F5F5F2] focus:outline-none focus:border-[#22D3EE]"
                />
              </label>
              <label className="space-y-1 text-xs text-[#9CA3AF]">
                Expiry Date (EXP)
                <input
                  type="date"
                  value={draft.expiryDate}
                  onChange={(e) => setDraft({ ...draft, expiryDate: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-sm text-[#F5F5F2] focus:outline-none focus:border-[#22D3EE]"
                />
              </label>
              <label className="space-y-1 text-xs text-[#9CA3AF]">
                Best Before Date (BB)
                <input
                  type="date"
                  value={draft.bestBeforeDate}
                  onChange={(e) => setDraft({ ...draft, bestBeforeDate: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-sm text-[#F5F5F2] focus:outline-none focus:border-[#22D3EE]"
                />
              </label>
              <label className="space-y-1 text-xs text-[#9CA3AF]">
                Use By Date
                <input
                  type="date"
                  value={draft.useByDate}
                  onChange={(e) => setDraft({ ...draft, useByDate: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-sm text-[#F5F5F2] focus:outline-none focus:border-[#22D3EE]"
                />
              </label>
              <label className="space-y-1 text-xs text-[#9CA3AF]">
                Confirmed Quantity
                <input
                  type="number"
                  min={0}
                  value={draft.quantity}
                  onChange={(e) => setDraft({ ...draft, quantity: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-sm tabular-nums text-[#F5F5F2] focus:outline-none focus:border-[#22D3EE]"
                />
              </label>
              <label className="space-y-1 text-xs text-[#9CA3AF]">
                Storage Location
                <input
                  type="text"
                  value={draft.storageLocation}
                  onChange={(e) => setDraft({ ...draft, storageLocation: e.target.value })}
                  placeholder="e.g. Bay B2 · Shelf 03"
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-sm text-[#F5F5F2] focus:outline-none focus:border-[#22D3EE]"
                />
              </label>
              <label className="space-y-1 text-xs text-[#9CA3AF]">
                Verbatim Printed Label Text
                <input
                  type="text"
                  value={draft.rawLabelText}
                  onChange={(e) => setDraft({ ...draft, rawLabelText: e.target.value })}
                  placeholder="Preserved exactly as printed"
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0D0F] border border-white/12 text-sm font-mono text-[#F5F5F2] focus:outline-none focus:border-[#22D3EE]"
                />
              </label>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-4 py-2 rounded-lg text-xs text-[#9CA3AF] hover:text-[#F5F5F2]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleSaveObservation(false)}
                className="px-4 py-2 rounded-lg border border-white/15 text-xs font-medium text-[#F5F5F2] hover:bg-white/5"
              >
                Save for Review
              </button>
              <button
                type="button"
                onClick={() => handleSaveObservation(true)}
                className="px-4 py-2 rounded-lg bg-[#22D3EE] text-[#0B0D0F] text-xs font-semibold hover:bg-[#38dcf5]"
              >
                Confirm &amp; Save Lot
              </button>
            </div>
          </div>
        )}

        {/* Filter bar */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                filter === f.id
                  ? 'bg-[#22D3EE]/15 text-[#22D3EE]'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F2] hover:bg-white/[0.04]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Lot list */}
        <div className="divide-y divide-white/[0.08] border-t border-white/[0.08]">
          {filteredRecords.map((rec) => {
            const eff = getEffectiveDate(rec);
            const diff = daysUntil(eff.date);
            const kindLabel =
              eff.kind === 'expiry'
                ? 'Expiry'
                : eff.kind === 'use_by'
                ? 'Use By'
                : eff.kind === 'best_before'
                ? 'Best Before'
                : 'Date unknown';

            return (
              <div key={rec.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <h3 className="text-sm font-semibold text-[#F5F5F2]">{rec.productName}</h3>
                    <EvidenceBadge type={rec.evidence} compact />
                    {rec.isSampleData && (
                      <span className="text-[11px] text-[#9CA3AF]">· Sample</span>
                    )}
                  </div>
                  <p className="text-xs text-[#9CA3AF] font-mono tabular-nums">
                    Batch: {rec.batchNumber || 'unnumbered'} · Barcode: {rec.barcode || 'n/a'} ·{' '}
                    {rec.storageLocation || 'Location unassigned'}
                  </p>
                  {rec.rawLabelText && (
                    <p className="text-[11px] text-[#9CA3AF]/80 font-mono truncate max-w-xl">
                      Label: {rec.rawLabelText}
                    </p>
                  )}
                  {rec.uncertaintyNote && (
                    <p className="text-[11px] text-amber-200">{rec.uncertaintyNote}</p>
                  )}
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-5 shrink-0">
                  <div className="text-left sm:text-right">
                    <p className="text-xs text-[#9CA3AF]">{kindLabel}</p>
                    <p
                      className={`text-sm font-mono tabular-nums font-medium ${
                        diff !== null && diff < 0
                          ? 'text-rose-400'
                          : diff !== null && diff <= 30
                          ? 'text-amber-300'
                          : 'text-[#F5F5F2]'
                      }`}
                    >
                      {eff.date || 'Unreadable'}
                    </p>
                    <p className="text-[11px] text-[#9CA3AF] tabular-nums">
                      {rec.quantity !== null ? `${rec.quantity} units` : 'Qty unconfirmed'}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {rec.status !== 'confirmed' && (
                      <button
                        type="button"
                        onClick={() => onConfirmObservation(rec.id)}
                        title="Confirm observation"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#22D3EE]/15 text-[#22D3EE] text-xs font-medium hover:bg-[#22D3EE]/25"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Confirm
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteObservation(rec.id)}
                      aria-label={`Delete lot ${rec.batchNumber}`}
                      className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-rose-400 hover:bg-white/[0.04]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

          {filteredRecords.length === 0 && (
            <div className="py-12 text-center text-sm text-[#9CA3AF]">
              No inventory lots match this filter.
            </div>
          )}
        </div>
      </div>

      <QRScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        mode="barcode"
        onAssetResolved={() => {}}
        onBarcodeOnly={(code) => {
          setDraft((prev) => ({ ...prev, barcode: code }));
          setFormOpen(true);
          setExtractMsg(`Barcode ${code} scanned. Add a close-up photo of the printed label to extract batch & expiry dates.`);
        }}
      />
    </div>
  );
}
