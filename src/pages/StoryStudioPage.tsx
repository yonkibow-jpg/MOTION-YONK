import { useEffect, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Clapperboard,
  Clock,
  FolderOpen,
  Layers,
  Mic,
  Wand2,
} from "lucide-react";
import { AppRoute } from "../components/Sidebar";
import { listProjects, StoredProject, ToolKind } from "../lib/store";

interface StoryStudioPageProps {
  onNavigate: (route: AppRoute) => void;
  onOpenProject?: (tool: ToolKind, projectId: string) => void;
}

const TOOL_LABELS: Record<ToolKind, string> = {
  "narrated-video": "Narrated video",
  storyboard: "Storyboard",
  comic: "Comic",
  series: "Series",
  "media-studio": "Media Studio",
};

export function StoryStudioPage({ onNavigate, onOpenProject }: StoryStudioPageProps) {
  const [recentProjects, setRecentProjects] = useState<StoredProject<unknown>[]>([]);

  useEffect(() => {
    let active = true;
    listProjects()
      .then((all) => {
        if (active) setRecentProjects(all.slice(0, 5));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const cards: Array<{
    id: AppRoute;
    title: string;
    description: string;
    icon: typeof Mic;
  }> = [
    {
      id: "series",
      title: "Series from a script",
      description:
        "Pecah naskah panjang menjadi episode berkesinambungan dengan lembar karakter dan lokasi terkunci.",
      icon: Layers,
    },
    {
      id: "storyboard",
      title: "Storyboard",
      description:
        "Rancang buku karakter dan rangkaian frame berkesinambungan dari cerita hingga video siap tonton.",
      icon: Clapperboard,
    },
    {
      id: "comic",
      title: "Comic",
      description:
        "Susun cerita menjadi halaman panel komik atau strip Webtoon lengkap dengan balon dialog yang bisa diedit.",
      icon: BookOpen,
    },
    {
      id: "narrated-video",
      title: "Narrated video",
      description:
        "Buat video penjelas tanpa wajah dari topik atau naskah lengkap dengan suara AI dan caption otomatis.",
      icon: Mic,
    },
    {
      id: "media-studio",
      title: "Media Studio",
      description:
        "Kanvas timeline multi-jalur dengan agen asisten AI untuk menyunting video, audio, dan caption.",
      icon: Wand2,
    },
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-8 py-4 pb-12">
      <section className="rounded-2xl bg-[#11141B] border border-white/8 p-8 space-y-5">
        <div className="space-y-2.5 max-w-2xl">
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-zinc-50 text-balance">
            Story Studio
          </h1>
          <p className="text-base text-zinc-300 leading-relaxed">
            Ubah ide atau naskah jadi cerita multi-adegan yang konsisten. Setiap langkah menampilkan estimasi biayanya sebelum dijalankan.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate("narrated-video")}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 focus-visible:outline-2 focus-visible:outline-white transition-colors whitespace-nowrap shrink-0"
          >
            <span>Mulai cerita</span>
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate("pustaka")}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium bg-white/6 text-zinc-200 border border-white/10 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-blue-500 transition-colors whitespace-nowrap shrink-0"
          >
            <FolderOpen className="w-4 h-4" />
            <span>Buka Pustaka</span>
          </button>
        </div>
      </section>

      {/* Pintasan ke 5 Tool */}
      <section className="space-y-4">
        <h2 className="text-base font-semibold text-zinc-100">
          Pintasan Studio (5 Tool)
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {cards.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.id}
                className="rounded-xl bg-[#11141B] border border-white/8 p-5 flex flex-col justify-between gap-4 hover:border-white/18 transition-colors"
              >
                <div className="space-y-3">
                  <div className="w-9 h-9 rounded-lg bg-white/6 border border-white/8 flex items-center justify-center text-zinc-200">
                    <Icon className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-zinc-50">
                      {card.title}
                    </h3>
                    <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
                      {card.description}
                    </p>
                  </div>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => onNavigate(card.id)}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-600/20 text-blue-300 border border-blue-500/30 hover:bg-blue-600/30 focus-visible:outline-2 focus-visible:outline-blue-500 transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Mulai</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 5 Proyek Terakhir */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-100">
            5 Proyek Terakhir
          </h2>
        </div>

        {recentProjects.length === 0 ? (
          <div className="rounded-xl bg-[#11141B] border border-white/8 p-6 text-sm text-zinc-400">
            Belum ada proyek tersimpan. Pilih salah satu tool di atas untuk mulai membuat cerita.
          </div>
        ) : (
          <div className="divide-y divide-white/8 rounded-xl bg-[#11141B] border border-white/8 overflow-hidden">
            {recentProjects.map((proj) => (
              <div
                key={proj.id}
                className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-white/3 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <span className="font-medium text-blue-300">
                      {TOOL_LABELS[proj.tool] ?? proj.tool}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Clock className="w-3 h-3" />
                      {new Date(proj.updatedAt).toLocaleDateString("id-ID", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-zinc-100 truncate mt-0.5">
                    {proj.title || "Tanpa judul"}
                  </h3>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (onOpenProject) {
                      onOpenProject(proj.tool, proj.id);
                    } else {
                      onNavigate(proj.tool as AppRoute);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-white/8 text-zinc-100 hover:bg-white/14 focus-visible:outline-2 focus-visible:outline-blue-500 whitespace-nowrap shrink-0"
                >
                  <span>Lanjutkan</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
