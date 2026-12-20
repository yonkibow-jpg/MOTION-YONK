import { ChangeEvent, PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { StepHeader } from "../components/shared/StepHeader";
import { ScriptUploadButton } from "../components/shared/ScriptUploadButton";
import { StylePicker } from "../components/shared/StylePicker";
import { ProgressList } from "../components/shared/ProgressList";
import { ConfirmCost } from "../components/shared/ConfirmCost";
import { BlobImage } from "../components/shared/BlobMedia";
import {
  AgentPlanSummaryCard,
  PromptPreviewPanel,
} from "../components/shared/AgentInspector";
import {
  DEFAULT_LANGUAGE,
  normalizeLanguageOption,
  SUPPORTED_LANGUAGES,
} from "../config/languages";
import { COMIC_STYLES } from "../config/styles";
import { generateImage, getErrorAgentId, getErrorDetail, isDeepInfraError, ReferenceImageInput } from "../lib/ai";
import { AgentId } from "../config/agentModels";
import { DEEPINFRA_MISSING_KEY_MESSAGE } from "../config/deepinfra";
import { useImageProviderStatus } from "../lib/imageProvider";
import { DeepInfraMissingKeyNotice } from "../components/shared/DeepInfraFallbackBanner";
import {
  AgentCriticReport,
  AgentStoryBible,
  AgentTempo,
  ConsistencyGuardAgent,
  CostGuardAgent,
  PromptEngineerAgent,
  QualityCriticAgent,
  loadSharedStoryBible,
  pickExpectedCharacterTraits,
  runComicAgentsPlan,
  saveSharedStoryBible,
} from "../lib/agents";
import {
  checkSessionCostLimit,
  CostEstimate,
  estimateComicCost,
  estimateTextPlanCost,
  SessionCostLimitCheck,
} from "../lib/cost";
import { BridgeMediaPayload } from "../lib/mediaStudioUtils";
import { QueueItemState, QueueTask, runQueue } from "../lib/queue";
import { calculateCostScore, formatCostScore } from "../lib/usage";
import {
  addToLibrary,
  getAsset,
  getLatestProjectByTool,
  saveAssetBlob,
  saveProject,
} from "../lib/store";
import {
  BubbleType,
  canvasToPngBlob,
  COMIC_LAYOUTS,
  ComicBubble,
  ComicFormat,
  ComicPageData,
  ComicPanel,
  ensureComicFontsLoaded,
  exportComicCbz,
  exportStandardComicPdf,
  exportWebtoonSlicedPdf,
  getLayoutById,
  getOrderedPanelIndices,
  getStandardPagePixelSize,
  LayoutTemplateId,
  ReadingDirection,
  renderStandardComicPageCanvas,
  renderWebtoonTallCanvas,
} from "../lib/comicRenderer";

interface CharacterEntry {
  id: string;
  name: string;
  face: string;
  hair: string;
  age: string;
  outfit: string;
  signatureColors: string;
  sheetAssetId?: string;
}

interface ComicProjectState {
  id: string;
  step: 1 | 2;
  tab: "idea" | "script";
  ideaOrScript: string;
  styleId: string;
  format: ComicFormat;
  pageCount: number;
  highQuality?: boolean;
  language: string;
  visualDirection?: string;
  useSharedBible?: boolean;
  readingDirection: ReadingDirection;
  title: string;
  location: string;
  lighting: string;
  characters: CharacterEntry[];
  pages: ComicPageData[];
  criticReport?: AgentCriticReport | null;
  savedLibrarySignature?: string;
}

function computeComicSignature(s: ComicProjectState): string {
  return JSON.stringify({
    title: s.title,
    styleId: s.styleId,
    format: s.format,
    readingDirection: s.readingDirection,
    pages: s.pages.map((pg) => ({
      layoutId: pg.layoutId,
      panels: pg.panels.map((pn) => ({
        img: pn.imageAssetId || "",
        bubbles: pn.bubbles,
      })),
    })),
  });
}

const COMIC_PAGE_OPTIONS = [1, 2, 4, 6, 8, 12, 16, 24] as const;

function normalizeComicPageCount(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 8;
  let closest: number = COMIC_PAGE_OPTIONS[0];
  let bestDiff = Math.abs(n - closest);
  for (const opt of COMIC_PAGE_OPTIONS) {
    const diff = Math.abs(n - opt);
    if (diff < bestDiff) {
      bestDiff = diff;
      closest = opt;
    }
  }
  return closest;
}

function normalizeComicFormat(raw: unknown): ComicFormat {
  if (raw === "2:3" || raw === "3:4" || raw === "9:16" || raw === "1:1") {
    return raw;
  }
  if (raw === "A5") return "3:4";
  return "2:3";
}

function normalizeComicStyleId(raw?: string): string {
  return COMIC_STYLES.some((s) => s.id === raw) ? (raw as string) : COMIC_STYLES[0].id;
}

function createDefaultComic(): ComicProjectState {
  return {
    id: `cm_${crypto.randomUUID()}`,
    step: 1,
    tab: "idea",
    ideaOrScript: "",
    styleId: COMIC_STYLES[0].id,
    format: "2:3",
    pageCount: 8,
    highQuality: true,
    language: DEFAULT_LANGUAGE,
    visualDirection: "",
    useSharedBible: true,
    readingDirection: "rtl",
    title: "Bab 1: Komik Baru",
    location: "",
    lighting: "",
    characters: [],
    pages: [],
    criticReport: null,
  };
}

interface ComicPageProps {
  onBackToHub?: () => void;
  onSendToMediaStudio?: (payload: BridgeMediaPayload) => Promise<void>;
}

export function ComicPage({ onBackToHub, onSendToMediaStudio }: ComicPageProps) {
  const [state, setState] = useState<ComicProjectState>(createDefaultComic);
  const [hydrated, setHydrated] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const [uploadError, setUploadError] = useState("");
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState("");
  const [planErrorDetail, setPlanErrorDetail] = useState("");
  const [planErrorAgentId, setPlanErrorAgentId] = useState<AgentId | null>(null);
  const [fallbackModelNotice, setFallbackModelNotice] = useState("");

  const [activePageIdx, setActivePageIdx] = useState(0);
  const [selectedBubbleRef, setSelectedBubbleRef] = useState<{
    pageId: string;
    panelId: string;
    bubbleId: string;
  } | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingEstimate, setPendingEstimate] = useState<CostEstimate | null>(null);
  const [pendingLimitCheck, setPendingLimitCheck] = useState<SessionCostLimitCheck | null>(null);
  const [pendingOnlyMissing, setPendingOnlyMissing] = useState(true);
  const imageProviderStatus = useImageProviderStatus();
  const [queueItems, setQueueItems] = useState<QueueItemState[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [genError, setGenError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const [regeneratingCharId, setRegeneratingCharId] = useState<string | null>(null);
  const [regeneratingPanelId, setRegeneratingPanelId] = useState<string | null>(null);
  const [regeneratingPageId, setRegeneratingPageId] = useState<string | null>(null);

  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState("");
  const [missingFonts, setMissingFonts] = useState<string[]>([]);
  const [sharedSyncedNotice, setSharedSyncedNotice] = useState("");
  const [sharedBibleRev, setSharedBibleRev] = useState(0);
  const [pendingPlaceholderExport, setPendingPlaceholderExport] = useState<{
    type: "pdf" | "cbz" | "png" | "library";
    missing: number;
    total: number;
  } | null>(null);

  // Dragging bubble / resize / tail pointer
  const dragRef = useRef<{
    mode: "move" | "resize" | "tail";
    pageId: string;
    panelId: string;
    bubbleId: string;
    startClientX: number;
    startClientY: number;
    panelW: number;
    panelH: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origTailX: number;
    origTailY: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const saved = await getLatestProjectByTool<ComicProjectState>("comic");
      if (!active) return;
      if (saved?.data) {
        setState({
          ...saved.data,
          styleId: normalizeComicStyleId(saved.data.styleId),
          format: normalizeComicFormat(saved.data.format),
          pageCount: normalizeComicPageCount(saved.data.pageCount),
          language: normalizeLanguageOption(saved.data.language),
          visualDirection: saved.data.visualDirection ?? "",
          useSharedBible: saved.data.useSharedBible ?? true,
          criticReport: saved.data.criticReport ?? null,
        });
      }
      setHydrated(true);
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (state.step !== 2) return;
    let active = true;
    ensureComicFontsLoaded()
      .then((res) => {
        if (active) setMissingFonts(res.missingFonts);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [state.step]);

  useEffect(() => {
    if (!hydrated) return;
    const timer = setTimeout(() => {
      saveProject({
        id: state.id,
        tool: "comic",
        title: state.title || "Komik",
        updatedAt: Date.now(),
        data: state,
      }).catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [state, hydrated]);

  const selectedStyle =
    COMIC_STYLES.find((s) => s.id === state.styleId) ?? COMIC_STYLES[0];
  const isWebtoon = state.styleId === "webtoon";

  const handleStyleChange = (styleId: string) => {
    const defaultDir: ReadingDirection =
      styleId === "manga-bw" || styleId === "manga-color" ? "rtl" : "ltr";
    setState((p) => ({
      ...p,
      styleId,
      readingDirection: defaultDir,
    }));
  };

  const handleResetProject = async () => {
    abortRef.current?.abort();
    const fresh = createDefaultComic();
    setQueueItems([]);
    setUploadError("");
    setPlanError("");
    setPlanErrorDetail("");
    setPlanErrorAgentId(null);
    setFallbackModelNotice("");
    setGenError("");
    setActivePageIdx(0);
    setSelectedBubbleRef(null);
    setState(fresh);
    await saveProject({
      id: fresh.id,
      tool: "comic",
      title: fresh.title,
      updatedAt: Date.now(),
      data: fresh,
    }).catch(() => {});
  };

  const handleWriteChapter = async () => {
    if (!state.ideaOrScript.trim()) {
      setPlanError(
        state.tab === "idea"
          ? "Masukkan ide cerita komik terlebih dahulu."
          : "Tempel atau unggah naskah komik terlebih dahulu."
      );
      return;
    }

    setPlanError("");
    setPlanErrorDetail("");
    setPlanErrorAgentId(null);
    setFallbackModelNotice("");
    setSharedSyncedNotice("");
    setPlanning(true);

    try {
      const layoutDescriptions = COMIC_LAYOUTS.map(
        (l) => `${l.id} (${l.panelCount} panel)`
      ).join(", ");
      const layoutCounts = Object.fromEntries(
        COMIC_LAYOUTS.map((l) => [l.id, l.panelCount])
      );
      const sharedBible =
        state.useSharedBible !== false ? loadSharedStoryBible() : null;

      const plan = await runComicAgentsPlan({
        tab: state.tab,
        ideaOrScript: state.ideaOrScript,
        pageCount: state.pageCount,
        styleName: selectedStyle.name,
        styleSentence: selectedStyle.styleSentence,
        format: state.format,
        language: state.language,
        visualDirection: state.visualDirection,
        layoutDescriptions,
        layoutCounts,
        fallbackLayoutId: COMIC_LAYOUTS[0].id,
        sharedBible,
        onFallbackModelUsed: ({ modelUsed }) => {
          setFallbackModelNotice(`Memakai model cadangan: ${modelUsed}`);
        },
      });

      const characters: CharacterEntry[] = plan.bible.characters.map((c) => ({
        id: c.id || `ch_${crypto.randomUUID()}`,
        name: c.name,
        face: c.face,
        hair: c.hair,
        age: c.age,
        outfit: c.outfit,
        signatureColors: c.signatureColors,
      }));

      const pages: ComicPageData[] = plan.pages.map((pg) => {
        const layout = getLayoutById(pg.layoutId);
        const panels: ComicPanel[] = Array.from({ length: layout.panelCount }).map(
          (_, pIdx) => {
            const rawPanel = pg.panels[pIdx];
            const bubbles: ComicBubble[] = [];

            (rawPanel?.dialogs ?? []).slice(0, 3).forEach((dlg, dIdx) => {
              const normType: BubbleType =
                dlg.type === "thought"
                  ? "thought"
                  : dlg.type === "narration"
                  ? "narration"
                  : "speech";
              const x = normType === "narration" ? 5 : dIdx % 2 === 0 ? 6 : 48;
              const y = 6 + dIdx * 26;
              bubbles.push({
                id: `bb_${crypto.randomUUID()}`,
                type: normType,
                speaker: dlg.speaker || "",
                text: dlg.text || "",
                x,
                y: Math.min(68, y),
                w: normType === "narration" ? 88 : 44,
                h: 22,
                tailX: Math.min(90, x + 22),
                tailY: Math.min(94, y + 32),
              });
            });

            if (rawPanel?.sfxText?.trim()) {
              bubbles.push({
                id: `bb_${crypto.randomUUID()}`,
                type: "sfx",
                speaker: "",
                text: rawPanel.sfxText.trim(),
                x: 54,
                y: 66,
                w: 38,
                h: 22,
                tailX: 70,
                tailY: 75,
              });
            }

            return {
              id: `pn_${crypto.randomUUID()}`,
              imagePrompt: rawPanel?.imagePrompt ?? "",
              cameraAngle: rawPanel?.cameraAngle || "Medium shot",
              tempo: rawPanel?.tempo ?? "sedang",
              poseAndExpression: rawPanel?.poseAndExpression || "",
              bubbles,
            };
          }
        );

        return {
          id: `pg_${crypto.randomUUID()}`,
          layoutId: layout.id,
          panels,
        };
      });

      if (!pages.length) {
        throw new Error("AI tidak menghasilkan halaman komik. Coba jelaskan cerita lebih detail.");
      }

      setActivePageIdx(0);
      setSelectedBubbleRef(null);
      setQueueItems([]);
      setState((prev) => ({
        ...prev,
        step: 2,
        title: plan.title || "Bab 1",
        location: plan.bible.location || "",
        lighting: plan.bible.lighting || "",
        characters,
        pages,
        criticReport: plan.criticReport,
      }));
    } catch (err) {
      setPlanError(
        err instanceof Error ? err.message : "Gagal menyusun bab komik."
      );
      setPlanErrorDetail(getErrorDetail(err));
      setPlanErrorAgentId(isDeepInfraError(err) ? getErrorAgentId(err) ?? "penulis_cerita" : null);
    } finally {
      setPlanning(false);
    }
  };

  const isHighQuality = state.highQuality !== false;

  const buildComicBibleFromState = (chars: CharacterEntry[] = state.characters): AgentStoryBible => ({
    title: state.title.trim() || "Komik",
    location: state.location.trim(),
    lighting: state.lighting.trim(),
    characters: chars.map((c) => ({
      id: c.id,
      name: c.name,
      face: c.face,
      hair: c.hair,
      age: c.age,
      outfit: c.outfit,
      signatureColors: c.signatureColors,
    })),
    sourceTool: "comic",
    updatedAt: Date.now(),
  });

  const buildPanelPromptBundle = (
    panel: ComicPanel,
    aspectRatio: string,
    chars: CharacterEntry[] = state.characters,
    options?: { forceRebuild?: boolean }
  ) => {
    const bible = buildComicBibleFromState(chars);
    const bubbleTexts = panel.bubbles
      .filter((b) => b.type !== "sfx")
      .map((b) => `${b.speaker} ${b.text}`);
    const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
      panel.imagePrompt,
      panel.poseAndExpression,
      ...bubbleTexts,
    ]);
    return PromptEngineerAgent.buildBundle({
      mode: "comic-panel",
      subjectAndAction: panel.imagePrompt,
      compositionOrCamera: panel.cameraAngle,
      tempo: panel.tempo ?? "sedang",
      poseAndExpression: panel.poseAndExpression,
      styleSentence: selectedStyle.styleSentence,
      aspectRatio,
      visualDirection: state.visualDirection,
      bible,
      projectLighting: state.lighting,
      focusCharacterNames: relevantChars,
      dialogueForVideo: panel.bubbles
        .filter((b) => b.type !== "sfx")
        .map((b) => b.text)
        .join(" "),
      language: state.language,
      customImagePrompt: options?.forceRebuild ? undefined : panel.customImagePrompt,
    });
  };

  const evaluateComicCritic = (snap: ComicProjectState = state): AgentCriticReport => {
    const style = COMIC_STYLES.find((s) => s.id === snap.styleId) ?? COMIC_STYLES[0];
    const bible = buildComicBibleFromState(snap.characters);
    const isWeb = snap.styleId === "webtoon";
    const items = snap.pages.flatMap((pg, pgIdx) => {
      const layout = getLayoutById(pg.layoutId);
      const order = getOrderedPanelIndices(layout, snap.readingDirection);
      return pg.panels.map((pn, slotIdx) => {
        const rect = layout.rects[order[slotIdx] ?? slotIdx] ?? layout.rects[0];
        const ratio = isWeb ? "4:3" : rect.aspectRatio;
        const bundle = buildPanelPromptBundle(pn, ratio, snap.characters);
        const speechBubbles = pn.bubbles.filter((b) => b.type !== "sfx");
        const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
          pn.imagePrompt,
          pn.poseAndExpression,
          ...speechBubbles.map((b) => `${b.speaker} ${b.text}`),
        ]);
        return {
          label: `Hal ${pgIdx + 1} · Panel ${slotIdx + 1}`,
          scenePrompt: pn.imagePrompt,
          imagePrompt: bundle.imagePrompt,
          styleSentence: style.styleSentence,
          aspectRatio: ratio,
          requireNoTextRule: true,
          expectedCharacterNames: relevantChars,
          expectedCharacterTraits: pickExpectedCharacterTraits(bible, relevantChars),
          dialogs: speechBubbles.map((b) => b.text),
          maxDialogWords: 12,
        };
      });
    });
    return QualityCriticAgent.evaluatePlan({
      items,
      priorReport: snap.criticReport,
    });
  };

  const generateCharacterSheet = async (
    char: CharacterEntry,
    signal?: AbortSignal
  ): Promise<string> => {
    const bundle = PromptEngineerAgent.buildBundle({
      mode: "character-sheet",
      subjectAndAction: `${char.name}, face: ${char.face}, hair: ${char.hair}, age: ${char.age}, outfit: ${char.outfit}, signature colors: ${char.signatureColors}`,
      styleSentence: selectedStyle.styleSentence,
      aspectRatio: "16:9",
      visualDirection: state.visualDirection,
      bible: buildComicBibleFromState(),
      projectLighting: state.lighting,
      focusCharacterNames: [char.name],
    });
    const { blob } = await generateImage({
      prompt: bundle.imagePrompt,
      aspectRatio: "16:9",
      highQuality: isHighQuality,
      signal,
    });
    return saveAssetBlob(blob, "image");
  };

  const generatePanelArtwork = async (
    panel: ComicPanel,
    aspectRatio: "1:1" | "3:4" | "4:3" | "16:9" | "9:16",
    chars: CharacterEntry[],
    signal?: AbortSignal
  ): Promise<string> => {
    const refs: ReferenceImageInput[] = [];
    for (const ch of chars) {
      if (ch.sheetAssetId) {
        const asset = await getAsset(ch.sheetAssetId);
        if (asset?.blob) {
          refs.push({ blob: asset.blob, label: `Character sheet for ${ch.name}` });
        }
      }
    }

    const bundle = buildPanelPromptBundle(panel, aspectRatio, chars, { forceRebuild: true });

    const { blob } = await generateImage({
      prompt: bundle.imagePrompt,
      aspectRatio,
      referenceImages: refs,
      highQuality: isHighQuality,
      signal,
    });
    return saveAssetBlob(blob, "image");
  };

  const countMissingOrTotal = () => {
    const missingChars = state.characters.filter((c) => !c.sheetAssetId).length;
    const totalPages = state.pages.length;
    const pagesWithMissing = state.pages.filter((pg) =>
      pg.panels.some((pn) => !pn.imageAssetId)
    ).length;
    const totalPanels = state.pages.reduce((acc, p) => acc + p.panels.length, 0);
    const missingPanels = state.pages.reduce(
      (acc, p) => acc + p.panels.filter((pn) => !pn.imageAssetId).length,
      0
    );
    const hasAnyMissing = missingChars > 0 || missingPanels > 0;
    return {
      chars: hasAnyMissing ? missingChars : state.characters.length,
      pages: hasAnyMissing ? pagesWithMissing : totalPages,
      panels: hasAnyMissing ? missingPanels : totalPanels,
      onlyMissing: hasAnyMissing,
    };
  };

  const handleRequestGenerateAll = async () => {
    if (imageProviderStatus.missingDeepInfraKey) {
      setGenError(DEEPINFRA_MISSING_KEY_MESSAGE);
      return;
    }
    const criticCheck = evaluateComicCritic();
    if (!criticCheck.passed) {
      setGenError(
        `Ditolak Kritikus: ${criticCheck.issues[0] || criticCheck.summary}`
      );
      return;
    }
    const { chars, pages, panels, onlyMissing } = countMissingOrTotal();
    const est = estimateComicCost(chars, pages, panels, isHighQuality);
    const limitCheck = await checkSessionCostLimit(est.score);
    setPendingEstimate(est);
    setPendingLimitCheck(limitCheck);
    setPendingOnlyMissing(onlyMissing);
    if (est.requiresConfirmation || limitCheck.exceeded) {
      setConfirmOpen(true);
    } else {
      executeGenerateAll(onlyMissing);
    }
  };

  const executeGenerateAll = async (
    onlyMissing = true,
    retryTaskIds?: Set<string>
  ) => {
    setConfirmOpen(false);
    setGenError("");
    const controller = new AbortController();
    abortRef.current = controller;
    setIsGenerating(true);

    const workingChars = state.characters.map((c) => ({ ...c }));

    const charTasks: QueueTask<void>[] = [];
    for (const ch of workingChars) {
      const taskId = `char:${ch.id}`;
      const runIt = retryTaskIds ? retryTaskIds.has(taskId) : !onlyMissing || !ch.sheetAssetId;
      if (runIt) {
        charTasks.push({
          id: taskId,
          label: `Lembar karakter: ${ch.name}`,
          taskKind: "image",
          noRetryOn429: true,
          run: async (sig) => {
            const assetId = await generateCharacterSheet(ch, sig);
            ch.sheetAssetId = assetId;
            setState((p) => ({
              ...p,
              characters: p.characters.map((item) =>
                item.id === ch.id ? { ...item, sheetAssetId: assetId } : item
              ),
            }));
          },
        });
      }
    }

    const panelTasks: QueueTask<void>[] = [];
    for (let pgIdx = 0; pgIdx < state.pages.length; pgIdx++) {
      const pg = state.pages[pgIdx];
      const layout = getLayoutById(pg.layoutId);
      const order = getOrderedPanelIndices(layout, state.readingDirection);

      for (let slotIdx = 0; slotIdx < pg.panels.length; slotIdx++) {
        const pn = pg.panels[slotIdx];
        const taskId = `panel:${pg.id}:${pn.id}`;
        const runIt = retryTaskIds ? retryTaskIds.has(taskId) : !onlyMissing || !pn.imageAssetId;
        if (runIt) {
          const rect = layout.rects[order[slotIdx] ?? slotIdx] ?? layout.rects[0];
          const panelRatio = isWebtoon ? "4:3" : rect.aspectRatio;
          panelTasks.push({
            id: taskId,
            label: `Halaman ${pgIdx + 1} · Panel ${slotIdx + 1}`,
            taskKind: "image",
            noRetryOn429: true,
            run: async (sig) => {
              const assetId = await generatePanelArtwork(
                pn,
                panelRatio,
                workingChars,
                sig
              );
              setState((p) => ({
                ...p,
                pages: p.pages.map((page) =>
                  page.id === pg.id
                    ? {
                        ...page,
                        panels: page.panels.map((item) =>
                          item.id === pn.id ? { ...item, imageAssetId: assetId } : item
                        ),
                      }
                    : page
                ),
              }));
            },
          });
        }
      }
    }

    const combinedStates: QueueItemState[] = [
      ...charTasks.map((t) => ({ id: t.id, label: t.label, status: "waiting" as const, attempt: 0 })),
      ...panelTasks.map((t) => ({ id: t.id, label: t.label, status: "waiting" as const, attempt: 0 })),
    ];
    if (combinedStates.length > 0) {
      setQueueItems(combinedStates.map((s) => ({ ...s })));
    }
    const mergePhaseStates = (phaseItems: QueueItemState[]) => {
      const byId = new Map(phaseItems.map((it) => [it.id, it]));
      for (let idx = 0; idx < combinedStates.length; idx++) {
        const updated = byId.get(combinedStates[idx].id);
        if (updated) combinedStates[idx] = { ...updated };
      }
      setQueueItems(combinedStates.map((s) => ({ ...s })));
    };

    try {
      if (charTasks.length > 0) {
        const res1 = await runQueue(charTasks, {
          concurrency: 2,
          maxRetries: 3,
          stopOnQuota: true,
          signal: controller.signal,
          onStateChange: mergePhaseStates,
        });
        if (res1.cancelled) {
          for (const s of combinedStates) {
            if (s.status === "waiting" || s.status === "running") s.status = "cancelled";
          }
          setQueueItems(combinedStates.map((s) => ({ ...s })));
          setGenError("Pembuatan karakter dibatalkan.");
          return;
        }
        if (res1.quotaStopped) {
          for (const s of combinedStates) {
            if (s.status === "waiting") {
              s.status = "cancelled";
              s.error = "Dihentikan otomatis: kuota gambar habis.";
            }
          }
          setQueueItems(combinedStates.map((s) => ({ ...s })));
          setGenError(
            res1.quotaMessage || CostGuardAgent.friendlyQuotaStopMessage("image")
          );
          return;
        }
        if (res1.errors.size > 0) {
          setGenError("Sebagian karakter gagal dibuat. Klik coba lagi.");
          return;
        }
      }

      if (panelTasks.length > 0) {
        const res2 = await runQueue(panelTasks, {
          concurrency: 2,
          maxRetries: 3,
          stopOnQuota: true,
          signal: controller.signal,
          onStateChange: mergePhaseStates,
        });
        if (res2.cancelled) {
          setGenError("Pembuatan panel dibatalkan.");
        } else if (res2.quotaStopped) {
          setGenError(
            res2.quotaMessage || CostGuardAgent.friendlyQuotaStopMessage("image")
          );
        } else if (res2.errors.size > 0) {
          setGenError(
            `${res2.errors.size} panel gagal dibuat. Klik Coba lagi.`
          );
        }
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRegenerateChar = async (charId: string) => {
    const ch = state.characters.find((c) => c.id === charId);
    if (!ch) return;
    setRegeneratingCharId(charId);
    setGenError("");
    try {
      const assetId = await generateCharacterSheet(ch);
      setState((p) => ({
        ...p,
        characters: p.characters.map((c) =>
          c.id === charId ? { ...c, sheetAssetId: assetId } : c
        ),
      }));
    } catch (err) {
      setGenError(
        CostGuardAgent.isQuotaExhaustedError(err)
          ? CostGuardAgent.friendlyQuotaStopMessage("image")
          : err instanceof Error
          ? err.message
          : "Gagal membuat ulang karakter."
      );
    } finally {
      setRegeneratingCharId(null);
    }
  };

  const handleReplaceCharImage = async (
    charId: string,
    e: ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const assetId = await saveAssetBlob(file, "image");
    setState((p) => ({
      ...p,
      characters: p.characters.map((c) =>
        c.id === charId ? { ...c, sheetAssetId: assetId } : c
      ),
    }));
    e.target.value = "";
  };

  const handleRegeneratePanel = async (pageId: string, panelId: string) => {
    const pg = state.pages.find((p) => p.id === pageId);
    if (!pg) return;
    const slotIdx = pg.panels.findIndex((pn) => pn.id === panelId);
    if (slotIdx < 0) return;
    const layout = getLayoutById(pg.layoutId);
    const order = getOrderedPanelIndices(layout, state.readingDirection);
    const rect = layout.rects[order[slotIdx] ?? slotIdx] ?? layout.rects[0];
    const ratio = isWebtoon ? "4:3" : rect.aspectRatio;
    const targetPanel = pg.panels[slotIdx];
    const bundle = buildPanelPromptBundle(targetPanel, ratio, state.characters, { forceRebuild: true });
    const bible = buildComicBibleFromState();
    const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
      targetPanel.imagePrompt,
      targetPanel.poseAndExpression,
      ...targetPanel.bubbles.filter((b) => b.type !== "sfx").map((b) => `${b.speaker} ${b.text}`),
    ]);
    const panelCritic = QualityCriticAgent.evaluatePlan({
      items: [
        {
          label: `Panel #${slotIdx + 1}`,
          scenePrompt: targetPanel.imagePrompt,
          imagePrompt: bundle.imagePrompt,
          styleSentence: selectedStyle.styleSentence,
          aspectRatio: ratio,
          requireNoTextRule: true,
          expectedCharacterNames: relevantChars,
          expectedCharacterTraits: pickExpectedCharacterTraits(bible, relevantChars),
        },
      ],
    });
    if (!panelCritic.passed) {
      setGenError(
        `Ditolak Kritikus: ${panelCritic.issues[0] || panelCritic.summary}`
      );
      return;
    }

    setRegeneratingPanelId(panelId);
    setGenError("");
    try {
      const assetId = await generatePanelArtwork(
        targetPanel,
        ratio,
        state.characters
      );
      setState((p) => ({
        ...p,
        pages: p.pages.map((page) =>
          page.id === pageId
            ? {
                ...page,
                panels: page.panels.map((item) =>
                  item.id === panelId
                    ? { ...item, imageAssetId: assetId, customImagePrompt: undefined }
                    : item
                ),
              }
            : page
        ),
      }));
    } catch (err) {
      setGenError(
        CostGuardAgent.isQuotaExhaustedError(err)
          ? CostGuardAgent.friendlyQuotaStopMessage("image")
          : err instanceof Error
          ? err.message
          : "Gagal membuat ulang panel."
      );
    } finally {
      setRegeneratingPanelId(null);
    }
  };

  const handleRegeneratePage = async (pageId: string) => {
    const pg = state.pages.find((p) => p.id === pageId);
    if (!pg) return;
    const layout = getLayoutById(pg.layoutId);
    const order = getOrderedPanelIndices(layout, state.readingDirection);
    const bible = buildComicBibleFromState();
    const pageCritic = QualityCriticAgent.evaluatePlan({
      items: pg.panels.map((pn, slotIdx) => {
        const rect = layout.rects[order[slotIdx] ?? slotIdx] ?? layout.rects[0];
        const ratio = isWebtoon ? "4:3" : rect.aspectRatio;
        const bundle = buildPanelPromptBundle(pn, ratio, state.characters);
        const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
          pn.imagePrompt,
          pn.poseAndExpression,
          ...pn.bubbles
            .filter((b) => b.type !== "sfx")
            .map((b) => `${b.speaker} ${b.text}`),
        ]);
        return {
          label: `Panel #${slotIdx + 1}`,
          scenePrompt: pn.imagePrompt,
          imagePrompt: bundle.imagePrompt,
          styleSentence: selectedStyle.styleSentence,
          aspectRatio: ratio,
          requireNoTextRule: true,
          expectedCharacterNames: relevantChars,
          expectedCharacterTraits: pickExpectedCharacterTraits(bible, relevantChars),
        };
      }),
    });
    if (!pageCritic.passed) {
      setGenError(
        `Ditolak Kritikus: ${pageCritic.issues[0] || pageCritic.summary}`
      );
      return;
    }
    setRegeneratingPageId(pageId);
    const taskIds = new Set(pg.panels.map((pn) => `panel:${pg.id}:${pn.id}`));
    await executeGenerateAll(false, taskIds);
    setRegeneratingPageId(null);
  };

  const handleChangePageLayout = (pageId: string, newLayoutId: LayoutTemplateId) => {
    const nextLayout = getLayoutById(newLayoutId);
    setState((p) => ({
      ...p,
      pages: p.pages.map((pg) => {
        if (pg.id !== pageId) return pg;
        const nextPanels = [...pg.panels];
        while (nextPanels.length < nextLayout.panelCount) {
          nextPanels.push({
            id: `pn_${crypto.randomUUID()}`,
            imagePrompt: "Continuation shot in the same scene",
            cameraAngle: "Medium shot",
            bubbles: [],
          });
        }
        return {
          ...pg,
          layoutId: newLayoutId,
          panels: nextPanels.slice(0, nextLayout.panelCount),
        };
      }),
    }));
  };

  const updateBubble = (
    pageId: string,
    panelId: string,
    bubbleId: string,
    patch: Partial<ComicBubble>
  ) => {
    setState((p) => ({
      ...p,
      pages: p.pages.map((pg) =>
        pg.id !== pageId
          ? pg
          : {
              ...pg,
              panels: pg.panels.map((pn) =>
                pn.id !== panelId
                  ? pn
                  : {
                      ...pn,
                      bubbles: pn.bubbles.map((b) =>
                        b.id === bubbleId ? { ...b, ...patch } : b
                      ),
                    }
              ),
            }
      ),
    }));
  };

  const addBubbleToPanel = (
    pageId: string,
    panelId: string,
    type: BubbleType
  ) => {
    const newBubble: ComicBubble = {
      id: `bb_${crypto.randomUUID()}`,
      type,
      speaker: type === "sfx" || type === "narration" ? "" : "Tokoh",
      text:
        type === "sfx"
          ? "BAM!"
          : type === "narration"
          ? "Teks narasi..."
          : "Dialog baru...",
      x: 15,
      y: 12,
      w: type === "narration" ? 70 : 45,
      h: 22,
      tailX: 38,
      tailY: 46,
    };
    setState((p) => ({
      ...p,
      pages: p.pages.map((pg) =>
        pg.id !== pageId
          ? pg
          : {
              ...pg,
              panels: pg.panels.map((pn) =>
                pn.id !== panelId
                  ? pn
                  : { ...pn, bubbles: [...pn.bubbles, newBubble] }
              ),
            }
      ),
    }));
    setSelectedBubbleRef({ pageId, panelId, bubbleId: newBubble.id });
  };

  const deleteBubble = (pageId: string, panelId: string, bubbleId: string) => {
    setState((p) => ({
      ...p,
      pages: p.pages.map((pg) =>
        pg.id !== pageId
          ? pg
          : {
              ...pg,
              panels: pg.panels.map((pn) =>
                pn.id !== panelId
                  ? pn
                  : {
                      ...pn,
                      bubbles: pn.bubbles.filter((b) => b.id !== bubbleId),
                    }
              ),
            }
      ),
    }));
    if (selectedBubbleRef?.bubbleId === bubbleId) {
      setSelectedBubbleRef(null);
    }
  };

  // Pointer drag handlers for interactive lettering bubbles
  const handleBubblePointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    mode: "move" | "resize" | "tail",
    pageId: string,
    panelId: string,
    bubble: ComicBubble
  ) => {
    e.stopPropagation();
    const panelEl = (e.currentTarget as HTMLElement).closest("[data-comic-panel]") as HTMLElement | null;
    if (!panelEl) return;
    const rect = panelEl.getBoundingClientRect();
    setSelectedBubbleRef({ pageId, panelId, bubbleId: bubble.id });

    dragRef.current = {
      mode,
      pageId,
      panelId,
      bubbleId: bubble.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      panelW: rect.width,
      panelH: rect.height,
      origX: bubble.x,
      origY: bubble.y,
      origW: bubble.w,
      origH: bubble.h,
      origTailX: bubble.tailX,
      origTailY: bubble.tailY,
    };
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dxPct = ((e.clientX - d.startClientX) / d.panelW) * 100;
      const dyPct = ((e.clientY - d.startClientY) / d.panelH) * 100;

      if (d.mode === "move") {
        const nextX = Math.max(0, Math.min(100 - d.origW, d.origX + dxPct));
        const nextY = Math.max(0, Math.min(100 - d.origH, d.origY + dyPct));
        updateBubble(d.pageId, d.panelId, d.bubbleId, { x: nextX, y: nextY });
      } else if (d.mode === "resize") {
        const nextW = Math.max(18, Math.min(100 - d.origX, d.origW + dxPct));
        const nextH = Math.max(12, Math.min(100 - d.origY, d.origH + dyPct));
        updateBubble(d.pageId, d.panelId, d.bubbleId, { w: nextW, h: nextH });
      } else {
        const nextTailX = Math.max(2, Math.min(98, d.origTailX + dxPct));
        const nextTailY = Math.max(2, Math.min(98, d.origTailY + dyPct));
        updateBubble(d.pageId, d.panelId, d.bubbleId, {
          tailX: nextTailX,
          tailY: nextTailY,
        });
      }
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  const getBlobById = async (assetId: string) => {
    const a = await getAsset(assetId);
    return a?.blob ?? null;
  };

  const renderAllPageCanvases = async () => {
    const canvases: HTMLCanvasElement[] = [];
    for (const pg of state.pages) {
      const c = await renderStandardComicPageCanvas(
        pg,
        state.format,
        state.readingDirection,
        getBlobById
      );
      canvases.push(c);
    }
    return canvases;
  };

  const handleExportPng = async () => {
    setExporting("png");
    setExportError("");
    try {
      const fCheck = await ensureComicFontsLoaded();
      setMissingFonts(fCheck.missingFonts);
      if (isWebtoon) {
        const tall = await renderWebtoonTallCanvas(state.pages, getBlobById);
        const blob = await canvasToPngBlob(tall);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${state.title.toLowerCase().replace(/[^a-z0-9-_]+/gi, "-") || "webtoon"}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      } else {
        const pg = state.pages[activePageIdx];
        if (!pg) return;
        const c = await renderStandardComicPageCanvas(
          pg,
          state.format,
          state.readingDirection,
          getBlobById
        );
        const blob = await canvasToPngBlob(c);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `halaman-${activePageIdx + 1}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      }
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Gagal mengekspor PNG.");
    } finally {
      setExporting(null);
    }
  };

  const handleExportCbz = async () => {
    setExporting("cbz");
    setExportError("");
    try {
      const fCheck = await ensureComicFontsLoaded();
      setMissingFonts(fCheck.missingFonts);
      const canvases = await renderAllPageCanvases();
      await exportComicCbz(canvases, state.title);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Gagal mengekspor CBZ.");
    } finally {
      setExporting(null);
    }
  };

  const handleExportPdf = async () => {
    setExporting("pdf");
    setExportError("");
    try {
      const fCheck = await ensureComicFontsLoaded();
      setMissingFonts(fCheck.missingFonts);
      if (isWebtoon) {
        const tall = await renderWebtoonTallCanvas(state.pages, getBlobById);
        await exportWebtoonSlicedPdf(tall, state.title, 1800);
      } else {
        const canvases = await renderAllPageCanvases();
        await exportStandardComicPdf(canvases, state.format, state.title);
      }
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Gagal mengekspor PDF.");
    } finally {
      setExporting(null);
    }
  };

  const isSavedToLibrary = Boolean(
    state.savedLibrarySignature &&
      state.savedLibrarySignature === computeComicSignature(state)
  );

  const performSaveToLibrary = async () => {
    if (isSavedToLibrary) return;
    setExporting("library");
    setExportError("");
    try {
      const fCheck = await ensureComicFontsLoaded();
      setMissingFonts(fCheck.missingFonts);
      if (isWebtoon) {
        const tall = await renderWebtoonTallCanvas(state.pages, getBlobById);
        const blob = await canvasToPngBlob(tall);
        const assetId = await saveAssetBlob(blob, "image");
        await addToLibrary({
          title: `${state.title} (Webtoon)`,
          tool: "comic",
          kind: "image",
          assetId,
          aspectRatio: "800px",
        });
      } else {
        const canvases = await renderAllPageCanvases();
        for (let i = 0; i < canvases.length; i++) {
          const blob = await canvasToPngBlob(canvases[i]);
          const assetId = await saveAssetBlob(blob, "image");
          await addToLibrary({
            title: `${state.title} — Hal ${i + 1}`,
            tool: "comic",
            kind: "image",
            assetId,
            aspectRatio: state.format,
          });
        }
      }
      setState((p) => ({
        ...p,
        savedLibrarySignature: computeComicSignature(p),
      }));
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Gagal menyimpan ke Pustaka.");
    } finally {
      setExporting(null);
    }
  };

  const getMissingPanelsInScope = (type: "pdf" | "cbz" | "png" | "library") => {
    const pagesToCheck =
      type === "png" && !isWebtoon
        ? state.pages[activePageIdx]
          ? [state.pages[activePageIdx]]
          : []
        : state.pages;
    let total = 0;
    let missing = 0;
    for (const pg of pagesToCheck) {
      total += pg.panels.length;
      missing += pg.panels.filter((pn) => !pn.imageAssetId).length;
    }
    return { total, missing };
  };

  const executeExportType = (type: "pdf" | "cbz" | "png" | "library") => {
    if (type === "pdf") void handleExportPdf();
    else if (type === "cbz") void handleExportCbz();
    else if (type === "png") void handleExportPng();
    else void performSaveToLibrary();
  };

  const requestExportAction = (type: "pdf" | "cbz" | "png" | "library") => {
    if (type === "library" && isSavedToLibrary) return;
    const { total, missing } = getMissingPanelsInScope(type);
    if (missing > 0) {
      setPendingPlaceholderExport({ type, missing, total });
      return;
    }
    executeExportType(type);
  };

  const handleSendToMediaStudioClick = async () => {
    if (!onSendToMediaStudio) return;
    setExporting("media-studio");
    try {
      const canvases = await renderAllPageCanvases();
      const clips: Array<{ kind: "image"; blob: Blob; durationSec: number; name: string }> = [];
      for (let i = 0; i < canvases.length; i++) {
        const blob = await canvasToPngBlob(canvases[i]);
        clips.push({
          kind: "image",
          blob,
          durationSec: 4,
          name: `${state.title} - Hal ${i + 1}.png`,
        });
      }
      await onSendToMediaStudio({
        title: state.title || "Proyek Komik",
        aspectRatio: isWebtoon
          ? "9:16"
          : state.format === "9:16" || state.format === "1:1"
          ? state.format
          : "4:5",
        clips,
        transcriptionLanguage: normalizeLanguageOption(state.language),
      });
    } finally {
      setExporting(null);
    }
  };

  const currentPage = state.pages[activePageIdx];
  const selectedBubbleObj = (() => {
    if (!selectedBubbleRef) return null;
    const pg = state.pages.find((p) => p.id === selectedBubbleRef.pageId);
    const pn = pg?.panels.find((p) => p.id === selectedBubbleRef.panelId);
    const bb = pn?.bubbles.find((b) => b.id === selectedBubbleRef.bubbleId);
    return bb ? { page: pg!, panel: pn!, bubble: bb } : null;
  })();

  const costBtnLabel = (() => {
    const { chars, pages, panels } = countMissingOrTotal();
    const base = estimateComicCost(chars, pages, panels, isHighQuality);
    if (imageProviderStatus.isDeepInfra && base.totalCalls > 0) {
      return `${base.label} ${imageProviderStatus.costSuffix(base.totalCalls)}`;
    }
    return base.label;
  })();

  const pagePixelSize = getStandardPagePixelSize(state.format);
  const liveCriticReport = state.step === 2 ? evaluateComicCritic() : state.criticReport;

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12">
      <StepHeader
        title="Comic"
        subtitle="Rancang bab komik atau webtoon multi-halaman dengan karakter konsisten dan balon dialog yang bisa diedit langsung."
        onBack={onBackToHub}
        backLabel="← Story Studio"
        steps={[
          { number: 1, label: "Script" },
          { number: 2, label: "Pages" },
        ]}
        currentStep={state.step}
        maxReachableStep={state.pages.length > 0 ? 2 : 1}
        onStepClick={(num) => setState((p) => ({ ...p, step: num as 1 | 2 }))}
      />

      {state.step === 1 && (
        <div className="rounded-2xl bg-[#11141B] border border-white/8 p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex p-1 rounded-xl bg-[#090B0F] border border-white/8">
              <button
                type="button"
                onClick={() => setState((p) => ({ ...p, tab: "idea" }))}
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  state.tab === "idea"
                    ? "bg-blue-600 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Ide
              </button>
              <button
                type="button"
                onClick={() => setState((p) => ({ ...p, tab: "script" }))}
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  state.tab === "script"
                    ? "bg-blue-600 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Naskah
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <ScriptUploadButton
                onExtracted={(txt) => {
                  setUploadError("");
                  setState((p) => ({ ...p, ideaOrScript: txt, tab: "script" }));
                }}
                onError={setUploadError}
              />
              {state.pages.length > 0 && (
                <button
                  type="button"
                  onClick={handleResetProject}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-zinc-200 hover:bg-white/6 transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Bab baru</span>
                </button>
              )}
            </div>
          </div>

          {uploadError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 text-xs text-rose-300">
              {uploadError}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-zinc-200 mb-2">
              {state.tab === "idea" ? "Ide cerita bab komik" : "Naskah cerita komik"}
            </label>
            <textarea
              rows={5}
              value={state.ideaOrScript}
              onChange={(e) =>
                setState((p) => ({ ...p, ideaOrScript: e.target.value }))
              }
              placeholder={
                state.tab === "idea"
                  ? "Contoh: Seorang penjaga mercusuar muda menemukan jam saku yang bisa menghentikan ombak selama 10 detik..."
                  : "Tempel naskah atau dialog adegan per adegan di sini..."
              }
              className="w-full rounded-xl bg-[#090B0F] border border-white/10 px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 leading-relaxed"
            />
          </div>

          <StylePicker
            label="Gaya komik"
            options={COMIC_STYLES}
            selectedId={state.styleId}
            onChange={handleStyleChange}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-sm font-medium text-zinc-200 mb-2">
                Format halaman
              </label>
              {isWebtoon ? (
                <div className="rounded-xl bg-[#090B0F] border border-blue-500/40 px-4 py-2.5 text-sm text-blue-300">
                  Strip vertikal lebar 800 px (otomatis untuk mode Webtoon)
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: "2:3", label: "2:3 (Default)" },
                      { id: "3:4", label: "3:4" },
                      { id: "9:16", label: "9:16" },
                      { id: "1:1", label: "1:1" },
                    ] as Array<{ id: ComicFormat; label: string }>
                  ).map((fmt) => (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() => setState((p) => ({ ...p, format: fmt.id }))}
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
                        state.format === fmt.id
                          ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                          : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                      }`}
                    >
                      {fmt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-sm font-medium text-zinc-200">
                  Jumlah halaman
                </label>
                <span className="text-sm font-mono tabular-nums text-blue-300">
                  {state.pageCount} halaman
                </span>
              </div>
              <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                {COMIC_PAGE_OPTIONS.map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setState((p) => ({ ...p, pageCount: count }))}
                    className={`px-2 py-2 rounded-lg text-xs font-mono font-medium border transition-colors ${
                      state.pageCount === count
                        ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                        : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                    }`}
                  >
                    {count}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-zinc-400 mt-1.5">
                Pilihan halaman: 1, 2, 4, 6, 8 (default), 12, 16, atau 24 halaman.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-zinc-200 mb-2">
              Kualitas gambar panel
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setState((p) => ({ ...p, highQuality: true }))}
                className={`px-3.5 py-2.5 rounded-xl text-left border transition-colors ${
                  isHighQuality
                    ? "bg-blue-600/20 border-blue-500/60 text-blue-200"
                    : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                }`}
              >
                <div className="text-xs font-semibold">Tajam (default)</div>
                <div className="text-[11px] text-zinc-400 mt-0.5">
                  Resolusi tinggi untuk cetak dan komik detail
                </div>
              </button>
              <button
                type="button"
                onClick={() => setState((p) => ({ ...p, highQuality: false }))}
                className={`px-3.5 py-2.5 rounded-xl text-left border transition-colors ${
                  !isHighQuality
                    ? "bg-blue-600/20 border-blue-500/60 text-blue-200"
                    : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                }`}
              >
                <div className="text-xs font-semibold">Hemat</div>
                <div className="text-[11px] text-zinc-400 mt-0.5">
                  Lebih ringan dan cepat saat draf atau banyak panel
                </div>
              </button>
            </div>
          </div>

          <div className="border-t border-white/8 pt-4">
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              className="inline-flex items-center gap-2 text-sm font-medium text-zinc-200 hover:text-white"
            >
              {moreOpen ? (
                <ChevronUp className="w-4 h-4 text-zinc-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-zinc-400" />
              )}
              <span>Lainnya (Language, Arah baca & Visual direction)</span>
            </button>

            {moreOpen && (
              <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                    Language / Bahasa cerita
                  </label>
                  <select
                    value={normalizeLanguageOption(state.language)}
                    onChange={(e) =>
                      setState((p) => ({ ...p, language: e.target.value }))
                    }
                    className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-blue-500"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                    Arah baca panel
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setState((p) => ({ ...p, readingDirection: "rtl" }))
                      }
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
                        state.readingDirection === "rtl"
                          ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                          : "bg-[#090B0F] border-white/8 text-zinc-300"
                      }`}
                    >
                      Kanan ke kiri (Manga)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setState((p) => ({ ...p, readingDirection: "ltr" }))
                      }
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
                        state.readingDirection === "ltr"
                          ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                          : "bg-[#090B0F] border-white/8 text-zinc-300"
                      }`}
                    >
                      Kiri ke kanan
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                    Visual direction (opsional)
                  </label>
                  <input
                    type="text"
                    value={state.visualDirection ?? ""}
                    onChange={(e) =>
                      setState((p) => ({ ...p, visualDirection: e.target.value }))
                    }
                    placeholder="cahaya sore hangat, palet teal lembut"
                    className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <label className="md:col-span-3 inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={state.useSharedBible ?? true}
                    onChange={(e) =>
                      setState((p) => ({ ...p, useSharedBible: e.target.checked }))
                    }
                    className="accent-blue-500 rounded"
                  />
                  <span>
                    Ikuti Buku Karakter &amp; Lokasi Bersama (jika sudah dibuat di tab lain)
                  </span>
                </label>
              </div>
            )}
          </div>

          {fallbackModelNotice && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 text-xs text-amber-200">
              {fallbackModelNotice}
            </div>
          )}

          {planError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-rose-300">{planError}</p>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={planning}
                    onClick={handleWriteChapter}
                    className="px-3 py-1 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {planning ? "Mencoba..." : "Coba lagi"}
                  </button>
                </div>
              </div>
              {planErrorDetail && (
                <details className="text-xs text-rose-200/80">
                  <summary className="cursor-pointer select-none">Detail teknis</summary>
                  <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] bg-black/30 rounded p-2 overflow-x-auto">
                    {planErrorDetail}
                  </pre>
                </details>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/8">
            <p className="text-xs text-zinc-400">
              {`Langkah 1 memakai 1 panggilan teks (skor biaya 0,2). Tahap 2 menggambar untuk ${state.pageCount} halaman: skor biaya ${formatCostScore(calculateCostScore({ image: state.pageCount * 2 }))}–${formatCostScore(calculateCostScore({ image: state.pageCount * 6 }))} untuk 2–6 panel/halaman (+1 per karakter).`}
            </p>
            <button
              type="button"
              disabled={planning}
              onClick={handleWriteChapter}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {planning ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>
                {planning
                  ? "Menulis bab..."
                  : estimateTextPlanCost("Tulis bab").label}
              </span>
            </button>
          </div>
        </div>
      )}

      {state.step === 2 && (
        <div className="space-y-6">
          {/* Header actions & export bar */}
          <div className="rounded-xl bg-[#11141B] border border-white/8 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex-1 min-w-[220px]">
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Judul bab komik
                </label>
                <input
                  type="text"
                  value={state.title}
                  onChange={(e) => setState((p) => ({ ...p, title: e.target.value }))}
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-1.5 text-sm font-medium text-zinc-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setState((p) => ({ ...p, step: 1 }))}
                  className="px-3 py-2 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  Ubah naskah
                </button>
                <button
                  type="button"
                  disabled={
                    isGenerating ||
                    Boolean(liveCriticReport && !liveCriticReport.passed) ||
                    imageProviderStatus.missingDeepInfraKey
                  }
                  onClick={handleRequestGenerateAll}
                  title={
                    imageProviderStatus.missingDeepInfraKey
                      ? DEEPINFRA_MISSING_KEY_MESSAGE
                      : liveCriticReport && !liveCriticReport.passed
                      ? liveCriticReport.issues[0] || "Perbaiki masalah Kritikus terlebih dahulu"
                      : undefined
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  {isGenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{isGenerating ? "Menggambar..." : costBtnLabel}</span>
                </button>
              </div>
            </div>

            <div className="space-y-2 pt-3 border-t border-white/8">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-zinc-400 mr-1">Ekspor hasil:</span>
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => requestExportAction("pdf")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/8 text-zinc-100 hover:bg-white/14 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{exporting === "pdf" ? "Membuat PDF..." : isWebtoon ? "PDF Webtoon (800×1800 px/hal)" : "Unduh PDF"}</span>
                </button>
                {!isWebtoon && (
                  <button
                    type="button"
                    disabled={exporting !== null}
                    onClick={() => requestExportAction("cbz")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/8 text-zinc-100 hover:bg-white/14 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>{exporting === "cbz" ? "Membuat CBZ..." : "Unduh CBZ"}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => requestExportAction("png")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/8 text-zinc-100 hover:bg-white/14 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isWebtoon ? "Unduh PNG Panjang" : "Unduh PNG Halaman Ini"}</span>
                </button>
                <button
                  type="button"
                  disabled={exporting !== null || isSavedToLibrary}
                  onClick={() => requestExportAction("library")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isSavedToLibrary
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                      : "bg-white/8 text-zinc-100 hover:bg-white/14"
                  }`}
                >
                  {isSavedToLibrary ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <BookmarkPlus className="w-3.5 h-3.5" />
                  )}
                  <span>{isSavedToLibrary ? "Tersimpan di Pustaka" : "Simpan ke Pustaka"}</span>
                </button>
                {onSendToMediaStudio && (
                  <button
                    type="button"
                    disabled={exporting !== null}
                    onClick={handleSendToMediaStudioClick}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600/20 text-blue-300 border border-blue-500/30 hover:bg-blue-600/30 disabled:opacity-50 whitespace-nowrap shrink-0 ml-auto"
                  >
                    <Clapperboard className="w-3.5 h-3.5" />
                    <span>{exporting === "media-studio" ? "Mengirim..." : "Kirim ke Media Studio"}</span>
                  </button>
                )}
              </div>

              <div className="text-[11px] font-mono text-zinc-400">
                {isWebtoon
                  ? "Resolusi ekspor kanvas Webtoon: lebar 800 px × tinggi penuh (PDF dipotong 800×1800 px per halaman) · Kualitas panel: " +
                    (isHighQuality ? "Tajam" : "Hemat")
                  : `Resolusi ekspor kanvas & PDF: ${pagePixelSize.width}×${pagePixelSize.height} px (${state.format}) · Kualitas panel: ` +
                    (isHighQuality ? "Tajam" : "Hemat")}
              </div>
            </div>
          </div>

          <DeepInfraMissingKeyNotice
            missingKey={imageProviderStatus.missingDeepInfraKey}
          />

          {liveCriticReport && !liveCriticReport.passed && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-200">
              <strong className="text-rose-300">Ditahan Kritikus:</strong>{" "}
              {liveCriticReport.issues[0]}
            </div>
          )}

          {fallbackModelNotice && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 text-xs text-amber-200">
              {fallbackModelNotice}
            </div>
          )}

          {missingFonts.length > 0 && (
            <div className="rounded-xl bg-amber-500/12 border border-amber-500/35 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Font komik ({missingFonts.join(", ")}) belum termuat sempurna. Pastikan koneksi internet aktif atau muat ulang halaman sebelum mengekspor PDF/PNG agar teks balon tampil sesuai gaya komik.
              </span>
            </div>
          )}

          {exportError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-xs text-rose-300">
              {exportError}
            </div>
          )}

          {queueItems.length > 0 && (
            <ProgressList
              title="Progres karakter & panel komik"
              items={queueItems}
              running={isGenerating}
              onCancel={() => abortRef.current?.abort()}
              onRetryItem={(id) => executeGenerateAll(true, new Set([id]))}
              onRetryAllFailed={() => {
                const failed = new Set(
                  queueItems.filter((i) => i.status === "error").map((i) => i.id)
                );
                if (failed.size > 0) executeGenerateAll(true, failed);
              }}
            />
          )}

          {genError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-rose-300">{genError}</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRequestGenerateAll}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 whitespace-nowrap shrink-0"
                >
                  Coba lagi
                </button>
              </div>
            </div>
          )}

          {(() => {
            const bible = buildComicBibleFromState();
            void sharedBibleRev;
            const sharedBible = loadSharedStoryBible();
            const totalPanelsCount = state.pages.reduce((acc, pg) => acc + pg.panels.length, 0);
            const activeCritic = liveCriticReport ?? evaluateComicCritic();
            const { chars, panels } = countMissingOrTotal();
            const costSummary = CostGuardAgent.summarizePlanCost({
              images: chars + panels,
            });
            return (
              <AgentPlanSummaryCard
                toolLabel="Comic"
                bible={bible}
                sharedBible={sharedBible}
                projectLighting={state.lighting}
                criticReport={activeCritic}
                preGenCheck={{
                  passed: activeCritic.passed,
                  warnings: activeCritic.issues,
                  checkedItems: totalPanelsCount,
                }}
                costSummary={costSummary}
                sharedSyncedNotice={sharedSyncedNotice}
                onSyncSharedBible={() => {
                  saveSharedStoryBible(bible);
                  setSharedBibleRev((r) => r + 1);
                  setSharedSyncedNotice("Tersimpan ke Buku Bersama");
                  setTimeout(() => setSharedSyncedNotice(""), 2500);
                }}
              />
            );
          })()}

          {/* Lembar Karakter */}
          <details className="rounded-xl bg-[#11141B] border border-white/8 p-4" open={state.characters.some((c) => !c.sheetAssetId)}>
            <summary className="cursor-pointer text-sm font-semibold text-zinc-100 select-none">
              Buku & Lembar Karakter ({state.characters.length})
            </summary>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
              {state.characters.map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-xl bg-[#090B0F] border border-white/8 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={ch.name}
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          characters: p.characters.map((c) =>
                            c.id === ch.id ? { ...c, name: e.target.value } : c
                          ),
                        }))
                      }
                      className="text-sm font-semibold text-zinc-100 bg-transparent border-b border-white/10 focus:border-blue-500 focus:outline-none"
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={regeneratingCharId === ch.id}
                        onClick={() => handleRegenerateChar(ch.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs bg-white/8 text-zinc-200 hover:bg-white/14 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${
                            regeneratingCharId === ch.id ? "animate-spin" : ""
                          }`}
                        />
                        <span>Buat ulang</span>
                      </button>
                      <label className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs bg-white/8 text-zinc-200 hover:bg-white/14 cursor-pointer">
                        <Upload className="w-3 h-3" />
                        <span>Ganti gambar</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => handleReplaceCharImage(ch.id, e)}
                        />
                      </label>
                    </div>
                  </div>

                  {ch.sheetAssetId && (
                    <div className="rounded-lg overflow-hidden aspect-video border border-white/10 bg-[#11141B]">
                      <BlobImage
                        assetId={ch.sheetAssetId}
                        alt={ch.name}
                        className="w-full h-full object-contain"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <input
                      type="text"
                      value={ch.face}
                      placeholder="Wajah"
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          characters: p.characters.map((c) =>
                            c.id === ch.id ? { ...c, face: e.target.value } : c
                          ),
                        }))
                      }
                      className="rounded bg-[#11141B] border border-white/8 px-2 py-1 text-zinc-200"
                    />
                    <input
                      type="text"
                      value={ch.outfit}
                      placeholder="Pakaian"
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          characters: p.characters.map((c) =>
                            c.id === ch.id ? { ...c, outfit: e.target.value } : c
                          ),
                        }))
                      }
                      className="rounded bg-[#11141B] border border-white/8 px-2 py-1 text-zinc-200"
                    />
                  </div>
                </div>
              ))}
            </div>
          </details>

          {/* Page Tabs & Layout Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {state.pages.map((pg, idx) => (
                <button
                  key={pg.id}
                  type="button"
                  onClick={() => {
                    setActivePageIdx(idx);
                    setSelectedBubbleRef(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium border transition-colors ${
                    activePageIdx === idx
                      ? "bg-blue-600 text-white border-blue-500"
                      : "bg-[#11141B] border-white/8 text-zinc-300 hover:border-white/18"
                  }`}
                >
                  Hal {idx + 1}
                </button>
              ))}
            </div>

            {currentPage && (
              <div className="flex flex-wrap items-center gap-2">
                {!isWebtoon && (
                  <select
                    value={currentPage.layoutId}
                    onChange={(e) =>
                      handleChangePageLayout(
                        currentPage.id,
                        e.target.value as LayoutTemplateId
                      )
                    }
                    className="rounded-lg bg-[#11141B] border border-white/10 px-3 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                  >
                    {COMIC_LAYOUTS.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  disabled={
                    regeneratingPageId === currentPage.id ||
                    isGenerating
                  }
                  onClick={() => handleRegeneratePage(currentPage.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      regeneratingPageId === currentPage.id ? "animate-spin" : ""
                    }`}
                  />
                  <span>Buat ulang halaman</span>
                </button>
              </div>
            )}
          </div>

          {/* Interactive Comic Page Canvas + Inspector */}
          {currentPage && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Page visual canvas */}
              <div className="lg:col-span-7 flex justify-center">
                {isWebtoon ? (
                  <div className="w-full max-w-[540px] bg-white rounded-xl p-4 space-y-6 border border-white/15">
                    {currentPage.panels.map((pn, slotIdx) => (
                      <div
                        key={pn.id}
                        data-comic-panel
                        className="relative w-full aspect-[4/3] bg-zinc-200 border-[3px] border-zinc-950 overflow-hidden select-none"
                      >
                        {pn.imageAssetId ? (
                          <BlobImage
                            assetId={pn.imageAssetId}
                            alt={`Panel ${slotIdx + 1}`}
                            className="w-full h-full object-cover pointer-events-none"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs text-zinc-500">
                            Panel {slotIdx + 1} belum digambar
                          </div>
                        )}

                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-mono text-white pointer-events-none">
                          #{slotIdx + 1}
                        </span>

                        {renderOverlayBubbles(
                          currentPage.id,
                          pn,
                          selectedBubbleRef?.bubbleId ?? null,
                          handleBubblePointerDown
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  (() => {
                    const layout = getLayoutById(currentPage.layoutId);
                    const order = getOrderedPanelIndices(layout, state.readingDirection);
                    const aspectClass =
                      state.format === "3:4"
                        ? "aspect-[3/4]"
                        : state.format === "9:16"
                        ? "aspect-[9/16]"
                        : state.format === "1:1"
                        ? "aspect-square"
                        : "aspect-[2/3]";

                    return (
                      <div
                        className={`w-full max-w-[600px] ${aspectClass} bg-white rounded-xl p-3 border border-white/15 relative`}
                      >
                        <div className="relative w-full h-full">
                          {layout.rects.map((_, slotIdx) => {
                            const rect = layout.rects[order[slotIdx] ?? slotIdx];
                            const pn = currentPage.panels[slotIdx];
                            if (!rect || !pn) return null;
                            return (
                              <div
                                key={pn.id}
                                data-comic-panel
                                style={{
                                  left: `${rect.x * 100}%`,
                                  top: `${rect.y * 100}%`,
                                  width: `${rect.w * 100}%`,
                                  height: `${rect.h * 100}%`,
                                }}
                                className="absolute bg-zinc-200 border-[3px] border-zinc-950 overflow-hidden select-none"
                              >
                                {pn.imageAssetId ? (
                                  <BlobImage
                                    assetId={pn.imageAssetId}
                                    alt={`Panel ${slotIdx + 1}`}
                                    className="w-full h-full object-cover pointer-events-none"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-xs text-zinc-500 text-center p-2">
                                    Panel {slotIdx + 1}
                                  </div>
                                )}

                                <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-white pointer-events-none z-10">
                                  #{slotIdx + 1}
                                </span>

                                {renderOverlayBubbles(
                                  currentPage.id,
                                  pn,
                                  selectedBubbleRef?.bubbleId ?? null,
                                  handleBubblePointerDown
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()
                )}
              </div>

              {/* Right Panel & Lettering Editor */}
              <div className="lg:col-span-5 space-y-4">
                {selectedBubbleObj && (
                  <div className="rounded-xl bg-[#11141B] border border-blue-500/40 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-blue-300">
                        Edit Balon / Teks Terpilih
                      </h3>
                      <button
                        type="button"
                        onClick={() =>
                          deleteBubble(
                            selectedBubbleObj.page.id,
                            selectedBubbleObj.panel.id,
                            selectedBubbleObj.bubble.id
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs text-rose-300 hover:bg-rose-500/15"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Hapus</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">
                          Tipe
                        </label>
                        <select
                          value={selectedBubbleObj.bubble.type}
                          onChange={(e) =>
                            updateBubble(
                              selectedBubbleObj.page.id,
                              selectedBubbleObj.panel.id,
                              selectedBubbleObj.bubble.id,
                              { type: e.target.value as BubbleType }
                            )
                          }
                          className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-100"
                        >
                          <option value="speech">Balon Bicara</option>
                          <option value="thought">Balon Pikiran</option>
                          <option value="narration">Kotak Narasi</option>
                          <option value="sfx">Efek Suara (SFX)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">
                          Pembicara
                        </label>
                        <input
                          type="text"
                          value={selectedBubbleObj.bubble.speaker}
                          onChange={(e) =>
                            updateBubble(
                              selectedBubbleObj.page.id,
                              selectedBubbleObj.panel.id,
                              selectedBubbleObj.bubble.id,
                              { speaker: e.target.value }
                            )
                          }
                          className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-100"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">
                        Isi teks
                      </label>
                      <textarea
                        rows={2}
                        value={selectedBubbleObj.bubble.text}
                        onChange={(e) =>
                          updateBubble(
                            selectedBubbleObj.page.id,
                            selectedBubbleObj.panel.id,
                            selectedBubbleObj.bubble.id,
                            { text: e.target.value }
                          )
                        }
                        className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-100"
                      />
                    </div>
                    <p className="text-[11px] text-zinc-400">
                      Geser balon di kanvas untuk memindah, tarik sudut kanan bawah untuk ukuran, dan tarik titik biru untuk mengarahkan ekor balon ke pembicara.
                    </p>
                  </div>
                )}

                <div className="space-y-3">
                  {(() => {
                    const layout = getLayoutById(currentPage.layoutId);
                    const order = getOrderedPanelIndices(layout, state.readingDirection);
                    const updatePanelField = (panelId: string, patch: Partial<ComicPanel>) => {
                      setState((p) => ({
                        ...p,
                        pages: p.pages.map((pg) =>
                          pg.id !== currentPage.id
                            ? pg
                            : {
                                ...pg,
                                panels: pg.panels.map((item) =>
                                  item.id === panelId ? { ...item, ...patch } : item
                                ),
                              }
                        ),
                      }));
                    };

                    return currentPage.panels.map((pn, pIdx) => {
                      const rect = layout.rects[order[pIdx] ?? pIdx] ?? layout.rects[0];
                      const panelRatio = isWebtoon ? "4:3" : rect.aspectRatio;
                      const bundle = buildPanelPromptBundle(pn, panelRatio);
                      const resolvedTempo = pn.tempo ?? "sedang";
                      return (
                    <div
                      key={pn.id}
                      className="rounded-xl bg-[#11141B] border border-white/8 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono font-semibold text-zinc-200">
                          Panel #{pIdx + 1} · {pn.cameraAngle}
                        </span>
                        <button
                          type="button"
                          disabled={regeneratingPanelId === pn.id}
                          onClick={() => handleRegeneratePanel(currentPage.id, pn.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${
                              regeneratingPanelId === pn.id ? "animate-spin" : ""
                            }`}
                          />
                          <span>Buat ulang gambar</span>
                        </button>
                      </div>

                      <textarea
                        rows={2}
                        value={pn.imagePrompt}
                        onChange={(e) =>
                          updatePanelField(pn.id, { imagePrompt: e.target.value })
                        }
                        placeholder="Isi deskripsi adegan panel..."
                        className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200"
                      />
                      {(!pn.imagePrompt.trim() || !bundle.imagePrompt.trim()) && (
                        <p className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded px-2 py-1">
                          {!pn.imagePrompt.trim()
                            ? `Panel #${pIdx + 1}: Prompt adegan kosong — isi dulu sebelum generate.`
                            : `Panel #${pIdx + 1}: Prompt gambar final kosong — isi dulu sebelum generate.`}
                        </p>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="sm:col-span-2">
                          <label className="block text-[10px] text-zinc-400 mb-1">
                            Pose &amp; ekspresi
                          </label>
                          <input
                            type="text"
                            value={pn.poseAndExpression ?? ""}
                            onChange={(e) =>
                              updatePanelField(pn.id, { poseAndExpression: e.target.value })
                            }
                            placeholder="Pose tubuh dan ekspresi karakter"
                            className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2 py-1 text-xs text-zinc-200"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">
                            Tempo
                          </label>
                          <select
                            value={resolvedTempo}
                            onChange={(e) =>
                              updatePanelField(pn.id, {
                                tempo: e.target.value as AgentTempo,
                              })
                            }
                            className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2 py-1 text-xs text-zinc-200"
                          >
                            <option value="lambat">Lambat</option>
                            <option value="sedang">Sedang</option>
                            <option value="cepat">Cepat</option>
                          </select>
                        </div>
                      </div>

                      <PromptPreviewPanel
                        assembledImagePrompt={bundle.imagePrompt}
                        customImagePrompt={pn.customImagePrompt}
                        onChangeCustomPrompt={(val) =>
                          updatePanelField(pn.id, { customImagePrompt: val })
                        }
                        consistencyInjected={bundle.consistencyInjected}
                        cameraAngle={pn.cameraAngle}
                        tempo={resolvedTempo}
                      />

                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            addBubbleToPanel(currentPage.id, pn.id, "speech")
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-white/6 text-zinc-300 hover:bg-white/12"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Balon</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            addBubbleToPanel(currentPage.id, pn.id, "thought")
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-white/6 text-zinc-300 hover:bg-white/12"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Pikiran</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            addBubbleToPanel(currentPage.id, pn.id, "narration")
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-white/6 text-zinc-300 hover:bg-white/12"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Narasi</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            addBubbleToPanel(currentPage.id, pn.id, "sfx")
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-white/6 text-zinc-300 hover:bg-white/12"
                        >
                          <Plus className="w-3 h-3" />
                          <span>SFX</span>
                        </button>
                      </div>

                      {pn.bubbles.length > 0 && (
                        <div className="space-y-1.5 pt-1 border-t border-white/6">
                          {pn.bubbles.map((bb) => (
                            <div
                              key={bb.id}
                              onClick={() =>
                                setSelectedBubbleRef({
                                  pageId: currentPage.id,
                                  panelId: pn.id,
                                  bubbleId: bb.id,
                                })
                              }
                              className={`flex items-center gap-2 px-2 py-1 rounded cursor-pointer text-xs ${
                                selectedBubbleRef?.bubbleId === bb.id
                                  ? "bg-blue-600/20 text-blue-200"
                                  : "bg-[#090B0F] text-zinc-300 hover:bg-white/5"
                              }`}
                            >
                              <span className="font-mono text-[10px] text-zinc-500 uppercase shrink-0">
                                {bb.type === "speech"
                                  ? "BICARA"
                                  : bb.type === "thought"
                                  ? "PIKIR"
                                  : bb.type === "narration"
                                  ? "NARASI"
                                  : "SFX"}
                              </span>
                              <input
                                type="text"
                                value={bb.text}
                                onChange={(e) =>
                                  updateBubble(currentPage.id, pn.id, bb.id, {
                                    text: e.target.value,
                                  })
                                }
                                className="flex-1 bg-transparent focus:outline-none text-xs min-w-0"
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                      );
                    });
                  })()}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <ConfirmCost
        open={confirmOpen}
        estimate={pendingEstimate}
        limitCheck={pendingLimitCheck}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => executeGenerateAll(pendingOnlyMissing)}
      />

      {pendingPlaceholderExport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#11141B] border border-white/10 p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-amber-500/15 text-amber-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-semibold text-zinc-50">
                  Gambar panel komik belum dibuat
                </h3>
                <p className="text-sm text-zinc-300 leading-relaxed">
                  Sebanyak{" "}
                  <strong className="font-mono text-zinc-100">
                    {pendingPlaceholderExport.missing} dari {pendingPlaceholderExport.total}
                  </strong>{" "}
                  panel komik belum memiliki ilustrasi dan masih berupa kotak kosong (placeholder).
                </p>
                <p className="text-xs text-zinc-400">
                  Jika dilanjutkan sekarang, hasil ekspor hanya akan menampilkan panel placeholder. Disarankan membuat gambar panel terlebih dahulu.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPendingPlaceholderExport(null)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-zinc-300 bg-white/5 hover:bg-white/10 transition-colors"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = pendingPlaceholderExport;
                  setPendingPlaceholderExport(null);
                  if (action) executeExportType(action.type);
                }}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-zinc-950 bg-amber-400 hover:bg-amber-300 transition-colors"
              >
                Lanjutkan tetap ekspor
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function renderOverlayBubbles(
  pageId: string,
  panel: ComicPanel,
  selectedId: string | null,
  onPointerDown: (
    e: ReactPointerEvent<HTMLDivElement>,
    mode: "move" | "resize" | "tail",
    pageId: string,
    panelId: string,
    bubble: ComicBubble
  ) => void
) {
  return (
    <>
      {/* SVG Tails layer */}
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none z-10"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
      >
        {panel.bubbles.map((b) => {
          const cx = b.x + b.w / 2;
          const cy = b.y + b.h / 2;
          if (b.type === "speech") {
            return (
              <polygon
                key={`tail-${b.id}`}
                points={`${cx - 5},${cy} ${b.tailX},${b.tailY} ${cx + 5},${cy}`}
                fill="#FFFFFF"
                stroke="#090B0F"
                strokeWidth="0.9"
              />
            );
          }
          if (b.type === "thought") {
            return (
              <g key={`tail-${b.id}`}>
                <circle
                  cx={cx + (b.tailX - cx) * 0.45}
                  cy={cy + (b.tailY - cy) * 0.45}
                  r="2.2"
                  fill="#FFFFFF"
                  stroke="#090B0F"
                  strokeWidth="0.7"
                />
                <circle
                  cx={cx + (b.tailX - cx) * 0.72}
                  cy={cy + (b.tailY - cy) * 0.72}
                  r="1.4"
                  fill="#FFFFFF"
                  stroke="#090B0F"
                  strokeWidth="0.7"
                />
              </g>
            );
          }
          return null;
        })}
      </svg>

      {/* Bubble elements */}
      {panel.bubbles.map((b) => {
        const isSelected = selectedId === b.id;

        if (b.type === "sfx") {
          return (
            <div
              key={b.id}
              onPointerDown={(e) => onPointerDown(e, "move", pageId, panel.id, b)}
              style={{
                left: `${b.x}%`,
                top: `${b.y}%`,
                width: `${b.w}%`,
                height: `${b.h}%`,
                fontFamily: '"Bangers", cursive',
                WebkitTextStroke: "2px #090B0F",
                textShadow: "2px 3px 0 #090B0F",
              }}
              className={`absolute z-20 flex items-center justify-center text-center cursor-move text-yellow-400 text-2xl leading-none -rotate-6 select-none ${
                isSelected ? "ring-2 ring-blue-500 rounded" : ""
              }`}
            >
              {b.text.toUpperCase()}
              {isSelected && (
                <div
                  onPointerDown={(e) => onPointerDown(e, "resize", pageId, panel.id, b)}
                  className="absolute -bottom-1.5 -right-1.5 w-3 h-3 rounded-sm bg-blue-500 cursor-nwse-resize"
                />
              )}
            </div>
          );
        }

        const styleCls =
          b.type === "narration"
            ? "bg-amber-100 border-2 border-zinc-950 rounded-none"
            : b.type === "thought"
            ? "bg-white border-2 border-dashed border-zinc-950 rounded-full"
            : "bg-white border-2 border-zinc-950 rounded-[50%]";

        return (
          <div key={b.id}>
            <div
              onPointerDown={(e) => onPointerDown(e, "move", pageId, panel.id, b)}
              style={{
                left: `${b.x}%`,
                top: `${b.y}%`,
                width: `${b.w}%`,
                height: `${b.h}%`,
                fontFamily: '"Comic Neue", "Patrick Hand", sans-serif',
              }}
              className={`absolute z-20 flex items-center justify-center text-center px-2 py-1 text-zinc-950 font-bold text-[11px] leading-tight cursor-move ${styleCls} ${
                isSelected ? "ring-2 ring-blue-500" : ""
              }`}
            >
              <span className="line-clamp-4 break-words">{b.text}</span>
              {isSelected && (
                <div
                  onPointerDown={(e) => onPointerDown(e, "resize", pageId, panel.id, b)}
                  className="absolute -bottom-1.5 -right-1.5 w-3 h-3 rounded-sm bg-blue-500 cursor-nwse-resize"
                />
              )}
            </div>

            {isSelected && (b.type === "speech" || b.type === "thought") && (
              <div
                onPointerDown={(e) => onPointerDown(e, "tail", pageId, panel.id, b)}
                style={{
                  left: `calc(${b.tailX}% - 6px)`,
                  top: `calc(${b.tailY}% - 6px)`,
                }}
                title="Geser ekor balon ke pembicara"
                className="absolute z-30 w-3 h-3 rounded-full bg-blue-500 border-2 border-white cursor-crosshair"
              />
            )}
          </div>
        );
      })}
    </>
  );
}
