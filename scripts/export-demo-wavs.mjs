import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AcousticStreamDecoder,
  chunkBytesToFrames,
  chunkTextToFrames,
  compressOpenUIPayload,
  decompressOpenUIPayload,
  framesToWavBytes,
  MODEM_PROFILES,
  PACKET_TYPE,
  parseWavBytes,
} from "../src/lib/acousticModem.ts";
import { ACOUSTIC_PRESETS } from "../src/lib/payloads.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const docsDir = path.resolve(__dirname, "../docs");
fs.mkdirSync(docsDir, { recursive: true });

async function buildAndVerifyWav(name, presetId, profileId, chunkSize, useZip) {
  const preset = ACOUSTIC_PRESETS.find((p) => p.id === presetId);
  if (!preset) throw new Error(`Unknown preset ${presetId}`);
  const profile = MODEM_PROFILES[profileId];
  const sampleRate = profileId === "ultrasonic" ? 48000 : 44100;

  let frames;
  let wireBytes;
  if (useZip) {
    const zipBytes = await compressOpenUIPayload(preset.openuiProgram);
    wireBytes = zipBytes.length;
    frames = chunkBytesToFrames(zipBytes, PACKET_TYPE.OPENUI_ZIP, chunkSize);
  } else {
    wireBytes = Buffer.byteLength(preset.openuiProgram, "utf8");
    frames = chunkTextToFrames(preset.openuiProgram, chunkSize);
  }

  const wav = framesToWavBytes(frames, sampleRate, profile, 0.3);
  const outPath = path.join(docsDir, name);
  fs.writeFileSync(outPath, wav);

  // Round-trip verify straight from disk bytes
  const parsedWav = parseWavBytes(fs.readFileSync(outPath));
  const chunks = [];
  let sawZip = false;
  let endOk = false;
  const dec = new AcousticStreamDecoder(parsedWav.sampleRate, profile, (pkt) => {
    if (pkt.type === PACKET_TYPE.OPENUI_ZIP) {
      sawZip = true;
      chunks.push(pkt.payload);
    } else if (pkt.type === PACKET_TYPE.OPENUI_CHUNK) {
      chunks.push(pkt.payload);
    } else if (pkt.type === PACKET_TYPE.OPENUI_END) {
      endOk = true;
    }
  });
  dec.pushSamples(parsedWav.samples);
  const crcErrors = dec.stats.packetsCrcError;

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.length;
  }
  const recovered = sawZip
    ? await decompressOpenUIPayload(merged)
    : new TextDecoder().decode(merged);

  if (!endOk || crcErrors > 0 || recovered !== preset.openuiProgram) {
    throw new Error(`Round-trip failed for ${name}: endOk=${endOk} crcErrors=${crcErrors}`);
  }
  const durSec = (parsedWav.samples.length / parsedWav.sampleRate).toFixed(1);
  console.log(
    `OK ${name}: ${wav.length.toLocaleString()} bytes (${durSec}s @ ${sampleRate}Hz, ${profileId}, ${frames.length} pkts, ${wireBytes}B wire -> ${Buffer.byteLength(recovered, "utf8")}B OpenUI, 0 CRC err)`,
  );
}

await buildAndVerifyWav("apollo-dialup.wav", "apollo", "dialup", 16, false);
await buildAndVerifyWav("deaddrop-zip-turbo.wav", "deaddrop", "turbo", 32, true);
await buildAndVerifyWav("triage-zip-turbo.wav", "triage", "turbo", 32, true);
await buildAndVerifyWav("boarding-zip-ultrasonic.wav", "boarding", "ultrasonic", 32, true);
