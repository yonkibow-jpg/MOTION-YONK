export const MAX_SCRIPT_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const ACCEPTED_SCRIPT_EXTENSIONS = [
  ".pdf",
  ".docx",
  ".fdx",
  ".fountain",
  ".txt",
  ".md",
] as const;

export const SCRIPT_UPLOAD_ACCEPT =
  ".pdf,.docx,.fdx,.fountain,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown";

export const SCRIPT_UPLOAD_LIMIT_HINT = "PDF, DOCX, FDX, Fountain, TXT, MD · maks. 10 MB";

export interface ParsedScriptResult {
  text: string;
  warning?: string;
}

function hasBinaryGarbage(text: string): boolean {
  if (!text) return false;
  let bad = 0;
  const sampleLen = Math.min(text.length, 4000);
  for (let i = 0; i < sampleLen; i++) {
    const code = text.charCodeAt(i);
    if (
      code === 0xfffd ||
      (code < 32 && code !== 9 && code !== 10 && code !== 13)
    ) {
      bad++;
    }
  }
  return bad > Math.max(4, sampleLen * 0.03);
}

function normalizeExtractedText(text: string): string {
  return text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function extractDocxText(file: File): Promise<string> {
  try {
    const buf = await file.arrayBuffer();
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(buf);
    const docXmlFile = zip.file("word/document.xml");
    if (!docXmlFile) {
      throw new Error("Struktur file DOCX tidak valid (tidak ditemukan word/document.xml).");
    }
    const xmlStr = await docXmlFile.async("string");
    const doc = new DOMParser().parseFromString(xmlStr, "application/xml");
    if (doc.getElementsByTagName("parsererror").length > 0) {
      throw new Error("Isi XML di dalam file DOCX rusak dan tidak dapat dibaca.");
    }
    const paragraphs = Array.from(doc.getElementsByTagName("w:p"));
    const lines = paragraphs
      .map((p) => {
        const texts = Array.from(p.getElementsByTagName("w:t"));
        return texts.map((t) => t.textContent ?? "").join("");
      })
      .map((l) => l.trim())
      .filter(Boolean);
    return normalizeExtractedText(lines.join("\n\n"));
  } catch (err) {
    if (err instanceof Error && err.message.includes("DOCX")) {
      throw err;
    }
    throw new Error(
      "File DOCX tidak dapat dibaca atau rusak. Pastikan file berformat .docx standar."
    );
  }
}

async function extractFdxText(file: File): Promise<string> {
  const xmlStr = await file.text();
  if (hasBinaryGarbage(xmlStr)) {
    throw new Error("File FDX tampak biner/rusak dan tidak dapat dibaca sebagai naskah.");
  }
  const doc = new DOMParser().parseFromString(xmlStr, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    throw new Error("Format XML file FDX tidak valid atau rusak.");
  }

  const paragraphs = Array.from(doc.getElementsByTagName("Paragraph"));
  if (paragraphs.length === 0) {
    // Fallback: extract <Text> nodes if <Paragraph> tags differ
    const textNodes = Array.from(doc.getElementsByTagName("Text"))
      .map((t) => (t.textContent ?? "").trim())
      .filter(Boolean);
    return normalizeExtractedText(textNodes.join("\n"));
  }

  const lines: string[] = [];
  for (const p of paragraphs) {
    const pType = (p.getAttribute("Type") || "").trim();
    const parts = Array.from(p.getElementsByTagName("Text"))
      .map((t) => t.textContent ?? "")
      .join("")
      .trim();
    if (!parts) continue;
    if (pType === "Character") {
      lines.push(parts.toUpperCase());
    } else if (pType === "Scene Heading") {
      lines.push(`\n${parts.toUpperCase()}`);
    } else {
      lines.push(parts);
    }
  }
  return normalizeExtractedText(lines.join("\n"));
}

function joinTextContentItems(items: unknown[]): string {
  const parts: string[] = [];
  let prevX: number | null = null;
  let prevY: number | null = null;
  let prevWidth = 0;
  let prevFontSize = 12;
  let prevHasEOL = false;
  let prevEndedWithSpace = true;

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== "object" || !("str" in rawItem)) continue;
    const item = rawItem as {
      str?: unknown;
      width?: unknown;
      height?: unknown;
      transform?: unknown;
      hasEOL?: unknown;
    };
    if (typeof item.str !== "string") continue;

    const str = item.str;
    const hasEOL = Boolean(item.hasEOL);
    const tr = Array.isArray(item.transform) ? item.transform : null;
    const x = tr && typeof tr[4] === "number" ? tr[4] : null;
    const y = tr && typeof tr[5] === "number" ? tr[5] : null;
    const width = typeof item.width === "number" ? Math.max(0, item.width) : 0;
    const height = typeof item.height === "number" && item.height > 0 ? item.height : 0;
    const trSize =
      tr && typeof tr[0] === "number" ? Math.hypot(tr[0], Number(tr[1]) || 0) : 0;
    const fontSize = Math.max(4, height || trSize || prevFontSize);

    if (str.length === 0) {
      if (hasEOL && parts.length > 0 && parts[parts.length - 1] !== "\n") {
        parts.push("\n");
        prevEndedWithSpace = true;
      }
      prevHasEOL = hasEOL;
      continue;
    }

    if (parts.length > 0) {
      if (prevHasEOL) {
        if (parts[parts.length - 1] !== "\n") {
          parts.push("\n");
        }
      } else if (
        y !== null &&
        prevY !== null &&
        Math.abs(y - prevY) > Math.max(2, fontSize * 0.45)
      ) {
        const dy = Math.abs(y - prevY);
        if (parts[parts.length - 1] !== "\n") {
          parts.push(dy > fontSize * 1.8 ? "\n\n" : "\n");
        }
      } else if (!prevEndedWithSpace && !/^\s/.test(str)) {
        if (x !== null && prevX !== null) {
          const gap = x - (prevX + prevWidth);
          if (gap > Math.max(1.2, fontSize * 0.14)) {
            parts.push(" ");
          }
        } else {
          parts.push(" ");
        }
      }
    }

    parts.push(str);
    prevX = x;
    prevY = y;
    prevWidth = width;
    prevFontSize = fontSize;
    prevHasEOL = hasEOL;
    prevEndedWithSpace = /\s$/.test(str);

    if (hasEOL) {
      parts.push("\n");
      prevEndedWithSpace = true;
    }
  }

  return parts
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/ {2,}/g, " ")
    .trim();
}

type PdfMatrix = [number, number, number, number, number, number];

function multiplyPdfMatrix(m1: PdfMatrix, m2: PdfMatrix): PdfMatrix {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

async function extractPdfPageFromOperatorList(
  page: { getOperatorList: () => Promise<{ fnArray: number[]; argsArray: unknown[] }> },
  OPS: Record<string, number>
): Promise<string> {
  const opList = await page.getOperatorList();
  const ctmStack: PdfMatrix[] = [];
  let ctm: PdfMatrix = [1, 0, 0, 1, 0, 0];
  let tm: PdfMatrix = [1, 0, 0, 1, 0, 0];
  let tlm: PdfMatrix = [1, 0, 0, 1, 0, 0];
  let leading = 0;
  let fontSize = 12;
  let lastY: number | null = null;
  let lastEndX: number | null = null;
  const out: string[] = [];

  const appendChar = (ch: string) => {
    if (!ch) return;
    if (ch === " ") {
      const last = out[out.length - 1];
      if (!last || last === " " || last === "\n") return;
    }
    out.push(ch);
  };

  const showGlyphs = (glyphArg: unknown) => {
    if (!Array.isArray(glyphArg)) return;
    const effMatrix = multiplyPdfMatrix(tm, ctm);
    const effScale = Math.hypot(effMatrix[0], effMatrix[1]) || 1;
    const effFontPx = Math.max(1, fontSize * effScale);
    const curX = effMatrix[4];
    const curY = effMatrix[5];

    if (lastY !== null) {
      const dy = Math.abs(curY - lastY);
      if (dy > Math.max(2, effFontPx * 0.45)) {
        if (out.length > 0 && out[out.length - 1] !== "\n") {
          out.push(dy > effFontPx * 1.8 ? "\n\n" : "\n");
        }
      } else if (
        lastEndX !== null &&
        curX - lastEndX > Math.max(1.2, effFontPx * 0.14)
      ) {
        appendChar(" ");
      }
    }

    let xCursor = curX;
    let emittedAny = false;
    for (const item of glyphArg) {
      if (typeof item === "number") {
        if (item <= -180) {
          appendChar(" ");
        }
        xCursor += (-item / 1000) * effFontPx;
        continue;
      }
      if (item && typeof item === "object") {
        const g = item as { isSpace?: boolean; unicode?: unknown; width?: unknown };
        if (g.isSpace) {
          appendChar(" ");
        } else if (typeof g.unicode === "string" && g.unicode.length > 0) {
          for (const ch of g.unicode) {
            appendChar(ch === "\u00A0" ? " " : ch);
          }
        }
        const w = typeof g.width === "number" ? g.width : 500;
        xCursor += (w / 1000) * effFontPx;
        emittedAny = true;
      }
    }

    if (emittedAny) {
      lastY = curY;
      lastEndX = xCursor;
      tm = [
        tm[0],
        tm[1],
        tm[2],
        tm[3],
        tm[4] + (xCursor - curX) / (Math.hypot(ctm[0], ctm[1]) || 1),
        tm[5],
      ];
    }
  };

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i] as unknown[] | undefined;

    if (fn === OPS.save) {
      ctmStack.push([...ctm]);
    } else if (fn === OPS.restore) {
      const prev = ctmStack.pop();
      if (prev) ctm = prev;
    } else if (fn === OPS.transform) {
      if (Array.isArray(args) && args.length >= 6) {
        const nextM = args.slice(0, 6).map(Number) as PdfMatrix;
        ctm = multiplyPdfMatrix(nextM, ctm);
      }
    } else if (fn === OPS.beginText) {
      tm = [1, 0, 0, 1, 0, 0];
      tlm = [1, 0, 0, 1, 0, 0];
    } else if (fn === OPS.setLeading) {
      leading = Number(args?.[0]) || 0;
    } else if (fn === OPS.setFont) {
      fontSize = Math.abs(Number(args?.[1]) || 12);
    } else if (fn === OPS.moveText) {
      const tx = Number(args?.[0]) || 0;
      const ty = Number(args?.[1]) || 0;
      tlm = [
        tlm[0],
        tlm[1],
        tlm[2],
        tlm[3],
        tlm[4] + tx * tlm[0] + ty * tlm[2],
        tlm[5] + tx * tlm[1] + ty * tlm[3],
      ];
      tm = [...tlm];
    } else if (fn === OPS.setLeadingMoveText) {
      const tx = Number(args?.[0]) || 0;
      const ty = Number(args?.[1]) || 0;
      leading = -ty;
      tlm = [
        tlm[0],
        tlm[1],
        tlm[2],
        tlm[3],
        tlm[4] + tx * tlm[0] + ty * tlm[2],
        tlm[5] + tx * tlm[1] + ty * tlm[3],
      ];
      tm = [...tlm];
    } else if (fn === OPS.nextLine) {
      tlm = [
        tlm[0],
        tlm[1],
        tlm[2],
        tlm[3],
        tlm[4] + -leading * tlm[2],
        tlm[5] + -leading * tlm[3],
      ];
      tm = [...tlm];
    } else if (fn === OPS.setTextMatrix) {
      if (Array.isArray(args) && args.length >= 6) {
        tm = args.slice(0, 6).map(Number) as PdfMatrix;
        tlm = [...tm];
      }
    } else if (fn === OPS.showText || fn === OPS.showSpacedText) {
      showGlyphs(args?.[0]);
    } else if (
      fn === OPS.nextLineShowText ||
      fn === OPS.nextLineSetSpacingShowText
    ) {
      tlm = [
        tlm[0],
        tlm[1],
        tlm[2],
        tlm[3],
        tlm[4] + -leading * tlm[2],
        tlm[5] + -leading * tlm[3],
      ];
      tm = [...tlm];
      const glyphArg =
        args && Array.isArray(args[args.length - 1])
          ? args[args.length - 1]
          : args?.[0];
      showGlyphs(glyphArg);
    }
  }

  return out
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/ {2,}/g, " ")
    .trim();
}

async function extractPdfText(file: File): Promise<ParsedScriptResult> {
  let pdfjsLib: typeof import("pdfjs-dist");
  try {
    pdfjsLib = await import("pdfjs-dist");
    const workerModule = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
  } catch {
    throw new Error(
      "Gagal memuat pembaca PDF di browser. Coba muat ulang halaman atau unggah .txt / .docx."
    );
  }

  let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    loadingTask = pdfjsLib.getDocument({ data });
    const doc = await loadingTask.promise;
    const pageTexts: string[] = [];
    const failedPages: number[] = [];
    let partialDecodeIssue = false;

    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      try {
        const page = await doc.getPage(pageNum);

        let contentText = "";
        let contentErr = false;
        try {
          const content = await page.getTextContent();
          contentText = joinTextContentItems(content.items);
        } catch {
          contentErr = true;
        }

        let opText = "";
        let opErr = false;
        try {
          opText = await extractPdfPageFromOperatorList(page, pdfjsLib.OPS);
        } catch {
          opErr = true;
        }

        if (contentErr && opErr) {
          failedPages.push(pageNum);
          continue;
        }

        if (opErr && !contentErr) {
          partialDecodeIssue = true;
        }

        const compactContent = contentText.replace(/\s+/g, "");
        const compactOp = opText.replace(/\s+/g, "");

        // Prefer unclipped operator-list text whenever getTextContent() dropped/clipped glyphs
        // (e.g., when text extends slightly past a narrow MediaBox/CropBox).
        const chosen =
          compactOp.length > compactContent.length ? opText : contentText;

        if (chosen) {
          pageTexts.push(chosen);
        }
      } catch {
        failedPages.push(pageNum);
      }
    }

    const finalText = normalizeExtractedText(pageTexts.join("\n\n"));

    if (failedPages.length > 0 && !finalText) {
      throw new Error(
        "Gagal membaca isi file PDF. Pastikan PDF berisi teks yang bisa disalin atau gunakan .txt/.docx."
      );
    }

    const warnings: string[] = [];
    if (failedPages.length > 0) {
      warnings.push(
        `Ekstraksi PDF tidak lengkap: ${failedPages.length} dari ${doc.numPages} halaman gagal dibaca (halaman ${failedPages.join(", ")}). Periksa kembali isi naskah.`
      );
    } else if (partialDecodeIssue || finalText.includes("\uFFFD")) {
      warnings.push(
        "Ekstraksi PDF mungkin tidak lengkap karena sebagian stream atau karakter tidak dapat didekode utuh. Periksa isi naskah sebelum melanjutkan."
      );
    }

    return {
      text: finalText,
      warning: warnings.length > 0 ? warnings.join(" ") : undefined,
    };
  } catch (err) {
    const anyErr = err as { name?: string; message?: string };
    if (anyErr?.name === "PasswordException") {
      throw new Error(
        "File PDF ini dilindungi kata sandi sehingga tidak dapat dibaca. Buka kuncinya atau ekspor ke .txt/.docx."
      );
    }
    if (anyErr?.name === "InvalidPDFException") {
      throw new Error("File PDF rusak atau bukan dokumen PDF yang valid.");
    }
    if (err instanceof Error && err.message.startsWith("Gagal membaca isi file PDF")) {
      throw err;
    }
    throw new Error(
      "Gagal membaca isi file PDF. Pastikan PDF berisi teks yang bisa disalin atau gunakan .txt/.docx."
    );
  } finally {
    if (loadingTask) {
      await loadingTask.destroy().catch(() => {});
    }
  }
}

export async function parseUploadedScriptFileDetailed(
  file: File
): Promise<ParsedScriptResult> {
  if (file.size > MAX_SCRIPT_FILE_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(
      `Ukuran file (${sizeMb} MB) melebihi batas maksimum 10 MB.`
    );
  }

  if (file.size === 0) {
    throw new Error("File yang dipilih kosong (0 byte).");
  }

  const lower = file.name.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".")) : "";

  if (ext === ".doc") {
    throw new Error(
      "Format .doc lama belum didukung. Simpan ulang sebagai .docx, .pdf, atau .txt."
    );
  }

  if (!(ACCEPTED_SCRIPT_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new Error(
      `Format file "${ext || "tidak dikenal"}" tidak didukung. Gunakan PDF, DOCX, FDX, Fountain, TXT, atau MD.`
    );
  }

  if (ext === ".pdf") {
    const res = await extractPdfText(file);
    if (!res.text) {
      throw new Error(
        "PDF tidak mengandung teks yang bisa dibaca (kemungkinan PDF hasil pindaian gambar). Gunakan PDF berbasis teks atau file .txt/.docx."
      );
    }
    return res;
  }

  if (ext === ".docx") {
    const extracted = await extractDocxText(file);
    if (!extracted) {
      throw new Error("Dokumen DOCX ini tidak berisi teks naskah.");
    }
    return { text: extracted };
  }

  if (ext === ".fdx") {
    const extracted = await extractFdxText(file);
    if (!extracted) {
      throw new Error("File FDX tidak berisi paragraf dialog atau adegan.");
    }
    return { text: extracted };
  }

  // .txt, .md, .fountain
  const raw = await file.text();
  if (hasBinaryGarbage(raw)) {
    throw new Error(
      "File tidak dapat dibaca sebagai teks. Pastikan file berisi teks UTF-8 yang valid."
    );
  }
  const extracted = normalizeExtractedText(raw);
  if (!extracted) {
    throw new Error("File naskah kosong dan tidak berisi teks.");
  }
  return { text: extracted };
}

export async function parseUploadedScriptFile(file: File): Promise<string> {
  const res = await parseUploadedScriptFileDetailed(file);
  return res.text;
}
