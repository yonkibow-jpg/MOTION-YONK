export interface CostEstimate {
  totalCalls: number;
  label: string;
  detail: string;
  requiresConfirmation: boolean;
  isHighCost?: boolean;
}

export function estimateTextPlanCost(label = "Rencanakan naskah (~1 panggilan AI)"): CostEstimate {
  return {
    totalCalls: 1,
    label,
    detail: "1 panggilan model teks JSON berbiaya rendah",
    requiresConfirmation: false,
  };
}

export function estimateNarratedProductionCost(
  sceneCount: number,
  voicePerScene = true
): CostEstimate {
  const images = Math.max(0, sceneCount);
  const voices = voicePerScene ? Math.max(0, sceneCount) : 1;
  const total = images + voices;
  return {
    totalCalls: total,
    label: `Render ${images} gambar + ${voices} suara (~${total} panggilan AI)`,
    detail: `${images} gambar adegan dan ${voices} audio narasi + perakitan video lokal`,
    requiresConfirmation: total > 10,
  };
}

export function estimateStoryboardFramesCost(
  characterCount: number,
  frameCount: number
): CostEstimate {
  const chars = Math.max(0, characterCount);
  const frames = Math.max(0, frameCount);
  const total = chars + frames;
  return {
    totalCalls: total,
    label:
      chars > 0
        ? `Buat ${chars} lembar karakter + ${frames} frame (~${total} panggilan AI)`
        : `Buat ${frames} frame (~${total} panggilan AI)`,
    detail:
      chars > 0
        ? `${chars} gambar karakter konsisten terlebih dahulu, lalu ${frames} gambar frame berkesinambungan`
        : `${frames} gambar frame berkesinambungan`,
    requiresConfirmation: total > 10,
  };
}

export function estimateStoryboardVideoCost(
  frameCount: number,
  mode: "motion" | "ai"
): CostEstimate {
  if (mode === "motion") {
    return {
      totalCalls: 0,
      label: "Buat video gerak halus (0 panggilan AI, lokal)",
      detail: "Menggunakan gerak kamera Ken Burns dan transisi langsung di browser",
      requiresConfirmation: false,
    };
  }
  const clips = Math.max(1, frameCount);
  return {
    totalCalls: clips,
    label: `Buat ${clips} klip Video AI (~${clips} panggilan AI video)`,
    detail: "Setiap frame dijadikan klip video AI 4–8 detik lalu digabung menjadi satu video",
    requiresConfirmation: true,
    isHighCost: true,
  };
}

export function estimateSeriesScriptCost(): CostEstimate {
  return {
    totalCalls: 1,
    label: "Analisis naskah (~1 panggilan AI teks)",
    detail: "Mengurai karakter, lokasi, episode, adegan, dan shot dari naskah",
    requiresConfirmation: false,
  };
}

export function estimateSeriesEpisodeCost(params: {
  missingSheets: number;
  missingLocations: number;
  missingShotImages: number;
  missingVoices: number;
  missingVideos: number;
  productionMode: "voice-image" | "video";
}): CostEstimate {
  const imgs = params.missingSheets + params.missingLocations + params.missingShotImages;
  if (params.productionMode === "video") {
    const vids = params.missingVideos;
    const total = imgs + vids;
    return {
      totalCalls: total,
      label:
        total === 0
          ? "Rakit episode (0 panggilan AI baru)"
          : `Rencanakan → Buat → Rakit (~${imgs} gambar + ${vids} video AI = ${total} panggilan)`,
      detail: `${imgs} gambar (lembar & frame awal) dan ${vids} klip Video AI berdialog`,
      requiresConfirmation: total > 10 || vids > 0,
      isHighCost: vids > 0,
    };
  }
  const voices = params.missingVoices;
  const total = imgs + voices;
  return {
    totalCalls: total,
    label:
      total === 0
        ? "Rakit episode (0 panggilan AI baru)"
        : `Rencanakan → Buat → Rakit (~${imgs} gambar + ${voices} suara = ${total} panggilan)`,
    detail: `${imgs} gambar (lembar & shot) + ${voices} audio suara TTS karakter + perakitan video lokal`,
    requiresConfirmation: total > 10,
  };
}

