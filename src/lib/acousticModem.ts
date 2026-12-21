/**
 * Real Dual-Band 4-FSK Acoustic Modem (DSP Goertzel Demodulator + CRC-16-CCITT Framing)
 * Transmits and receives streaming OpenUI Lang packets over real speaker -> microphone audio.
 */

export type ModemProfileId = "dialup" | "turbo" | "ultrasonic";

export type ModemProfile = {
  id: ModemProfileId;
  label: string;
  description: string;
  symbolMs: number;
  lowBandHz: [number, number, number, number];
  highBandHz: [number, number, number, number];
  bps: number;
};

export const MODEM_PROFILES: Record<ModemProfileId, ModemProfile> = {
  dialup: {
    id: "dialup",
    label: "Dial-Up Classic (143 bps)",
    description: "Audible dual-tone FSK (960–2880 Hz), 28ms symbols — super resilient in noisy rooms.",
    symbolMs: 28,
    lowBandHz: [960, 1200, 1440, 1680],
    highBandHz: [2160, 2400, 2640, 2880],
    bps: Math.round((4 / 28) * 1000),
  },
  turbo: {
    id: "turbo",
    label: "Turbo Chirp (200 bps)",
    description: "Fast audible dual-tone FSK (960–2880 Hz), 20ms symbols for crisp desk demos.",
    symbolMs: 20,
    lowBandHz: [960, 1200, 1440, 1680],
    highBandHz: [2160, 2400, 2640, 2880],
    bps: Math.round((4 / 20) * 1000),
  },
  ultrasonic: {
    id: "ultrasonic",
    label: "Near-Ultrasonic (143 bps)",
    description: "High-band 16.6–19.4 kHz carriers (quiet to human ears on 48 kHz speakers/mics).",
    symbolMs: 28,
    lowBandHz: [16600, 17000, 17400, 17800],
    highBandHz: [18200, 18600, 19000, 19400],
    bps: Math.round((4 / 28) * 1000),
  },
};

export const PACKET_TYPE = {
  OPENUI_CHUNK: 0x01,
  OPENUI_END: 0x02,
  CHIRP_ACTION: 0x03,
  OPENUI_ZIP: 0x04,
} as const;

export type DecodedPacket = {
  type: number;
  seq: number;
  payload: Uint8Array;
  rawHex: string;
};

export function crc16Ccitt(data: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i]! << 8;
    for (let b = 0; b < 8; b++) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

/**
 * Packet frame layout:
 * [0xAA, 0x55, 0xB7, 0xC1, type, seq, len, ...payload(len), crcHi, crcLo]
 */
export function encodePacket(type: number, seq: number, payload: Uint8Array): Uint8Array {
  if (payload.length > 255) {
    throw new Error(`Acoustic packet payload too large (${payload.length} > 255)`);
  }
  const bodyLen = 3 + payload.length;
  const body = new Uint8Array(bodyLen);
  body[0] = type & 0xff;
  body[1] = seq & 0xff;
  body[2] = payload.length & 0xff;
  body.set(payload, 3);

  const crc = crc16Ccitt(body);
  const frame = new Uint8Array(4 + bodyLen + 2);
  frame[0] = 0xaa;
  frame[1] = 0x55;
  frame[2] = 0xb7;
  frame[3] = 0xc1;
  frame.set(body, 4);
  frame[4 + bodyLen] = (crc >> 8) & 0xff;
  frame[4 + bodyLen + 1] = crc & 0xff;
  return frame;
}

export function bytesToNibbles(bytes: Uint8Array): number[] {
  const nibbles: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    nibbles.push((b >> 4) & 0x0f, b & 0x0f);
  }
  return nibbles;
}

export function modulateFrameToPCM(
  frame: Uint8Array,
  sampleRate: number,
  profile: ModemProfile,
  gain = 0.28,
): Float32Array {
  const safeSampleRate = Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 44100;
  const safeGain = Number.isFinite(gain) ? Math.max(0.01, Math.min(0.95, gain)) : 0.28;
  const nibbles = bytesToNibbles(frame);
  const symSamples = Math.max(64, Math.round((profile.symbolMs / 1000) * safeSampleRate));
  const rampSamples = Math.max(8, Math.floor(symSamples * 0.12));
  const guardSamples = Math.round(symSamples * 0.5);
  const totalSamples = nibbles.length * symSamples + guardSamples;
  const pcm = new Float32Array(totalSamples);

  let phaseLow = 0;
  let phaseHigh = 0;
  const twoPi = Math.PI * 2;

  for (let sIdx = 0; sIdx < nibbles.length; sIdx++) {
    const nib = nibbles[sIdx]!;
    const fLow = profile.lowBandHz[nib & 0x03]!;
    const fHigh = profile.highBandHz[(nib >> 2) & 0x03]!;
    const dPhaseLow = (twoPi * fLow) / safeSampleRate;
    const dPhaseHigh = (twoPi * fHigh) / safeSampleRate;
    const offset = sIdx * symSamples;

    for (let i = 0; i < symSamples; i++) {
      let env = 1;
      if (i < rampSamples) {
        env = 0.5 * (1 - Math.cos((Math.PI * i) / rampSamples));
      } else if (i >= symSamples - rampSamples) {
        const rem = symSamples - 1 - i;
        env = 0.5 * (1 - Math.cos((Math.PI * rem) / rampSamples));
      }
      pcm[offset + i] = safeGain * env * 0.5 * (Math.sin(phaseLow) + Math.sin(phaseHigh));
      phaseLow = (phaseLow + dPhaseLow) % twoPi;
      phaseHigh = (phaseHigh + dPhaseHigh) % twoPi;
    }
  }

  return pcm;
}

export function chunkTextToFrames(
  text: string,
  chunkSize = 18,
  startSeq = 0,
): Uint8Array[] {
  const step = Number.isFinite(chunkSize) && chunkSize > 0 ? Math.min(255, Math.floor(chunkSize)) : 18;
  const bytes = new TextEncoder().encode(text);
  const frames: Uint8Array[] = [];
  let seq = startSeq & 0xff;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.slice(i, i + step);
    frames.push(encodePacket(PACKET_TYPE.OPENUI_CHUNK, seq, slice));
    seq = (seq + 1) & 0xff;
  }
  frames.push(encodePacket(PACKET_TYPE.OPENUI_END, seq, new Uint8Array(0)));
  return frames;
}

/**
 * Compute Goertzel normalized power at `targetFreq` over `samples[start..start+length]`.
 */
export function goertzelPower(
  samples: Float32Array,
  start: number,
  length: number,
  targetFreq: number,
  sampleRate: number,
): number {
  const safeStart = Math.max(0, start);
  const end = Math.min(samples.length, safeStart + length);
  const n = end - safeStart;
  if (n <= 1 || !Number.isFinite(sampleRate) || sampleRate <= 0) return 0;
  const omega = (2 * Math.PI * targetFreq) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (let i = safeStart; i < end; i++) {
    // Hann window over inner symbol minimizes adjacent leakage
    const rel = i - safeStart;
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * rel) / (n - 1)));
    s0 = samples[i]! * w + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const real = s1 - s2 * Math.cos(omega);
  const imag = s2 * Math.sin(omega);
  return (real * real + imag * imag) / (n * n);
}

export type SymbolAnalysis = {
  nibble: number;
  lowIndex: number;
  highIndex: number;
  lowPowers: [number, number, number, number];
  highPowers: [number, number, number, number];
  confidence: number;
  snrDb: number;
};

export function analyzeSymbolWindow(
  samples: Float32Array,
  start: number,
  length: number,
  sampleRate: number,
  profile: ModemProfile,
): SymbolAnalysis {
  const lowPowers: [number, number, number, number] = [0, 0, 0, 0];
  const highPowers: [number, number, number, number] = [0, 0, 0, 0];

  for (let i = 0; i < 4; i++) {
    lowPowers[i] = goertzelPower(samples, start, length, profile.lowBandHz[i]!, sampleRate);
    highPowers[i] = goertzelPower(samples, start, length, profile.highBandHz[i]!, sampleRate);
  }

  let lowIdx = 0;
  let lowSecond = 0;
  for (let i = 1; i < 4; i++) {
    if (lowPowers[i]! > lowPowers[lowIdx]!) {
      lowSecond = lowPowers[lowIdx]!;
      lowIdx = i;
    } else if (lowPowers[i]! > lowSecond) {
      lowSecond = lowPowers[i]!;
    }
  }
  if (lowIdx === 0) lowSecond = Math.max(lowPowers[1]!, lowPowers[2]!, lowPowers[3]!);

  let highIdx = 0;
  let highSecond = 0;
  for (let i = 1; i < 4; i++) {
    if (highPowers[i]! > highPowers[highIdx]!) {
      highSecond = highPowers[highIdx]!;
      highIdx = i;
    } else if (highPowers[i]! > highSecond) {
      highSecond = highPowers[i]!;
    }
  }
  if (highIdx === 0) highSecond = Math.max(highPowers[1]!, highPowers[2]!, highPowers[3]!);

  const lowPeak = lowPowers[lowIdx]!;
  const highPeak = highPowers[highIdx]!;
  const eps = 1e-10;
  const lowRatio = lowPeak / (lowSecond + eps);
  const highRatio = highPeak / (highSecond + eps);
  const minRatio = Math.min(lowRatio, highRatio);
  const minPower = Math.min(lowPeak, highPeak);
  const confidence = minPower > 1e-7 ? minRatio : 0;
  const snrDb = minPower > 1e-7 ? Math.round(10 * Math.log10(Math.max(1, minRatio)) * 10) / 10 : 0;

  return {
    nibble: (highIdx << 2) | lowIdx,
    lowIndex: lowIdx,
    highIndex: highIdx,
    lowPowers,
    highPowers,
    confidence,
    snrDb,
  };
}

export type DecoderStats = {
  packetsOk: number;
  packetsCrcError: number;
  bytesReceived: number;
  locked: boolean;
  lastSignalLevel: number;
  lastAnalysis: SymbolAnalysis | null;
};

/**
 * Stateful streaming acoustic demodulator.
 * Searches for [0xB, 0x7, 0xC, 0x1] magic nibbles using quarter-symbol sliding sync,
 * locks phase to peak Goertzel confidence, and emits CRC-verified OpenUI packets.
 */
export class AcousticStreamDecoder {
  private buffer = new Float32Array(0);
  private sampleRate: number;
  private profile: ModemProfile;
  private onPacket: (pkt: DecodedPacket) => void;
  public stats: DecoderStats = {
    packetsOk: 0,
    packetsCrcError: 0,
    bytesReceived: 0,
    locked: false,
    lastSignalLevel: 0,
    lastAnalysis: null,
  };

  constructor(
    sampleRate: number,
    profile: ModemProfile,
    onPacket: (pkt: DecodedPacket) => void,
  ) {
    this.sampleRate = sampleRate;
    this.profile = profile;
    this.onPacket = onPacket;
  }

  setProfile(profile: ModemProfile): void {
    this.profile = profile;
  }

  reset(): void {
    this.buffer = new Float32Array(0);
    this.stats = {
      packetsOk: 0,
      packetsCrcError: 0,
      bytesReceived: 0,
      locked: false,
      lastSignalLevel: 0,
      lastAnalysis: null,
    };
  }

  pushSamples(chunk: Float32Array): void {
    let peak = 0;
    for (let i = 0; i < chunk.length; i++) {
      const a = Math.abs(chunk[i]!);
      if (a > peak) peak = a;
    }
    this.stats.lastSignalLevel = peak;

    const merged = new Float32Array(this.buffer.length + chunk.length);
    merged.set(this.buffer, 0);
    merged.set(chunk, this.buffer.length);
    this.buffer = merged;

    this.processBuffer();
  }

  private processBuffer(): void {
    const symLen = Math.max(64, Math.round((this.profile.symbolMs / 1000) * this.sampleRate));
    const step = Math.max(16, Math.floor(symLen / 4));
    const magic = [0x0b, 0x07, 0x0c, 0x01]; // 0xB7, 0xC1
    let pos = 0;

    while (pos + symLen * 14 <= this.buffer.length) {
      const probe = analyzeSymbolWindow(this.buffer, pos, symLen, this.sampleRate, this.profile);
      this.stats.lastAnalysis = probe;

      if (probe.nibble === magic[0] && probe.confidence >= 1.7) {
        // Check magic sequence at +1S, +2S, +3S and refine fine phase offset
        let bestOffset = 0;
        let bestScore = -1;

        for (let fine = -step; fine <= step; fine += Math.max(8, Math.floor(step / 2))) {
          const base = pos + fine;
          if (base < 0 || base + symLen * 4 > this.buffer.length) continue;
          let matched = true;
          let score = 0;
          for (let m = 0; m < 4; m++) {
            const sym = analyzeSymbolWindow(
              this.buffer,
              base + m * symLen,
              symLen,
              this.sampleRate,
              this.profile,
            );
            if (sym.nibble !== magic[m] || sym.confidence < 1.5) {
              matched = false;
              break;
            }
            score += sym.confidence;
          }
          if (matched && score > bestScore) {
            bestScore = score;
            bestOffset = fine;
          }
        }

        if (bestScore > 0) {
          const frameStart = pos + bestOffset;
          const headerStart = frameStart + 4 * symLen;
          // Need 6 nibbles (3 bytes: type, seq, len)
          if (headerStart + 6 * symLen > this.buffer.length) {
            this.stats.locked = true;
            break;
          }

          const readByte = (byteIdx: number): number => {
            const n0 = analyzeSymbolWindow(
              this.buffer,
              headerStart + byteIdx * 2 * symLen,
              symLen,
              this.sampleRate,
              this.profile,
            );
            const n1 = analyzeSymbolWindow(
              this.buffer,
              headerStart + (byteIdx * 2 + 1) * symLen,
              symLen,
              this.sampleRate,
              this.profile,
            );
            return ((n0.nibble & 0x0f) << 4) | (n1.nibble & 0x0f);
          };

          const pktType = readByte(0);
          const pktSeq = readByte(1);
          const pktLen = readByte(2);

          if (pktLen > 96) {
            // Unlikely payload length -> false lock, advance
            pos += step;
            continue;
          }

          const totalFrameBytes = 3 + pktLen + 2;
          const totalNeedSamples = headerStart + totalFrameBytes * 2 * symLen;
          if (totalNeedSamples > this.buffer.length) {
            // Wait for rest of packet audio samples to arrive
            this.stats.locked = true;
            break;
          }

          const body = new Uint8Array(3 + pktLen);
          body[0] = pktType;
          body[1] = pktSeq;
          body[2] = pktLen;
          for (let b = 0; b < pktLen; b++) {
            body[3 + b] = readByte(3 + b);
          }
          const rxCrc = (readByte(3 + pktLen) << 8) | readByte(3 + pktLen + 1);
          const calcCrc = crc16Ccitt(body);

          if (rxCrc === calcCrc) {
            this.stats.packetsOk++;
            this.stats.bytesReceived += pktLen;
            this.stats.locked = false;
            const payload = body.slice(3);
            const fullFrame = new Uint8Array(4 + body.length + 2);
            fullFrame[0] = 0xaa;
            fullFrame[1] = 0x55;
            fullFrame[2] = 0xb7;
            fullFrame[3] = 0xc1;
            fullFrame.set(body, 4);
            fullFrame[4 + body.length] = (rxCrc >> 8) & 0xff;
            fullFrame[4 + body.length + 1] = rxCrc & 0xff;
            const rawHex = Array.from(fullFrame)
              .map((v) => v.toString(16).padStart(2, "0"))
              .join(" ");
            this.onPacket({ type: pktType, seq: pktSeq, payload, rawHex });
            pos = totalNeedSamples;
            continue;
          } else {
            this.stats.packetsCrcError++;
            this.stats.locked = false;
            pos += step;
            continue;
          }
        }
      }

      pos += step;
    }

    if (pos > 0) {
      this.buffer = this.buffer.slice(pos);
    }
    const maxSamples = Math.max(this.sampleRate * 6, 48000 * 6);
    if (this.buffer.length > maxSamples) {
      this.buffer = this.buffer.slice(this.buffer.length - maxSamples);
    }
  }
}

function synthesizeHandshakePCM(sampleRate: number, gain: number): Float32Array {
  const total = Math.round(sampleRate * 0.76);
  const out = new Float32Array(total);
  const twoPi = Math.PI * 2;
  const ansEnd = Math.round(sampleRate * 0.28);
  const ramp = Math.max(8, Math.round(sampleRate * 0.02));
  let phase = 0;
  // Stage 1: 2100 Hz V.34 ANS tone
  for (let i = 0; i < ansEnd; i++) {
    let env = 1;
    if (i < ramp) env = i / ramp;
    else if (i >= ansEnd - ramp) env = (ansEnd - 1 - i) / ramp;
    out[i] = gain * 0.55 * env * Math.sin(phase);
    phase = (phase + (twoPi * 2100) / sampleRate) % twoPi;
  }
  // Stage 2: 1200/2400 Hz sync alternating chirp + sweep
  phase = 0;
  const bodyLen = Math.max(1, total - ansEnd);
  for (let j = 0; j < bodyLen; j++) {
    const t = j / sampleRate;
    const freq =
      t < 0.08
        ? 1200
        : t < 0.16
          ? 2400
          : t < 0.24
            ? 1200
            : t < 0.36
              ? 1200 + ((t - 0.24) / 0.12) * 1400
              : 2600 - ((t - 0.36) / Math.max(0.01, bodyLen / sampleRate - 0.36)) * 1200;
    let env = 1;
    if (j < ramp) env = j / ramp;
    else if (j >= bodyLen - ramp) env = (bodyLen - 1 - j) / ramp;
    out[ansEnd + j] = gain * 0.65 * env * Math.sin(phase);
    phase = (phase + (twoPi * Math.max(200, freq)) / sampleRate) % twoPi;
  }
  return out;
}

/**
 * Encode one or more modem frames into a standard 16-bit PCM mono WAV byte buffer.
 */
export function framesToWavBytes(
  frames: Uint8Array[],
  sampleRate = 48000,
  profile: ModemProfile = MODEM_PROFILES.dialup,
  gain = 0.32,
  includeHandshake = false,
): Uint8Array {
  const safeSampleRate = Number.isFinite(sampleRate) && sampleRate >= 8000 ? Math.round(sampleRate) : 48000;
  const safeGain = Number.isFinite(gain) ? Math.max(0.05, Math.min(0.9, gain)) : 0.32;
  const handshake = includeHandshake ? synthesizeHandshakePCM(safeSampleRate, safeGain) : new Float32Array(0);
  const leadSilence = Math.round(safeSampleRate * 0.12);
  const tailSilence = Math.round(safeSampleRate * 0.25);
  const pcms = frames.map((f) => modulateFrameToPCM(f, safeSampleRate, profile, safeGain));
  const bodySamples = pcms.reduce((sum, arr) => sum + arr.length, 0);
  const totalSamples = handshake.length + leadSilence + bodySamples + tailSilence;
  const dataBytes = totalSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);

  const writeAscii = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, safeSampleRate, true);
  view.setUint32(28, safeSampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  let writeIdx = 44;
  for (let i = 0; i < handshake.length; i++) {
    const clamped = Math.max(-1, Math.min(1, handshake[i]!));
    view.setInt16(writeIdx, Math.round(clamped * 32767), true);
    writeIdx += 2;
  }
  writeIdx += leadSilence * 2;
  for (const pcm of pcms) {
    for (let i = 0; i < pcm.length; i++) {
      const clamped = Math.max(-1, Math.min(1, pcm[i]!));
      view.setInt16(writeIdx, Math.round(clamped * 32767), true);
      writeIdx += 2;
    }
  }
  return new Uint8Array(buf);
}

/**
 * Parse a 16-bit PCM or 32-bit IEEE float RIFF/WAVE file into mono Float32 samples.
 */
export function parseWavBytes(wavBytes: Uint8Array): { sampleRate: number; samples: Float32Array } {
  if (wavBytes.length < 44) {
    throw new Error("WAV file too short");
  }
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  const tag = (off: number) =>
    String.fromCharCode(view.getUint8(off), view.getUint8(off + 1), view.getUint8(off + 2), view.getUint8(off + 3));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") {
    throw new Error("Unsupported audio file (expected RIFF/WAVE)");
  }

  let sampleRate = 48000;
  let channels = 1;
  let bitsPerSample = 16;
  let audioFormat = 1;
  let hasFmt = false;
  let dataStart = -1;
  let dataLen = 0;

  let off = 12;
  while (off + 8 <= wavBytes.length) {
    const id = tag(off);
    const size = view.getUint32(off + 4, true);
    const bodyOff = off + 8;
    if (id === "fmt " && size >= 16 && bodyOff + 16 <= wavBytes.length) {
      audioFormat = view.getUint16(bodyOff, true);
      channels = view.getUint16(bodyOff + 2, true);
      sampleRate = view.getUint32(bodyOff + 4, true);
      bitsPerSample = view.getUint16(bodyOff + 14, true);
      hasFmt = true;
    } else if (id === "data" && dataStart < 0) {
      dataStart = bodyOff;
      dataLen = Math.min(size, wavBytes.length - bodyOff);
    }
    if (hasFmt && dataStart >= 0) {
      break;
    }
    off = bodyOff + size + (size % 2);
  }

  if (dataStart < 0 || dataLen <= 0) {
    throw new Error("WAV file contains no audio data chunk");
  }
  if (!Number.isFinite(channels) || channels < 1 || channels > 8) {
    throw new Error(`Unsupported WAV channel count (${channels})`);
  }
  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error(`Unsupported WAV audio format (${audioFormat}; expected PCM or IEEE float)`);
  }
  if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new Error(`Unsupported WAV sample rate (${sampleRate} Hz)`);
  }
  if (![8, 16, 24, 32].includes(bitsPerSample)) {
    throw new Error(`Unsupported WAV bit depth (${bitsPerSample}-bit)`);
  }
  if (audioFormat === 3 && bitsPerSample !== 32) {
    throw new Error(`Unsupported IEEE float WAV bit depth (${bitsPerSample}-bit; expected 32-bit float)`);
  }

  const bytesPerFrame = channels * (bitsPerSample / 8);
  const frameCount = Math.floor(dataLen / bytesPerFrame);
  if (frameCount > sampleRate * 180) {
    throw new Error("WAV recording exceeds 180-second safety limit");
  }
  const samples = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      const sOff = dataStart + i * bytesPerFrame + ch * (bitsPerSample / 8);
      if (audioFormat === 3 && bitsPerSample === 32) {
        sum += view.getFloat32(sOff, true);
      } else if (audioFormat === 1 && bitsPerSample === 32) {
        sum += view.getInt32(sOff, true) / 2147483648;
      } else if (bitsPerSample === 24) {
        const b0 = view.getUint8(sOff);
        const b1 = view.getUint8(sOff + 1);
        const b2 = view.getUint8(sOff + 2);
        let val = b0 | (b1 << 8) | (b2 << 16);
        if (val & 0x800000) val |= ~0xffffff;
        sum += val / 8388608;
      } else if (bitsPerSample === 16) {
        sum += view.getInt16(sOff, true) / 32768;
      } else if (bitsPerSample === 8) {
        sum += (view.getUint8(sOff) - 128) / 128;
      }
    }
    const avg = sum / channels;
    samples[i] = Number.isFinite(avg) ? avg : 0;
  }

  return { sampleRate, samples };
}

const MAX_DECOMPRESSED_BYTES = 256 * 1024;

/**
 * Compress UTF-8 OpenUI Lang bytes via native Web CompressionStream("deflate-raw").
 */
export async function compressOpenUIPayload(text: string): Promise<Uint8Array> {
  const input = new TextEncoder().encode(text);
  if (typeof CompressionStream === "undefined") return input;
  const cs = new CompressionStream("deflate-raw");
  // Start draining readable side BEFORE writing/closing to prevent Chromium backpressure deadlock
  // and avoid unhandled rejections if either side fails.
  const bufPromise = new Response(cs.readable).arrayBuffer();
  const writer = cs.writable.getWriter();
  const writePromise = (async () => {
    try {
      await writer.write(new Uint8Array(input));
      await writer.close();
    } catch (err) {
      await writer.abort(err).catch(() => undefined);
      throw err;
    }
  })();
  const [, buf] = await Promise.all([writePromise, bufPromise]);
  return new Uint8Array(buf);
}

/**
 * Decompress raw DEFLATE bytes received across `PACKET_TYPE.OPENUI_ZIP` acoustic frames.
 * Enforces a 256 KB output cap to guard against decompression bombs from untrusted WAV/URL payloads.
 */
export async function decompressOpenUIPayload(data: Uint8Array): Promise<string> {
  if (typeof DecompressionStream === "undefined") {
    if (data.byteLength > MAX_DECOMPRESSED_BYTES) {
      throw new Error(`Payload exceeds ${MAX_DECOMPRESSED_BYTES} byte safety limit`);
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(data);
  }
  const ds = new DecompressionStream("deflate-raw");
  const reader = ds.readable.getReader();
  const writer = ds.writable.getWriter();
  let abortedForSize = false;

  const writePromise = (async () => {
    try {
      await writer.write(new Uint8Array(data));
      await writer.close();
    } catch (err) {
      if (!abortedForSize) {
        writer.abort(err).catch(() => undefined);
        throw err;
      }
    }
  })();

  const readPromise = (async () => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > MAX_DECOMPRESSED_BYTES) {
          abortedForSize = true;
          // Cancel reader first (never await writer.abort while writer.write is in flight,
          // which would deadlock on Web Streams backpressure).
          reader.cancel().catch(() => undefined);
          writer.abort(new Error("Decompressed payload exceeded limit")).catch(() => undefined);
          throw new Error(`Decompressed payload exceeds ${MAX_DECOMPRESSED_BYTES} byte safety limit`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  })();

  const [, merged] = await Promise.all([writePromise, readPromise]);
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

export function chunkBytesToFrames(
  bytes: Uint8Array,
  packetType: number,
  chunkSize = 18,
  startSeq = 0,
): Uint8Array[] {
  const step = Number.isFinite(chunkSize) && chunkSize > 0 ? Math.min(255, Math.floor(chunkSize)) : 18;
  const frames: Uint8Array[] = [];
  let seq = startSeq & 0xff;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.slice(i, i + step);
    frames.push(encodePacket(packetType, seq, slice));
    seq = (seq + 1) & 0xff;
  }
  frames.push(encodePacket(PACKET_TYPE.OPENUI_END, seq, new Uint8Array(0)));
  return frames;
}
