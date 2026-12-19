import { Check, X } from 'lucide-react';
import { LANGUAGES } from '../data/languages';
import type { LanguageCode } from '../types/axiom';

interface LanguageSelectorProps {
  open: boolean;
  selected: LanguageCode;
  onSelect: (code: LanguageCode) => void;
  onClose: () => void;
}

export function LanguageSelector({ open, selected, onSelect, onClose }: LanguageSelectorProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Select Language"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[82vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#101214] border border-white/10 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F5F5F2]">
              Communication Language
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              Switch anytime without losing active object context
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close language selector"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F5F5F2] hover:bg-white/5"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-3 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {LANGUAGES.map((lang) => {
            const active = selected === lang.code;
            return (
              <button
                key={lang.code}
                type="button"
                onClick={() => {
                  onSelect(lang.code);
                  onClose();
                }}
                className={`flex items-center justify-between px-4 py-3 rounded-xl text-left transition-colors min-h-[54px] ${
                  active
                    ? 'bg-[#22D3EE]/12 text-[#22D3EE] border border-[#22D3EE]/40'
                    : 'bg-white/[0.02] hover:bg-white/[0.06] text-[#F5F5F2] border border-transparent'
                }`}
              >
                <div>
                  <div
                    dir={lang.rtl ? 'rtl' : 'ltr'}
                    className="text-base font-medium leading-tight"
                  >
                    {lang.nativeName}
                  </div>
                  <div className="text-[11px] text-[#9CA3AF] mt-0.5">
                    {lang.englishName}
                    {lang.code !== 'auto' && ` · ${lang.scriptFamily}`}
                  </div>
                </div>
                {active && <Check className="w-4 h-4 text-[#22D3EE] shrink-0" />}
              </button>
            );
          })}
        </div>

        <div className="px-5 py-3 border-t border-white/[0.08] bg-[#0B0D0F]/60">
          <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
            Live voice uses Gemini Live native audio when connected. In fallback mode, translated text is always available; spoken playback uses Gemini TTS or your device&apos;s installed language voices.
          </p>
        </div>
      </div>
    </div>
  );
}
