import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Clapperboard,
  Clock,
  FolderOpen,
  Layers,
  Mic,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { AppRoute } from "../components/Sidebar";
import { deleteProject, listProjects, StoredProject, ToolKind } from "../lib/store";
import {
  clearSharedStoryBible,
  loadSharedStoryBible,
  SharedStoryBible,
} from "../lib/agents";

interface StoryStudioPageProps {
  onNavigate: (route: AppRoute) => void;
  onOpenProject?: (tool: ToolKind, projectId: string) => void;
}

const TOOL_LABELS: Record<ToolKind, string> = {
  "narrated-video": "Narrated video",
  storyboard: "Storyboard",
  comic: "Comic",
  series: "Series from a script",
  "media-studio": "Media Studio",
};

export function StoryStudioPage({ onNavigate, onOpenProject }: StoryStudioPageProps) {
  const [recentProjects, setRecentProjects] = useState<StoredProject<unknown>[]>([]);
  const [pendingDeleteProject, setPendingDeleteProject] =
    useState<StoredProject<unknown> | null>(null);
  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [sharedBible, setSharedBible] = useState<SharedStoryBible | null>(null);

  useEffect(() => {
    let active = true;
    setSharedBible(loadSharedStoryBible());
    listProjects()
      .then((all) => {
        if (active) setRecentProjects(all);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleConfirmDeleteProject = async () => {
    if (!pendingDeleteProject) return;
    const targetId = pendingDeleteProject.id;
    setDeletingProjectId(targetId);
    setDeleteError("");
    try {
      // Hapus hanya entri proyek dari store "projects"; item di Pustaka tidak ikut dihapus.
      await deleteProject(targetId);
      const all = await listProjects();
      setRecentProjects(all);
      setPendingDeleteProject(null);
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Gagal menghapus proyek."
      );
    } finally {
      setDeletingProjectId(null);
    }
  };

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
        "Ubah naskah menjadi daftar pemeran, acuan lokasi, adegan, dan episode berdialog yang konsisten.",
      icon: Layers,
    },
    {
      id: "storyboard",
      title: "Storyboard",
      description:
        "Buat hingga 8 frame berkesinambungan dengan karakter, pencahayaan, dan gaya visual yang sama hingga menjadi video.",
      icon: Clapperboard,
    },
    {
      id: "comic",
      title: "Comic",
      description:
        "Susun ide atau naskah menjadi satu bab halaman komik atau webtoon berbalon kata yang bisa diedit.",
      icon: BookOpen,
    },
    {
      id: "narrated-video",
      title: "Narrated video",
      description:
        "Buat video tanpa wajah dengan narasi suara AI, caption, dan musik latar dalam rasio 16:9 dan 9:16.",
      icon: Mic,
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
            Pilih format cerita di bawah untuk mulai membuat serial, storyboard, komik, atau video bernarasi. Estimasi skor biaya ditampilkan di setiap langkah sebelum dijalankan.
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

      {/* 4 Format Cerita */}
      <section className="space-y-4">
        <h2 className="text-base font-semibold text-zinc-100">
          Pilih Format Cerita
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {cards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => onNavigate(card.id)}
                className="text-left rounded-xl bg-[#11141B] border border-white/8 p-6 flex flex-col justify-between gap-5 hover:border-blue-500/40 hover:bg-[#141822] focus-visible:outline-2 focus-visible:outline-blue-500 transition-colors group"
              >
                <div className="space-y-3">
                  <div className="w-10 h-10 rounded-lg bg-white/6 border border-white/8 flex items-center justify-center text-zinc-200 group-hover:text-blue-300 group-hover:border-blue-500/30 transition-colors">
                    <Icon className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-zinc-50">
                      {card.title}
                    </h3>
                    <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed">
                      {card.description}
                    </p>
                  </div>
                </div>

                <div>
                  <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-600/20 text-blue-300 border border-blue-500/30 group-hover:bg-blue-600/30 transition-colors whitespace-nowrap">
                    <span>Buka editor</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* My stories / Proyek Saya */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-zinc-100">
            My stories (Proyek Saya)
          </h2>
          {recentProjects.length > 0 && (
            <span className="text-xs font-mono tabular-nums text-zinc-400">
              {recentProjects.length} proyek tersimpan
            </span>
          )}
        </div>

        {recentProjects.length === 0 ? (
          <div className="rounded-xl bg-[#11141B] border border-white/8 p-6 text-sm text-zinc-400">
            Belum ada proyek tersimpan. Pilih salah satu format di atas untuk mulai membuat cerita pertama Anda.
          </div>
        ) : (
          <div className="divide-y divide-white/8 rounded-xl bg-[#11141B] border border-white/8 overflow-hidden">
            {recentProjects.map((proj) => {
              const projTitle = proj.title || "Tanpa judul";
              return (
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
                      {projTitle}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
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

                    <button
                      type="button"
                      aria-label={`Hapus proyek ${projTitle}`}
                      onClick={() => {
                        setDeleteError("");
                        setPendingDeleteProject(proj);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/10 text-rose-300 border border-rose-500/20 hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-rose-400 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 1 Agen AI + 6 Pemeriksa & Buku Karakter Bersama */}
      <section className="rounded-2xl bg-[#11141B] border border-white/8 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-blue-400 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-zinc-100">
                1 Agen AI + 6 Pemeriksa &amp; Buku Karakter Bersama
              </h2>
              <p className="text-xs text-zinc-400">
                Satu buku karakter dan lokasi dipakai bersama di Series, Storyboard, Comic, dan Narrated video.
              </p>
            </div>
          </div>

          {sharedBible && (
            <button
              type="button"
              onClick={() => {
                clearSharedStoryBible();
                setSharedBible(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-300 hover:bg-white/12 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Kosongkan buku bersama</span>
            </button>
          )}
        </div>

        <div className="text-xs text-zinc-400 space-y-1">
          <div>
            Agen AI:{" "}
            <span className="text-blue-300">Penulis Cerita</span>{" "}
            <span className="text-zinc-500">(Kritikus mengulang 1× hanya jika hasil frame kosong)</span>
            <span aria-hidden="true"> · </span>
            <span className="text-blue-300">Prompt Engineer</span>{" "}
            <span className="text-zinc-500">(1 panggilan/frame di Storyboard)</span>
          </div>
          <div>
            Pemeriksa lokal (bukan AI):{" "}
            <span className="text-zinc-200">
              Sutradara · Pengarah Suara · Penjaga Konsistensi · Kritikus · Penjaga Biaya
            </span>
          </div>
        </div>

        {sharedBible ? (
          <div className="rounded-xl bg-[#090B0F] border border-white/8 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-zinc-100">
                {sharedBible.title}
              </span>
              <span className="text-zinc-400 font-mono tabular-nums">
                {sharedBible.characters.length} karakter · Lokasi: {sharedBible.location || "-"} · Pencahayaan per proyek
              </span>
            </div>
            {sharedBible.characters.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {sharedBible.characters.map((ch) => (
                  <div
                    key={ch.id}
                    className="rounded-lg bg-[#11141B] border border-white/6 px-3 py-2 text-xs space-y-0.5"
                  >
                    <div className="font-semibold text-zinc-100">{ch.name}</div>
                    <p className="text-zinc-400 line-clamp-2">
                      {[ch.age, ch.face, ch.hair, ch.outfit, ch.signatureColors]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl bg-[#090B0F] border border-white/8 p-4 text-xs text-zinc-400">
            Belum ada Buku Karakter &amp; Lokasi bersama. Saat Anda menyusun cerita di salah satu format di atas, karakter dan lokasi otomatis tersimpan di sini agar konsisten di semua tab.
          </div>
        )}
      </section>

      {pendingDeleteProject && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-project-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#11141B] border border-white/10 p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-rose-500/15 text-rose-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <h3
                  id="delete-project-title"
                  className="text-base font-semibold text-zinc-50"
                >
                  Hapus proyek permanen?
                </h3>
                <p className="text-sm text-zinc-300 leading-relaxed">
                  Proyek{" "}
                  <strong className="text-zinc-100">
                    {pendingDeleteProject.title || "Tanpa judul"}
                  </strong>{" "}
                  ({TOOL_LABELS[pendingDeleteProject.tool] ?? pendingDeleteProject.tool}) akan dihapus secara permanen dari daftar My stories.
                </p>
                <p className="text-xs text-zinc-400">
                  Hasil media yang sudah tersimpan di Pustaka tidak akan ikut terhapus.
                </p>
              </div>
            </div>

            {deleteError && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2">
                {deleteError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deletingProjectId !== null}
                onClick={() => {
                  setDeleteError("");
                  setPendingDeleteProject(null);
                }}
                className="px-4 py-2 rounded-lg text-sm font-medium text-zinc-300 bg-white/5 hover:bg-white/10 disabled:opacity-50 transition-colors"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingProjectId !== null}
                onClick={handleConfirmDeleteProject}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50 transition-colors"
              >
                {deletingProjectId ? "Menghapus..." : "Hapus permanen"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
