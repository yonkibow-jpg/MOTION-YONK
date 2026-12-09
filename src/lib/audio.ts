export interface WavConversionResult {
  wavBlob: Blob;
  durationSec: number;
  sampleRate: number;
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Mengubah PCM 16-bit mono (atau WAV mentah) menjadi file WAV standar 44-byte RIFF header
 * dan menghitung durasi tepatnya dalam detik.
 */
export function pcmToWav(
  pcmBytes: Uint8Array,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): WavConversionResult {
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcmBytes.byteLength;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);

  new Uint8Array(buffer, 44).set(pcmBytes);

  const durationSec = byteRate > 0 ? dataSize / byteRate : 0;
  return {
    wavBlob: new Blob([buffer], { type: "audio/wav" }),
    durationSec,
    sampleRate,
  };
}

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

export async function measureAudioDuration(blob: Blob): Promise<number> {
  // Fast deterministic header check for WAV files
  if (blob.type.includes("wav") || blob.size > 44) {
    try {
      const headerBuf = await blob.slice(0, 64).arrayBuffer();
      const view = new DataView(headerBuf);
      const riff = String.fromCharCode(
        view.getUint8(0),
        view.getUint8(1),
        view.getUint8(2),
        view.getUint8(3)
      );
      const wave = String.fromCharCode(
        view.getUint8(8),
        view.getUint8(9),
        view.getUint8(10),
        view.getUint8(11)
      );
      if (riff === "RIFF" && wave === "WAVE") {
        const byteRate = view.getUint32(28, true);
        if (byteRate > 0) {
          // Search full buffer if data chunk isn't at offset 36
          const fullBuf = await blob.arrayBuffer();
          const fullView = new DataView(fullBuf);
          let offset = 12;
          while (offset + 8 <= fullBuf.byteLength) {
            const id = String.fromCharCode(
              fullView.getUint8(offset),
              fullView.getUint8(offset + 1),
              fullView.getUint8(offset + 2),
              fullView.getUint8(offset + 3)
            );
            const size = fullView.getUint32(offset + 4, true);
            if (id === "data") {
              return size / byteRate;
            }
            offset += 8 + size;
          }
        }
      }
    } catch {
      // Fallback to WebAudio decoding
    }
  }

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const arrBuf = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrBuf);
    return decoded.duration;
  } finally {
    await ctx.close().catch(() => {});
  }
}
