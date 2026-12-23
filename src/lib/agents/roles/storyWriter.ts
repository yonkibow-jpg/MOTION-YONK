// ============================================================================
// 4. PENULIS CERITA — ARC, HOOK, DIALOGUE CAPS (<= 10 SERIES / <= 12 COMIC)
// ============================================================================

export const StoryWriterAgent = {
  splitTextByMaxWords(text: string, maxWords: number): string[] {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length <= maxWords) return words.length ? [text.trim()] : [];
    const chunks: string[] = [];
    for (let i = 0; i < words.length; i += maxWords) {
      chunks.push(words.slice(i, i + maxWords).join(" "));
    }
    return chunks;
  },

  truncateToMaxWords(text: string, maxWords: number): { text: string; trimmed: boolean } {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length <= maxWords) return { text: text.trim(), trimmed: false };
    return {
      text: words.slice(0, maxWords).join(" "),
      trimmed: true,
    };
  },

  countWords(text: string): number {
    return text.trim() ? text.trim().split(/\s+/).filter(Boolean).length : 0;
  },
};
