import { Reception } from "../src/lib/reception.ts";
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

const CONFIGS = [
  { profileId: "dialup", useZip: false, chunkSize: 16, sr: 44100 },
  { profileId: "turbo", useZip: true, chunkSize: 32, sr: 44100 },
  { profileId: "ultrasonic", useZip: true, chunkSize: 32, sr: 48000 },
];

let passed = 0;
for (const preset of ACOUSTIC_PRESETS) {
  for (const cfg of CONFIGS) {
    const { profileId, useZip, chunkSize, sr } = cfg;
    const profile = MODEM_PROFILES[profileId];
    const wireBytes = useZip
      ? await compressOpenUIPayload(preset.openuiProgram)
      : new TextEncoder().encode(preset.openuiProgram);
    const frames = useZip
      ? chunkBytesToFrames(wireBytes, PACKET_TYPE.OPENUI_ZIP, chunkSize)
      : chunkTextToFrames(preset.openuiProgram, chunkSize);
    const wav = framesToWavBytes(frames, sr, profile, 0.3);
    const parsed = parseWavBytes(wav);

    const reception = new Reception();
    let result;
    const dec = new AcousticStreamDecoder(parsed.sampleRate, profile, (pkt) => {
      result = reception.accept(pkt);
    });
    // Exercise the same streaming path as WAV playback in the browser.
    for (let start = 0; start < parsed.samples.length; start += 2048) {
      dec.pushSamples(parsed.samples.subarray(start, start + 2048));
    }
    const endOk = result?.done && Boolean(result.compressed) === useZip;
    const recovered = result?.compressed
      ? await decompressOpenUIPayload(result.compressed)
      : result?.text;

    if (!endOk || dec.stats.packetsCrcError !== 0 || recovered !== preset.openuiProgram) {
      throw new Error(
        `FAIL ${preset.id} (${profileId}, zip=${useZip}): endOk=${endOk} crcErr=${dec.stats.packetsCrcError}`,
      );
    }
    const rawLen = Buffer.byteLength(preset.openuiProgram, "utf8");
    const dur = (parsed.samples.length / sr).toFixed(1);
    console.log(
      `PASS ${preset.id.padEnd(10)} zip=${String(useZip).padEnd(5)} ${profileId.padEnd(10)} ${String(wireBytes.length).padStart(3)}B wire -> ${rawLen}B OpenUI | ${String(frames.length).padStart(2)} pkts | ${dur}s @ ${sr}Hz | 0 CRC err`,
    );
    passed++;
  }
}
console.log(`\nALL ${passed}/${passed} PRESET x PROFILE x WAV ROUNDTRIPS VERIFIED (0 CRC errors)!`);
