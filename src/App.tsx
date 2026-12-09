/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from "react";
import { Menu, X } from "lucide-react";
import { AppRoute, Sidebar } from "./components/Sidebar";
import { StudioErrorBoundary } from "./components/StudioErrorBoundary";
import { StoryStudioPage } from "./pages/StoryStudioPage";
import { NarratedVideoPage } from "./pages/NarratedVideoPage";
import { StoryboardPage } from "./pages/StoryboardPage";
import { ComicPage } from "./pages/ComicPage";
import { SeriesPage } from "./pages/SeriesPage";
import { MediaStudioPage } from "./pages/MediaStudioPage";
import { LibraryPage } from "./pages/LibraryPage";
import { SettingsPage } from "./pages/SettingsPage";
import { getProject, saveProject, ToolKind } from "./lib/store";
import {
  BridgeMediaPayload,
  createMediaStudioProjectFromBridge,
} from "./lib/mediaStudioUtils";

export default function App() {
  const [route, setRoute] = useState<AppRoute>("story-studio");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingMediaProjectId, setPendingMediaProjectId] = useState<string | null>(
    null
  );
  const [pendingSeriesProjectId, setPendingSeriesProjectId] = useState<string | null>(
    null
  );

  const navigate = (next: AppRoute) => {
    setRoute(next);
    setMobileMenuOpen(false);
  };

  const handleSendToMediaStudio = async (payload: BridgeMediaPayload) => {
    const newProjId = await createMediaStudioProjectFromBridge(payload);
    setPendingMediaProjectId(newProjId);
    navigate("media-studio");
  };

  const handleOpenProject = async (tool: ToolKind, projectId: string) => {
    if (tool === "media-studio") {
      setPendingMediaProjectId(projectId);
      navigate("media-studio");
      return;
    }
    if (tool === "series") {
      setPendingSeriesProjectId(projectId);
      navigate("series");
      return;
    }
    const existing = await getProject(projectId).catch(() => null);
    if (existing) {
      await saveProject(existing).catch(() => {});
    }
    navigate(tool as AppRoute);
  };

  return (
    <div className="min-h-screen bg-[#090B0F] text-zinc-100 flex flex-col md:flex-row">
      {/* Mobile top bar */}
      <div className="md:hidden flex items-center justify-between px-4 py-3 border-b border-white/8 bg-[#0D1016]">
        <span className="font-display text-lg font-semibold text-zinc-50">
          MotionKu
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          className="p-2 rounded-lg text-zinc-300 hover:bg-white/6 focus:outline-none focus:ring-2 focus:ring-blue-400"
          aria-label="Buka menu navigasi"
        >
          {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Desktop sidebar */}
      <div className="hidden md:block">
        <Sidebar currentRoute={route} onNavigate={navigate} />
      </div>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/70"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div className="w-64 h-full" onClick={(e) => e.stopPropagation()}>
            <Sidebar currentRoute={route} onNavigate={navigate} />
          </div>
        </div>
      )}

      <main className="flex-1 min-w-0 px-5 py-6 md:px-10 md:py-8">
        <StudioErrorBoundary routeKey={route}>
          {route === "story-studio" && (
            <StoryStudioPage
              onNavigate={navigate}
              onOpenProject={handleOpenProject}
            />
          )}
          {route === "narrated-video" && (
            <NarratedVideoPage onSendToMediaStudio={handleSendToMediaStudio} />
          )}
          {route === "storyboard" && (
            <StoryboardPage onSendToMediaStudio={handleSendToMediaStudio} />
          )}
          {route === "comic" && (
            <ComicPage onSendToMediaStudio={handleSendToMediaStudio} />
          )}
          {route === "series" && (
            <SeriesPage
              initialProjectId={pendingSeriesProjectId}
              onConsumeInitialProject={() => setPendingSeriesProjectId(null)}
              onSendToMediaStudio={handleSendToMediaStudio}
            />
          )}
          {route === "media-studio" && (
            <MediaStudioPage
              initialProjectId={pendingMediaProjectId}
              onConsumeInitialProject={() => setPendingMediaProjectId(null)}
            />
          )}
          {route === "pustaka" && (
            <LibraryPage onSendToMediaStudio={handleSendToMediaStudio} />
          )}
          {route === "pengaturan" && <SettingsPage />}
        </StudioErrorBoundary>
      </main>
    </div>
  );
}
