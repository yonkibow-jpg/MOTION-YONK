import { useEffect, useState } from "react";
import {
  Activity,
  BookOpen,
  Clapperboard,
  Film,
  FolderOpen,
  LayoutGrid,
  Layers,
  Mic,
  Settings,
  Wand2,
} from "lucide-react";
import {
  formatCostScore,
  getSessionCostScore,
  getTotalSessionCalls,
  SessionUsageCounts,
  subscribeSessionUsage,
} from "../lib/usage";

export type AppRoute =
  | "story-studio"
  | "narrated-video"
  | "storyboard"
  | "comic"
  | "series"
  | "media-studio"
  | "pustaka"
  | "pengaturan";

interface SidebarProps {
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
}

export function Sidebar({ currentRoute, onNavigate }: SidebarProps) {
  const [usage, setUsage] = useState<SessionUsageCounts>({
    text: 0,
    image: 0,
    tts: 0,
    transcribe: 0,
    video: 0,
  });

  useEffect(() => {
    return subscribeSessionUsage(setUsage);
  }, []);

  const ceritaItems: Array<{
    id: AppRoute;
    label: string;
    icon: typeof Film;
  }> = [
    { id: "story-studio", label: "Story Studio", icon: LayoutGrid },
    { id: "narrated-video", label: "Narrated video", icon: Mic },
    { id: "storyboard", label: "Storyboard", icon: Clapperboard },
    { id: "comic", label: "Comic", icon: BookOpen },
    { id: "series", label: "Series", icon: Layers },
  ];

  const editItems: Array<{
    id: AppRoute;
    label: string;
    icon: typeof Wand2;
  }> = [{ id: "media-studio", label: "Media Studio", icon: Wand2 }];

  const bottomItems: Array<{
    id: AppRoute;
    label: string;
    icon: typeof FolderOpen;
  }> = [
    { id: "pustaka", label: "Pustaka", icon: FolderOpen },
    { id: "pengaturan", label: "Pengaturan", icon: Settings },
  ];

  const totalCalls = getTotalSessionCalls(usage);
  const costScore = getSessionCostScore(usage);

  return (
    <aside className="w-64 shrink-0 border-r border-white/8 bg-[#0D1016] flex flex-col justify-between min-h-screen sticky top-0 h-screen">
      <div className="p-4 space-y-6 overflow-y-auto">
        <button
          type="button"
          onClick={() => onNavigate("story-studio")}
          className="flex items-center gap-2.5 px-2 py-1.5 text-left w-full rounded-lg hover:bg-white/4 focus-visible:outline-2 focus-visible:outline-blue-500 transition-colors"
        >
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center shrink-0">
            <Film className="w-4 h-4 text-white" />
          </div>
          <span className="font-display text-lg font-semibold tracking-tight text-zinc-50 whitespace-nowrap">
            MotionKu
          </span>
        </button>

        <div className="space-y-5">
          <div>
            <div className="px-2.5 mb-2 text-xs font-medium text-zinc-400">
              Cerita
            </div>
            <nav className="space-y-1" aria-label="Menu Cerita">
              {ceritaItems.map((item) => {
                const Icon = item.icon;
                const active = currentRoute === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium focus-visible:outline-2 focus-visible:outline-blue-500 transition-colors whitespace-nowrap ${
                      active
                        ? "bg-blue-600/20 text-blue-300"
                        : "text-zinc-300 hover:bg-white/5 hover:text-zinc-100"
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div>
            <div className="px-2.5 mb-2 text-xs font-medium text-zinc-400">
              Edit
            </div>
            <nav className="space-y-1" aria-label="Menu Edit">
              {editItems.map((item) => {
                const Icon = item.icon;
                const active = currentRoute === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium focus-visible:outline-2 focus-visible:outline-blue-500 transition-colors whitespace-nowrap ${
                      active
                        ? "bg-blue-600/20 text-blue-300"
                        : "text-zinc-300 hover:bg-white/5 hover:text-zinc-100"
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      </div>

      <div className="p-4 border-t border-white/8 space-y-3">
        <div className="rounded-xl bg-[#090B0F] border border-white/8 p-3 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-medium text-zinc-300">
            <span className="inline-flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-blue-400" />
              <span>Pemakaian sesi ini</span>
            </span>
            <span className="font-mono tabular-nums text-zinc-200">{totalCalls} pgl</span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-blue-300 bg-blue-500/10 rounded-md px-2 py-1">
            <span>Skor biaya</span>
            <span className="font-mono tabular-nums font-semibold">{formatCostScore(costScore)}</span>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-zinc-400">
            <div className="flex justify-between">
              <span>Teks</span>
              <span className="font-mono tabular-nums text-zinc-200">{usage.text}</span>
            </div>
            <div className="flex justify-between">
              <span>Gambar</span>
              <span className="font-mono tabular-nums text-zinc-200">{usage.image}</span>
            </div>
            <div className="flex justify-between">
              <span>Suara</span>
              <span className="font-mono tabular-nums text-zinc-200">{usage.tts}</span>
            </div>
            <div className="flex justify-between">
              <span>Transkrip</span>
              <span className="font-mono tabular-nums text-zinc-200">{usage.transcribe}</span>
            </div>
            <div className="flex justify-between col-span-2">
              <span>Video AI</span>
              <span className="font-mono tabular-nums text-zinc-200">{usage.video}</span>
            </div>
          </div>
        </div>

        <nav className="space-y-1" aria-label="Menu Pustaka dan Pengaturan">
          {bottomItems.map((item) => {
            const Icon = item.icon;
            const active = currentRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium focus-visible:outline-2 focus-visible:outline-blue-500 transition-colors whitespace-nowrap ${
                  active
                    ? "bg-blue-600/20 text-blue-300"
                    : "text-zinc-300 hover:bg-white/5 hover:text-zinc-100"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}
