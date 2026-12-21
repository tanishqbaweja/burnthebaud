import {
  AcousticStreamDecoder,
  chunkTextToFrames,
  MODEM_PROFILES,
  modulateFrameToPCM,
  PACKET_TYPE,
  type ModemProfileId,
} from "./acousticModem";

export type NoiseSweepPoint = {
  noiseAmp: number;
  snrLabel: string;
  dialupPct: number;
  turboPct: number;
  ultrasonicPct: number;
};

/**
 * Deterministic LCG PRNG so stress-test curves are reproducible in browser demos & tests.
 */
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

const SWEEP_SAMPLE =
  'root=Deck("AWGN","Lab",[Metric("A","1"),Metric("B","2"),Metric("C","3"),Metric("D","4"),Metric("E","5"),Metric("F","6")])';

function packetSurvivalPct(profileId: ModemProfileId, noiseAmp: number): number {
  const profile = MODEM_PROFILES[profileId];
  const sr = profileId === "ultrasonic" ? 48000 : 44100;
  const frames = chunkTextToFrames(SWEEP_SAMPLE, 16);
  const expected = frames.length;
  const rng = makeRng(20261219 + Math.round(noiseAmp * 10000));
  let okCount = 0;

  const dec = new AcousticStreamDecoder(sr, profile, (pkt) => {
    if (pkt.type === PACKET_TYPE.OPENUI_CHUNK || pkt.type === PACKET_TYPE.OPENUI_END) {
      okCount++;
    }
  });

  for (const f of frames) {
    const pcm = modulateFrameToPCM(f, sr, profile, 0.3);
    if (noiseAmp > 0) {
      for (let i = 0; i < pcm.length; i++) {
        pcm[i] = pcm[i]! + rng() * noiseAmp;
      }
    }
    dec.pushSamples(pcm);
  }
  dec.pushSamples(new Float32Array(2048));
  return Math.min(100, Math.round((okCount / Math.max(expected, 1)) * 100));
}

function ampToSnrLabel(amp: number): string {
  if (amp <= 0) return "Clean";
  // Carrier amplitude 0.30 sine RMS = 0.30/sqrt(2); uniform [-amp, amp] RMS = amp/sqrt(3)
  const snrDb = 20 * Math.log10(0.3 / Math.SQRT2 / (amp / Math.sqrt(3)));
  return `${snrDb.toFixed(1)}dB`;
}

/**
 * Sweep broadband AWGN from clean channel through negative SNR (-12.2 dB)
 * to expose the real Goertzel matched-filter waterfall curve across profiles.
 */
export function runAwgnNoiseSweep(): NoiseSweepPoint[] {
  const levels = [0, 0.4, 0.8, 1.0, 1.2, 1.5];
  return levels.map((amp) => ({
    noiseAmp: amp,
    snrLabel: ampToSnrLabel(amp),
    dialupPct: packetSurvivalPct("dialup", amp),
    turboPct: packetSurvivalPct("turbo", amp),
    ultrasonicPct: packetSurvivalPct("ultrasonic", amp),
  }));
}

export function analyzePayloadByteBudget(program: string): Array<{ id: string; comp: string; bytes: number; sharePct: number }> {
  const lines = program
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("//") && !l.startsWith("#"));
  const enc = new TextEncoder();
  const rows = lines.map((line) => {
    const m = line.match(/^(\$?[A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)/);
    return {
      id: m?.[1] || "stmt",
      comp: m?.[2] || "raw",
      bytes: enc.encode(line).length,
    };
  });
  const total = Math.max(rows.reduce((s, r) => s + r.bytes, 0), 1);
  return rows.map((r) => ({ ...r, sharePct: Math.round((r.bytes / total) * 100) }));
}

export function computeSpeedupRatio(jsonEtaSec: number | string, openuiEtaSec: number | string): string {
  const j = Number(jsonEtaSec);
  const o = Number(openuiEtaSec);
  if (!Number.isFinite(j) || !Number.isFinite(o) || j <= 0) return "1.0×";
  return `${(j / Math.max(o, 0.1)).toFixed(1)}×`;
}
