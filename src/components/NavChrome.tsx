import { Box, Camera, Compass, FolderKanban, Package, User } from 'lucide-react';
import { getStrings } from '../data/languages';
import type { LanguageCode, NavTab } from '../types/axiom';

interface NavChromeProps {
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
  language: LanguageCode;
  activeAssetName?: string;
}

const ITEMS: Array<{
  id: NavTab;
  key?: 'navLive' | 'navExplore' | 'navInventory' | 'navWorkspace' | 'navProfile';
  label?: string;
  icon: typeof Camera;
}> = [
  { id: 'live', key: 'navLive', icon: Camera },
  { id: 'guide', label: 'Guide Me', icon: Compass },
  { id: 'explore', key: 'navExplore', icon: Box },
  { id: 'inventory', key: 'navInventory', icon: Package },
  { id: 'workspace', key: 'navWorkspace', icon: FolderKanban },
  { id: 'profile', key: 'navProfile', icon: User },
];

export function DesktopSidebar({ activeTab, onSelect, language, activeAssetName }: NavChromeProps) {
  const s = getStrings(language);
  return (
    <aside className="hidden md:flex flex-col justify-between w-[200px] lg:w-[220px] shrink-0 h-full bg-[#0B0D0F] border-r border-white/[0.08] py-6 px-4">
      <div>
        <div className="px-3 mb-8">
          <span className="font-display text-lg font-semibold tracking-[0.22em] text-[#F5F5F2] whitespace-nowrap">
            AXIOM
          </span>
        </div>

        <nav className="flex flex-col gap-1" aria-label="Primary navigation">
          {ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const label = item.key ? s[item.key] : item.label || item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#22D3EE]/12 text-[#22D3EE]'
                    : 'text-[#9CA3AF] hover:text-[#F5F5F2] hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="w-[18px] h-[18px] stroke-[1.6] shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {activeAssetName && (
        <div className="px-3 pt-4 border-t border-white/[0.08]">
          <p className="text-[11px] text-[#9CA3AF] mb-1">Active context</p>
          <p className="text-xs font-medium text-[#F5F5F2] truncate">{activeAssetName}</p>
        </div>
      )}
    </aside>
  );
}

export function MobileBottomNav({ activeTab, onSelect, language }: Omit<NavChromeProps, 'activeAssetName'>) {
  const s = getStrings(language);
  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 grid grid-cols-6 items-center bg-[#0B0D0F]/95 border-t border-white/[0.08] px-0.5 pt-1.5 pb-safe"
    >
      {ITEMS.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        const label = item.key ? s[item.key] : 'Guide';
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            className={`flex flex-col items-center justify-center min-h-[48px] gap-1 transition-colors ${
              active ? 'text-[#22D3EE]' : 'text-[#9CA3AF]'
            }`}
          >
            <Icon className="w-5 h-5 stroke-[1.6]" />
            <span className="text-[10px] font-medium leading-none truncate max-w-[60px]">
              {label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
