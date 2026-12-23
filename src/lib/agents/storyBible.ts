import type { AgentStoryBible, SharedStoryBible } from "./types";

// ============================================================================
// 2. PENJAGA KONSISTENSI — SHARED STORY BIBLE STORE & RELEVANT-ONLY GUARD
// ============================================================================

const SHARED_BIBLE_STORAGE_KEY = "motionku_shared_story_bible_v1";

export function loadSharedStoryBible(): SharedStoryBible | null {
  try {
    const raw = localStorage.getItem(SHARED_BIBLE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SharedStoryBible>;
    if (!parsed || typeof parsed !== "object") return null;
    const chars = Array.isArray(parsed.characters) ? parsed.characters : [];
    const locs = Array.isArray(parsed.locations) ? parsed.locations : [];
    const hasContent =
      Boolean(parsed.location?.trim()) ||
      chars.length > 0 ||
      locs.length > 0;
    if (!hasContent) return null;
    return {
      title: String(parsed.title || "Cerita Bersama"),
      location: String(parsed.location || ""),
      characters: chars.map((c, idx) => ({
        id: String(c?.id || `shared_ch_${idx + 1}`),
        name: String(c?.name || `Karakter ${idx + 1}`),
        face: String(c?.face || ""),
        hair: String(c?.hair || ""),
        age: String(c?.age || ""),
        outfit: String(c?.outfit || ""),
        signatureColors: String(c?.signatureColors || ""),
        voiceTraits: c?.voiceTraits ? String(c.voiceTraits) : undefined,
      })),
      locations: locs.map((l, idx) => ({
        id: String(l?.id || `shared_loc_${idx + 1}`),
        name: String(l?.name || `Lokasi ${idx + 1}`),
        visualDescription: String(l?.visualDescription || ""),
      })),
      sourceTool: parsed.sourceTool,
      updatedAt: Number(parsed.updatedAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveSharedStoryBible(
  bible: SharedStoryBible | AgentStoryBible
): SharedStoryBible {
  // Buku bersama HANYA menyimpan karakter & lokasi tetap. Pencahayaan tidak pernah disimpan di sini.
  const clean: SharedStoryBible = {
    title: bible.title.trim() || "Cerita Bersama",
    location: bible.location.trim(),
    characters: bible.characters.map((c, idx) => ({
      id: c.id || `ch_${idx + 1}`,
      name: c.name.trim() || `Karakter ${idx + 1}`,
      face: c.face.trim(),
      hair: c.hair.trim(),
      age: c.age.trim(),
      outfit: c.outfit.trim(),
      signatureColors: c.signatureColors.trim(),
      voiceTraits: c.voiceTraits?.trim() || undefined,
    })),
    locations: bible.locations?.map((l, idx) => ({
      id: l.id || `loc_${idx + 1}`,
      name: l.name.trim() || `Lokasi ${idx + 1}`,
      visualDescription: l.visualDescription.trim(),
    })),
    sourceTool: bible.sourceTool,
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(SHARED_BIBLE_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
  return clean;
}

export function clearSharedStoryBible(): void {
  try {
    localStorage.removeItem(SHARED_BIBLE_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function formatSharedBiblePromptContext(bible: SharedStoryBible | null): string {
  if (!bible) return "";
  const charLines = bible.characters
    .map(
      (c) =>
        `- ${c.name}: face=${c.face || "-"}, hair=${c.hair || "-"}, age=${
          c.age || "-"
        }, outfit=${c.outfit || "-"}, colors=${c.signatureColors || "-"}`
    )
    .join("\n");
  return `Buku Karakter & Lokasi Bersama (rujukan ciri tetap; pencahayaan ditentukan khusus proyek ini):
Judul: ${bible.title}
Lokasi tetap: ${bible.location || "-"}
Karakter:\n${charLines}`;
}
