export type BuiltInMusicPresetId =
  | "none"
  | "soft-piano"
  | "upbeat"
  | "cinematic"
  | "lofi";

export interface MusicPresetOption {
  id: BuiltInMusicPresetId;
  name: string;
  description: string;
}

export const NARRATED_MUSIC_PRESETS: MusicPresetOption[] = [
  {
    id: "none",
    name: "None",
    description: "Tanpa musik latar, hanya suara narasi.",
  },
  {
    id: "soft-piano",
    name: "Soft piano",
    description: "Akord piano hangat dan lembut untuk edukasi dan cerita.",
  },
  {
    id: "upbeat",
    name: "Upbeat",
    description: "Ritme ceria dan ringan untuk penjelas cepat.",
  },
  {
    id: "cinematic",
    name: "Cinematic",
    description: "Lapisan string dan pad dramatis penuh atmosfer.",
  },
  {
    id: "lofi",
    name: "Lo-fi",
    description: "Ketukan santai dan harmoni Rhodes hangat.",
  },
];

export function normalizeMusicPresetId(raw: unknown): BuiltInMusicPresetId | "custom" {
  if (raw === "custom") return "custom";
  if (
    raw === "none" ||
    raw === "soft-piano" ||
    raw === "upbeat" ||
    raw === "cinematic" ||
    raw === "lofi"
  ) {
    return raw;
  }
  return "soft-piano";
}

function encodeAudioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataByteLength = length * blockAlign;
  const wavBuffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(wavBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataByteLength, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(
        offset,
        sample < 0 ? sample * 0x8000 : sample * 0x7fff,
        true
      );
      offset += 2;
    }
  }

  return new Blob([wavBuffer], { type: "audio/wav" });
}

function createNoiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const buf = ctx.createBuffer(1, Math.floor(sr * seconds), sr);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    // Soft pink/brownish noise tilt
    last = (last + 0.06 * white) / 1.06;
    data[i] = last * 1.4;
  }
  return buf;
}

const cachedPresetBlobs = new Map<Exclude<BuiltInMusicPresetId, "none">, Blob>();

export async function synthesizeMusicPresetWav(
  presetId: BuiltInMusicPresetId
): Promise<Blob | null> {
  if (presetId === "none") return null;
  const cached = cachedPresetBlobs.get(presetId);
  if (cached) return cached;

  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  const sampleRate = 24000;
  const durationSec = 16;
  const ctx = new OfflineCtx(2, sampleRate * durationSec, sampleRate);

  const master = ctx.createGain();
  master.gain.value = 0.72;
  master.connect(ctx.destination);

  // Subtle cross-loop envelope fade on very edges (15ms) to prevent clicks when looped
  const applyNote = (
    freq: number,
    startTime: number,
    noteDur: number,
    gainPeak: number,
    type: OscillatorType,
    attack = 0.02,
    panVal = 0,
    filterHz = 2800
  ) => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(filterHz, startTime);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(gainPeak, startTime + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + noteDur);

    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(panVal, startTime);

    osc.connect(filter);
    filter.connect(g);
    g.connect(pan);
    pan.connect(master);

    osc.start(startTime);
    osc.stop(startTime + noteDur + 0.05);
  };

  if (presetId === "soft-piano") {
    // Warm Cadd9 -> Am7 -> Fmaj7 -> G6 arpeggio loop at 60 BPM (16s = 4 chords x 4s)
    const chords = [
      [261.63, 329.63, 392.0, 587.33],
      [220.0, 261.63, 329.63, 493.88],
      [174.61, 220.0, 261.63, 329.63],
      [196.0, 246.94, 293.66, 329.63],
    ];
    chords.forEach((chord, bar) => {
      const barStart = bar * 4;
      // Bass root sustain
      applyNote(chord[0] / 2, barStart, 3.8, 0.16, "sine", 0.04, -0.15, 900);
      // Gentle rolling 8-step arpeggio across 4 seconds
      for (let step = 0; step < 8; step++) {
        const noteFreq = chord[step % chord.length];
        const t = barStart + step * 0.5;
        const pan = (step % 2 === 0 ? -0.18 : 0.18);
        applyNote(noteFreq, t, 1.85, 0.14, "triangle", 0.015, pan, 1600);
        applyNote(noteFreq * 2, t, 0.9, 0.035, "sine", 0.01, pan, 2200);
      }
    });
  } else if (presetId === "upbeat") {
    // 120 BPM bright plucks + light rhythmic kick/shaker (32 beats in 16s)
    const beat = 0.5;
    const progression = [
      [261.63, 329.63, 392.0, 523.25],
      [196.0, 246.94, 293.66, 392.0],
      [220.0, 261.63, 329.63, 440.0],
      [174.61, 220.0, 261.63, 349.23],
    ];
    const noiseBuf = createNoiseBuffer(ctx, 0.08);
    for (let bar = 0; bar < 8; bar++) {
      const chord = progression[bar % progression.length];
      for (let b = 0; b < 4; b++) {
        const t = bar * 2 + b * beat;
        // Soft kick on 1 & 3
        if (b === 0 || b === 2) {
          const kickOsc = ctx.createOscillator();
          const kickGain = ctx.createGain();
          kickOsc.type = "sine";
          kickOsc.frequency.setValueAtTime(125, t);
          kickOsc.frequency.exponentialRampToValueAtTime(46, t + 0.12);
          kickGain.gain.setValueAtTime(0.28, t);
          kickGain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
          kickOsc.connect(kickGain);
          kickGain.connect(master);
          kickOsc.start(t);
          kickOsc.stop(t + 0.2);
        }
        // Light shaker on off-beats
        const ns = ctx.createBufferSource();
        ns.buffer = noiseBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = 5000;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(b % 2 === 1 ? 0.07 : 0.03, t + beat * 0.5);
        ng.gain.exponentialRampToValueAtTime(0.0005, t + beat * 0.5 + 0.06);
        ns.connect(hp);
        hp.connect(ng);
        ng.connect(master);
        ns.start(t + beat * 0.5);

        // Plucky chord pulse
        applyNote(chord[b % chord.length], t, 0.36, 0.14, "triangle", 0.008, b % 2 === 0 ? -0.2 : 0.2, 3200);
        applyNote(chord[(b + 2) % chord.length] * 2, t + beat * 0.5, 0.28, 0.09, "sine", 0.006, 0.12, 3600);
      }
      // Bass line
      applyNote(chord[0] / 2, bar * 2, 0.9, 0.18, "triangle", 0.01, 0, 700);
      applyNote(chord[0] / 2, bar * 2 + 1, 0.9, 0.15, "triangle", 0.01, 0, 700);
    }
  } else if (presetId === "cinematic") {
    // Lush slow swells + deep cello drone + shimmering fifths
    const chords = [
      [146.83, 220.0, 293.66, 349.23], // Dm9
      [116.54, 174.61, 233.08, 293.66], // Bbmaj7
      [130.81, 196.0, 261.63, 329.63], // C6
      [110.0, 164.81, 220.0, 277.18], // A
    ];
    chords.forEach((chord, idx) => {
      const start = idx * 4;
      // Deep warm sub drone
      applyNote(chord[0] / 2, start, 3.9, 0.22, "sawtooth", 0.7, 0, 320);
      chord.forEach((freq, nIdx) => {
        applyNote(
          freq,
          start,
          3.95,
          0.095,
          nIdx % 2 === 0 ? "sawtooth" : "triangle",
          0.85,
          (nIdx - 1.5) * 0.25,
          950
        );
      });
      // High shimmer motif
      applyNote(chord[3] * 2, start + 1.0, 2.5, 0.055, "sine", 0.35, 0.25, 2400);
    });
  } else if (presetId === "lofi") {
    // Warm Rhodes 7th chords + soft vinyl crackle + mellow boom-bap at 75 BPM (16s = 20 beats? Wait: 4 bars at 60 BPM = 16s = 4s/bar, 4 beats/bar)
    const chords = [
      [261.63, 311.13, 392.0, 466.16], // Cm7
      [233.08, 293.66, 349.23, 440.0], // Bbmaj7
      [174.61, 207.65, 261.63, 311.13], // Fm7
      [196.0, 233.08, 293.66, 349.23], // Gm7
    ];
    const vinylNoise = createNoiseBuffer(ctx, durationSec);
    const vnSrc = ctx.createBufferSource();
    vnSrc.buffer = vinylNoise;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1800;
    const vg = ctx.createGain();
    vg.gain.value = 0.025;
    vnSrc.connect(bp);
    bp.connect(vg);
    vg.connect(master);
    vnSrc.start(0);

    const drumNoise = createNoiseBuffer(ctx, 0.09);
    chords.forEach((chord, bar) => {
      const barStart = bar * 4;
      // Warm Rhodes chord strum
      chord.forEach((freq, i) => {
        applyNote(freq, barStart + i * 0.03, 3.4, 0.09, "sine", 0.04, (i - 1.5) * 0.16, 1200);
        applyNote(freq * 1.003, barStart + i * 0.03, 2.8, 0.035, "triangle", 0.04, (i - 1.5) * 0.16, 1100);
      });
      // Bass note
      applyNote(chord[0] / 2, barStart, 1.9, 0.2, "sine", 0.02, 0, 500);
      applyNote(chord[0] / 2, barStart + 2.5, 1.4, 0.16, "sine", 0.02, 0, 500);

      // Soft chill kick + snare on 4 beats
      for (let b = 0; b < 4; b++) {
        const t = barStart + b;
        if (b === 0 || b === 2) {
          const ko = ctx.createOscillator();
          const kg = ctx.createGain();
          ko.type = "sine";
          ko.frequency.setValueAtTime(95, t);
          ko.frequency.exponentialRampToValueAtTime(42, t + 0.16);
          kg.gain.setValueAtTime(0.24, t);
          kg.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
          ko.connect(kg);
          kg.connect(master);
          ko.start(t);
          ko.stop(t + 0.25);
        }
        if (b === 1 || b === 3) {
          const sn = ctx.createBufferSource();
          sn.buffer = drumNoise;
          const lp = ctx.createBiquadFilter();
          lp.type = "lowpass";
          lp.frequency.value = 1800;
          const sg = ctx.createGain();
          sg.gain.setValueAtTime(0.08, t);
          sg.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
          sn.connect(lp);
          lp.connect(sg);
          sg.connect(master);
          sn.start(t);
        }
      }
    });
  }

  const rendered = await ctx.startRendering();
  const wavBlob = encodeAudioBufferToWavBlob(rendered);
  cachedPresetBlobs.set(presetId, wavBlob);
  return wavBlob;
}
