import { DragEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Film,
  Plus,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react";
import { AgentChatPanel } from "../components/mediaStudio/AgentChatPanel";
import { ContextTab } from "../components/mediaStudio/ContextTab";
import { MediaTab } from "../components/mediaStudio/MediaTab";
import { TimelineTab } from "../components/mediaStudio/TimelineTab";
import { AspectRatioOption, pickRandomMotion } from "../lib/assembler";
import { getErrorDetail } from "../lib/ai";
import { runMediaStudioAgentTurn } from "../lib/mediaStudioAgent";
import {
  createEmptyMediaStudioProject,
  createEmptyVideo,
  defaultVolumeForTrack,
  ingestMediaBlobToProject,
  recomputeVidSequentialStarts,
} from "../lib/mediaStudioUtils";
import {
  deleteProject,
  getProject,
  listProjectsByTool,
  saveProject,
} from "../lib/store";
import {
  AgentMode,
  MediaChatMessage,
  MediaStudioAsset,
  MediaStudioProject,
  MediaStudioVideo,
  MediaTrackType,
} from "../types/mediaStudio";

type StudioTab = "timeline" | "media" | "context";

interface MediaStudioPageProps {
  initialProjectId?: string | null;
  onConsumeInitialProject?: () => void;
}

const ASPECT_OPTIONS: AspectRatioOption[] = ["9:16", "16:9", "1:1", "4:5", "4:3"];

export function MediaStudioPage({
  initialProjectId,
  onConsumeInitialProject,
}: MediaStudioPageProps) {
  const [projects, setProjects] = useState<MediaStudioProject[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [activeProject, setActiveProject] = useState<MediaStudioProject | null>(null);
  const [activeTab, setActiveTab] = useState<StudioTab>("timeline");
  const [chatExpanded, setChatExpanded] = useState(false);
  const [agentSending, setAgentSending] = useState(false);
  const [agentError, setAgentError] = useState("");
  const [agentErrorDetail, setAgentErrorDetail] = useState("");
  const [dragOverWorkspace, setDragOverWorkspace] = useState(false);
  const [externalExportTrigger, setExternalExportTrigger] = useState(0);

  const projectRef = useRef<MediaStudioProject | null>(null);
  projectRef.current = activeProject;
  const dragCounterRef = useRef(0);
  const lastAgentTurnRef = useRef<{ text: string; mode?: AgentMode } | null>(null);

  const loadProjects = useCallback(async () => {
    setLoadingList(true);
    try {
      const list = await listProjectsByTool<MediaStudioProject>("media-studio");
      setProjects(list.map((r) => r.data));
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    if (!initialProjectId) return;
    let mounted = true;
    getProject<MediaStudioProject>(initialProjectId).then((rec) => {
      if (mounted && rec?.data) {
        setActiveProject(rec.data);
        setActiveTab("timeline");
        onConsumeInitialProject?.();
      }
    });
    return () => {
      mounted = false;
    };
  }, [initialProjectId, onConsumeInitialProject]);

  // Persist active project automatically
  const persistProject = useCallback(async (proj: MediaStudioProject) => {
    await saveProject({
      id: proj.id,
      tool: "media-studio",
      title: proj.name || "Media Studio",
      updatedAt: proj.updatedAt,
      data: proj,
    });
  }, []);

  const updateProject = useCallback(
    (updater: (prev: MediaStudioProject) => MediaStudioProject) => {
      setActiveProject((prev) => {
        if (!prev) return prev;
        const next = { ...updater(prev), updatedAt: Date.now() };
        projectRef.current = next;
        persistProject(next);
        return next;
      });
    },
    [persistProject]
  );

  const handleCreateProject = async () => {
    const created = createEmptyMediaStudioProject("Proyek Studio Baru", "9:16");
    await persistProject(created);
    setProjects((prev) => [created, ...prev]);
    setActiveProject(created);
    setActiveTab("timeline");
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProject(id);
    setProjects((prev) => prev.filter((p) => p.id !== id));
    if (activeProject?.id === id) {
      setActiveProject(null);
    }
  };

  const handleBackToList = async () => {
    setActiveProject(null);
    await loadProjects();
  };

  // Global drag-and-drop ingestion ("Taruh file di mana saja")
  const handleFilesDroppedOrAttached = useCallback(
    async (files: File[]) => {
      if (!files.length || !projectRef.current) return;
      const ingested: MediaStudioAsset[] = [];
      for (const f of files) {
        const asset = await ingestMediaBlobToProject(f, f.name);
        ingested.push(asset);
      }
      if (ingested.length > 0) {
        updateProject((p) => ({
          ...p,
          mediaAssets: [...p.mediaAssets, ...ingested],
        }));
      }
    },
    [updateProject]
  );

  const onDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current += 1;
    if (e.dataTransfer.types.includes("Files")) {
      setDragOverWorkspace(true);
    }
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setDragOverWorkspace(false);
    }
  };

  const onDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setDragOverWorkspace(false);
    const files = Array.from(e.dataTransfer.files ?? []).filter(
      (f) =>
        f.type.startsWith("image/") ||
        f.type.startsWith("audio/") ||
        f.type.startsWith("video/")
    );
    if (files.length > 0) {
      await handleFilesDroppedOrAttached(files);
    }
  };

  const activeVideo: MediaStudioVideo | null = activeProject
    ? activeProject.videos.find((v) => v.id === activeProject.activeVideoId) ??
      activeProject.videos[0] ??
      null
    : null;

  const updateActiveVideo = useCallback(
    (updater: (v: MediaStudioVideo) => MediaStudioVideo) => {
      updateProject((p) => {
        const vidId = p.activeVideoId || p.videos[0]?.id;
        return {
          ...p,
          videos: p.videos.map((v) => (v.id === vidId ? updater(v) : v)),
        };
      });
    },
    [updateProject]
  );

  const handleAddMediaAssetToTimeline = (asset: MediaStudioAsset, track: MediaTrackType) => {
    updateActiveVideo((v) => {
      const existingEnd = v.clips
        .filter((c) => c.track === track)
        .reduce((max, c) => Math.max(max, c.startSec + c.durationSec / (c.speed || 1)), 0);
      const nextClips = [
        ...v.clips,
        {
          id: `cl_${crypto.randomUUID()}`,
          track,
          mediaAssetId: asset.id,
          startSec: track === "VID" ? 0 : Number(existingEnd.toFixed(2)),
          durationSec: asset.durationSec || 4,
          sourceDurationSec: asset.durationSec || 4,
          trimStartSec: 0,
          speed: 1,
          volume: defaultVolumeForTrack(track),
          muted: false,
          loop: false,
          transition: v.defaultTransition,
          transitionSec: 0.4,
          motion: pickRandomMotion(v.clips.length),
        },
      ];
      return {
        ...v,
        clips: track === "VID" ? recomputeVidSequentialStarts(nextClips) : nextClips,
      };
    });
    setActiveTab("timeline");
  };

  const runAgentWithText = async (
    text: string,
    overrideMode?: AgentMode,
    appendUserMsg = true
  ) => {
    if (!projectRef.current || !activeVideo) return;
    lastAgentTurnRef.current = { text, mode: overrideMode };
    setAgentError("");
    setAgentErrorDetail("");
    setAgentSending(true);

    const modeToUse = overrideMode ?? activeVideo.mode;

    if (appendUserMsg) {
      const userMsg: MediaChatMessage = {
        id: `msg_${crypto.randomUUID()}`,
        role: "user",
        text,
        createdAt: Date.now(),
      };
      updateActiveVideo((v) => ({
        ...v,
        chatMessages: [...v.chatMessages, userMsg],
      }));
    }

    try {
      // Wait a tick so projectRef.current reflects the appended user message cleanly
      const snapshot = projectRef.current!;
      const result = await runMediaStudioAgentTurn({
        initialProject: snapshot,
        userMessage: text,
        mode: modeToUse,
        onProjectChange: (updated) => {
          setActiveProject(updated);
          projectRef.current = updated;
          persistProject(updated);
        },
        onTriggerExport: () => {
          setActiveTab("timeline");
          setExternalExportTrigger((n) => n + 1);
        },
      });

      const assistantMsg: MediaChatMessage = {
        id: `msg_${crypto.randomUUID()}`,
        role: "assistant",
        text: result.replyText,
        steps: result.steps,
        showApproveBanner: result.showApproveBanner,
        approved: false,
        createdAt: Date.now(),
      };

      const targetVidId = result.project.activeVideoId || result.project.videos[0]?.id;
      const finalProject: MediaStudioProject = {
        ...result.project,
        updatedAt: Date.now(),
        videos: result.project.videos.map((v) =>
          v.id === targetVidId
            ? { ...v, chatMessages: [...v.chatMessages, assistantMsg] }
            : v
        ),
      };
      setActiveProject(finalProject);
      projectRef.current = finalProject;
      await persistProject(finalProject);
    } catch (err) {
      setAgentError(
        err instanceof Error ? err.message : "Gagal berkomunikasi dengan agen AI."
      );
      setAgentErrorDetail(getErrorDetail(err));
    } finally {
      setAgentSending(false);
    }
  };

  const handleApprovePlan = async (messageId: string) => {
    updateActiveVideo((v) => ({
      ...v,
      mode: "RUN",
      chatMessages: v.chatMessages.map((m) =>
        m.id === messageId ? { ...m, approved: true } : m
      ),
    }));
    await new Promise((r) => setTimeout(r, 30));
    await runAgentWithText(
      "Rencana disetujui. Silakan eksekusi seluruh langkah yang telah direncanakan sekarang juga.",
      "RUN",
      true
    );
  };

  // ======================== PROJECT LIST VIEW ========================
  if (!activeProject || !activeVideo) {
    return (
      <div className="max-w-5xl mx-auto space-y-6 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-white/8">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">
              Media Studio
            </h1>
            <p className="mt-1 text-sm text-zinc-400">
              Setiap proyek adalah kanvasnya sendiri. Chat menceritakan, media muncul di timeline.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCreateProject}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Proyek baru</span>
          </button>
        </div>

        {loadingList ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-44 rounded-xl bg-[#11141B] border border-white/8 animate-pulse"
              />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-2xl bg-[#11141B] border border-white/8 p-12 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-blue-600/15 text-blue-400 flex items-center justify-center mx-auto">
              <Wand2 className="w-6 h-6" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h2 className="text-base font-semibold text-zinc-100">
                Belum ada proyek Media Studio
              </h2>
              <p className="text-sm text-zinc-400">
                Buat kanvas baru untuk menyusun klip, menambahkan voice-over, subtitle, dan berkolaborasi dengan agen editor AI.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCreateProject}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500"
            >
              <Plus className="w-4 h-4" />
              <span>Buat proyek pertama</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.map((proj) => {
              const totalClips = proj.videos.reduce(
                (sum, v) => sum + v.clips.length,
                0
              );
              return (
                <div
                  key={proj.id}
                  onClick={() => {
                    setActiveProject(proj);
                    setActiveTab("timeline");
                  }}
                  className="rounded-xl bg-[#11141B] border border-white/8 hover:border-blue-500/40 p-5 flex flex-col justify-between gap-4 cursor-pointer transition-colors"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="w-9 h-9 rounded-lg bg-blue-600/15 text-blue-400 flex items-center justify-center shrink-0">
                        <Film className="w-4 h-4" />
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteProject(proj.id);
                        }}
                        title="Hapus proyek"
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <h3 className="text-base font-semibold text-zinc-100 truncate">
                      {proj.name}
                    </h3>
                  </div>

                  <div className="flex items-center justify-between text-xs text-zinc-400 font-mono tabular-nums pt-2 border-t border-white/6">
                    <span>
                      {proj.aspectRatio} · {totalClips} klip
                    </span>
                    <span>
                      {new Date(proj.updatedAt).toLocaleDateString("id-ID", {
                        day: "numeric",
                        month: "short",
                      })}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ======================== WORKSPACE VIEW ========================
  return (
    <div
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className="relative min-h-[calc(100vh-3.5rem)] -mx-2 md:-mx-4 flex flex-col border border-white/8 rounded-2xl bg-[#0B0D12] overflow-hidden"
    >
      {/* Drag-and-drop overlay */}
      {dragOverWorkspace && (
        <div className="fixed inset-0 z-50 bg-blue-950/70 backdrop-blur-xs flex items-center justify-center pointer-events-none">
          <div className="rounded-2xl bg-[#11141B] border-2 border-dashed border-blue-400 px-10 py-8 text-center space-y-2">
            <Upload className="w-8 h-8 text-blue-400 mx-auto" />
            <p className="text-base font-semibold text-zinc-100">
              Taruh file di mana saja
            </p>
            <p className="text-xs text-zinc-400">
              Gambar, audio, atau video akan langsung masuk ke Media proyek ini.
            </p>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <header className="px-4 py-3 border-b border-white/8 bg-[#0D1016] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={handleBackToList}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:bg-white/6 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Semua proyek</span>
          </button>

          <input
            type="text"
            value={activeProject.name}
            onChange={(e) =>
              updateProject((p) => ({ ...p, name: e.target.value }))
            }
            className="rounded-lg bg-[#090B0F] border border-white/10 px-3 py-1.5 text-sm font-semibold text-zinc-100 focus:outline-none focus:border-blue-500 min-w-[160px] max-w-[240px]"
          />

          <select
            value={activeProject.aspectRatio}
            onChange={(e) =>
              updateProject((p) => ({
                ...p,
                aspectRatio: e.target.value as AspectRatioOption,
              }))
            }
            className="rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs font-mono text-zinc-200 focus:outline-none focus:border-blue-500"
          >
            {ASPECT_OPTIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>

          {/* Multiple Videos inside the same project */}
          <div className="flex items-center gap-1">
            <select
              value={activeVideo.id}
              onChange={(e) =>
                updateProject((p) => ({ ...p, activeVideoId: e.target.value }))
              }
              className="rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs font-medium text-zinc-200 focus:outline-none focus:border-blue-500"
            >
              {activeProject.videos.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                const newVid = createEmptyVideo(
                  `Video ${activeProject.videos.length + 1}`
                );
                updateProject((p) => ({
                  ...p,
                  activeVideoId: newVid.id,
                  videos: [...p.videos, newVid],
                }));
              }}
              title="Tambah video baru di proyek ini"
              className="p-1.5 rounded-lg bg-white/6 text-zinc-200 hover:bg-white/12"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* 3 Workspace Tabs */}
        <div className="inline-flex p-1 rounded-xl bg-[#090B0F] border border-white/8">
          {(
            [
              { id: "timeline", label: "Timeline" },
              { id: "media", label: `Media (${activeProject.mediaAssets.length})` },
              { id: "context", label: "Konteks" },
            ] as Array<{ id: StudioTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === t.id
                  ? "bg-blue-600 text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Split: Canvas/Tab Content + Right Agent Chat */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        <div className="flex-1 min-w-0 p-4 overflow-y-auto space-y-4">
          {agentError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-rose-300">
                <span>{agentError}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {lastAgentTurnRef.current && (
                    <button
                      type="button"
                      disabled={agentSending}
                      onClick={() => {
                        const last = lastAgentTurnRef.current;
                        if (last) {
                          runAgentWithText(last.text, last.mode, false);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 disabled:opacity-50 whitespace-nowrap"
                    >
                      {agentSending ? "Mencoba..." : "Coba lagi"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setAgentError("");
                      setAgentErrorDetail("");
                    }}
                    className="text-rose-200 underline"
                  >
                    Tutup
                  </button>
                </div>
              </div>
              {agentErrorDetail && (
                <details className="text-xs text-rose-200/80">
                  <summary className="cursor-pointer select-none">Detail teknis</summary>
                  <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] bg-black/30 rounded p-2 overflow-x-auto">
                    {agentErrorDetail}
                  </pre>
                </details>
              )}
            </div>
          )}

          {activeTab === "timeline" && (
            <TimelineTab
              project={activeProject}
              video={activeVideo}
              externalExportTrigger={externalExportTrigger}
              onUpdateVideo={updateActiveVideo}
              onAddMediaAsset={(asset) =>
                updateProject((p) => ({
                  ...p,
                  mediaAssets: [...p.mediaAssets, asset],
                }))
              }
            />
          )}

          {activeTab === "media" && (
            <MediaTab
              assets={activeProject.mediaAssets}
              aspectRatio={activeProject.aspectRatio}
              directorStyleId={activeProject.context.directorStyleId}
              onAddAssets={(newAssets) =>
                updateProject((p) => ({
                  ...p,
                  mediaAssets: [...p.mediaAssets, ...newAssets],
                }))
              }
              onRemoveAsset={(assetId) =>
                updateProject((p) => ({
                  ...p,
                  mediaAssets: p.mediaAssets.filter((a) => a.id !== assetId),
                  videos: p.videos.map((v) => ({
                    ...v,
                    clips: recomputeVidSequentialStarts(
                      v.clips.filter((c) => c.mediaAssetId !== assetId)
                    ),
                  })),
                }))
              }
              onAddToTimeline={handleAddMediaAssetToTimeline}
            />
          )}

          {activeTab === "context" && (
            <ContextTab
              notes={activeProject.context.notes}
              directorStyleId={activeProject.context.directorStyleId}
              onChangeNotes={(notes) =>
                updateProject((p) => ({
                  ...p,
                  context: { ...p.context, notes },
                }))
              }
              onChangeDirectorStyle={(directorStyleId) =>
                updateProject((p) => ({
                  ...p,
                  context: { ...p.context, directorStyleId },
                }))
              }
            />
          )}
        </div>

        <AgentChatPanel
          mode={activeVideo.mode}
          messages={activeVideo.chatMessages}
          assets={activeProject.mediaAssets}
          sending={agentSending}
          expanded={chatExpanded}
          onToggleExpand={() => setChatExpanded((v) => !v)}
          onChangeMode={(mode) => updateActiveVideo((v) => ({ ...v, mode }))}
          onSendMessage={(text) => runAgentWithText(text)}
          onApprovePlan={handleApprovePlan}
          onAttachFiles={async (files) => {
            await handleFilesDroppedOrAttached(files);
            const names = files.map((f) => `@${f.name}`).join(", ");
            const attachNote: MediaChatMessage = {
              id: `msg_${crypto.randomUUID()}`,
              role: "assistant",
              text: `${files.length} file dilampirkan ke Media proyek (${names}). Anda bisa langsung menyebutnya di chat.`,
              createdAt: Date.now(),
            };
            updateActiveVideo((v) => ({
              ...v,
              chatMessages: [...v.chatMessages, attachNote],
            }));
          }}
        />
      </div>
    </div>
  );
}
