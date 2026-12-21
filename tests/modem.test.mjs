import assert from "node:assert/strict";
import test from "node:test";
import { createParser, createStreamingParser } from "@openuidev/lang-core";
import { compilePromptToAcousticOpenUI, estimateEquivalentJsonBytes } from "../src/lib/acousticCompiler.ts";
import {
  AcousticStreamDecoder,
  chunkBytesToFrames,
  chunkTextToFrames,
  compressOpenUIPayload,
  decompressOpenUIPayload,
  encodePacket,
  framesToWavBytes,
  goertzelPower,
  MODEM_PROFILES,
  modulateFrameToPCM,
  PACKET_TYPE,
  parseWavBytes,
} from "../src/lib/acousticModem.ts";
import { POST as generatePost } from "../src/app/api/generate/route.ts";
import { buildAcousticSystemPrompt, ACOUSTIC_SPEC } from "../src/lib/acousticPrompt.ts";
import { analyzePayloadByteBudget, computeSpeedupRatio, runAwgnNoiseSweep } from "../src/lib/modemBenchmark.ts";
import { ACOUSTIC_ALLOWED_COMPONENTS, auditAcousticProgram } from "../src/lib/modemSecurity.ts";
import { decodeAcousticPayloadHash, encodeAcousticPayloadHash } from "../src/lib/payloadLink.ts";
import { ACOUSTIC_PRESETS } from "../src/lib/payloads.ts";

function buildAcousticSchema() {
  const defs = {
    Deck: {
      type: "object",
      properties: {
        title: { type: "string" },
        subtitle: { type: "string" },
        children: { type: "array" },
      },
      required: ["title", "subtitle", "children"],
    },
    Row: { type: "object", properties: { items: { type: "array" } }, required: ["items"] },
    Metric: {
      type: "object",
      properties: { label: { type: "string" }, value: { type: "string" }, delta: { type: "string" } },
      required: ["label", "value"],
    },
    Banner: {
      type: "object",
      properties: {
        level: { type: "string", enum: ["critical", "ok", "info"] },
        message: { type: "string" },
      },
      required: ["level", "message"],
    },
    Bar: {
      type: "object",
      properties: {
        title: { type: "string" },
        labels: { type: "array", items: { type: "string" } },
        values: { type: "array", items: { type: "number" } },
      },
      required: ["title", "labels", "values"],
    },
    Sparkline: {
      type: "object",
      properties: {
        title: { type: "string" },
        values: { type: "array", items: { type: "number" } },
      },
      required: ["title", "values"],
    },
    Gauge: {
      type: "object",
      properties: {
        label: { type: "string" },
        pct: { type: "number" },
      },
      required: ["label", "pct"],
    },
    Checklist: {
      type: "object",
      properties: {
        title: { type: "string" },
        items: { type: "array", items: { type: "string" } },
      },
      required: ["title", "items"],
    },
    ChirpBtn: {
      type: "object",
      properties: {
        label: { type: "string" },
        actionId: { type: "string" },
        variant: { type: "string", enum: ["primary", "secondary", "danger"] },
      },
      required: ["label", "actionId"],
    },
  };
  return {
    properties: Object.fromEntries(Object.keys(defs).map((k) => [k, { $ref: `#/$defs/${k}` }])),
    $defs: defs,
  };
}

test("all acoustic presets parse cleanly in OpenUI Lang 1.0", () => {
  const parser = createParser(buildAcousticSchema(), ACOUSTIC_SPEC.root);
  for (const preset of ACOUSTIC_PRESETS) {
    for (const prog of [preset.openuiProgram, preset.chirpFollowUpProgram]) {
      const res = parser.parse(prog);
      assert.ok(res.root, `${preset.id}: root failed`);
      assert.equal(res.meta.errors.length, 0, `${preset.id} errors: ${JSON.stringify(res.meta.errors)}`);
      assert.equal(res.meta.unresolved.length, 0);
      assert.equal(res.meta.orphaned.length, 0);
    }
  }
});

for (const profileId of ["dialup", "turbo", "ultrasonic"]) {
  test(`end-to-end PCM modulation -> AWGN noise -> Goertzel decode -> OpenUI stream (${profileId})`, () => {
    const sampleRate = 48000;
    const profile = MODEM_PROFILES[profileId];
    const preset = ACOUSTIC_PRESETS[0];
    const frames = chunkTextToFrames(preset.openuiProgram, 20);

    const decodedChunks = [];
    let endSeen = false;
    const decoder = new AcousticStreamDecoder(sampleRate, profile, (pkt) => {
      if (pkt.type === PACKET_TYPE.OPENUI_CHUNK) decodedChunks.push(pkt.payload);
      if (pkt.type === PACKET_TYPE.OPENUI_END) endSeen = true;
    });

    // Leading silence with arbitrary non-aligned offset (proves phase sync lock works!)
    decoder.pushSamples(new Float32Array(731));

    for (const frame of frames) {
      const pcm = modulateFrameToPCM(frame, sampleRate, profile, 0.35);
      // Add deterministic pseudo-noise
      for (let i = 0; i < pcm.length; i++) {
        pcm[i] = pcm[i] + Math.sin(i * 1.7) * 0.025;
      }
      // Feed in realistic 1024-sample audio callback chunks
      for (let off = 0; off < pcm.length; off += 1024) {
        decoder.pushSamples(pcm.slice(off, off + 1024));
      }
    }
    decoder.pushSamples(new Float32Array(4096));

    assert.equal(endSeen, true, `${profileId}: EOF frame not decoded`);
    assert.equal(decoder.stats.packetsCrcError, 0);

    const merged = Buffer.concat(decodedChunks.map((c) => Buffer.from(c))).toString("utf8");
    assert.equal(merged, preset.openuiProgram);

    const sp = createStreamingParser(buildAcousticSchema(), ACOUSTIC_SPEC.root);
    const parsed = sp.push(merged, true);
    assert.ok(parsed.root);
    assert.equal(parsed.meta.errors.length, 0);
  });
}

test("reverse acoustic chirp-back action packet decodes intact", () => {
  const sampleRate = 48000;
  const profile = MODEM_PROFILES.dialup;
  const rx = [];
  const decoder = new AcousticStreamDecoder(sampleRate, profile, (pkt) => rx.push(pkt));

  const frame = encodePacket(PACKET_TYPE.CHIRP_ACTION, 42, new TextEncoder().encode("GO_BURN"));
  const pcm = modulateFrameToPCM(frame, sampleRate, profile, 0.3);
  decoder.pushSamples(new Float32Array(500));
  decoder.pushSamples(pcm);
  decoder.pushSamples(new Float32Array(2000));

  assert.equal(rx.length, 1);
  assert.equal(rx[0].type, PACKET_TYPE.CHIRP_ACTION);
  assert.equal(rx[0].seq, 42);
  assert.equal(new TextDecoder().decode(rx[0].payload), "GO_BURN");
  const expectedHex = Array.from(frame)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join(" ");
  assert.equal(rx[0].rawHex, expectedHex, "RX rawHex must match complete wire frame [SYNC][HDR][PAYLOAD][CRC-16]");
});

test("RIFF/WAVE export -> parseWavBytes -> Goertzel decoder recovers full OpenUI program", () => {
  const sampleRate = 48000;
  const profile = MODEM_PROFILES.turbo;
  const preset = ACOUSTIC_PRESETS[ACOUSTIC_PRESETS.length - 1];
  const frames = chunkTextToFrames(preset.openuiProgram, 16);
  const wavBytes = framesToWavBytes(frames, sampleRate, profile, 0.32);
  const parsedWav = parseWavBytes(wavBytes);
  assert.equal(parsedWav.sampleRate, sampleRate);

  const chunks = [];
  let eof = false;
  const decoder = new AcousticStreamDecoder(parsedWav.sampleRate, profile, (pkt) => {
    if (pkt.type === PACKET_TYPE.OPENUI_CHUNK) chunks.push(pkt.payload);
    if (pkt.type === PACKET_TYPE.OPENUI_END) eof = true;
  });
  for (let off = 0; off < parsedWav.samples.length; off += 2048) {
    decoder.pushSamples(parsedWav.samples.slice(off, off + 2048));
  }
  assert.equal(eof, true);
  assert.equal(decoder.stats.packetsCrcError, 0);
  const recovered = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
  assert.equal(recovered, preset.openuiProgram);
});

test("buildAcousticSystemPrompt includes all 9 acoustic components including Gauge and Checklist", () => {
  const prompt = buildAcousticSystemPrompt();
  for (const name of ["Deck", "Row", "Metric", "Banner", "Bar", "Sparkline", "Gauge", "Checklist", "ChirpBtn"]) {
    assert.ok(prompt.includes(name), `acoustic prompt missing ${name}`);
  }
});

test("zero-key acoustic compiler compiles custom prompt to valid OpenUI Lang 1.0", () => {
  const compiled = compilePromptToAcousticOpenUI(
    "Reactor alert: CoreTemp 415C Coolant 92% Trigger purge",
    ACOUSTIC_PRESETS[0],
  );
  const parser = createParser(buildAcousticSchema(), ACOUSTIC_SPEC.root);
  for (const prog of [compiled.openuiProgram, compiled.followUpProgram]) {
    const res = parser.parse(prog);
    assert.ok(res.root);
    assert.equal(res.meta.errors.length, 0);
  }
  const ouiBytes = new TextEncoder().encode(compiled.openuiProgram).length;
  assert.ok(estimateEquivalentJsonBytes(compiled.openuiProgram) > ouiBytes);
});

test("44.1 kHz quiet signal + corrupted frame CRC rejection resyncs cleanly", () => {
  const sampleRate = 44100;
  const profile = MODEM_PROFILES.dialup;
  const okFrames = [];
  const decoder = new AcousticStreamDecoder(sampleRate, profile, (pkt) => okFrames.push(pkt));

  const badFrame = encodePacket(PACKET_TYPE.OPENUI_CHUNK, 1, new TextEncoder().encode("corrupt-data"));
  badFrame[7] ^= 0xff; // Force CRC mismatch
  const goodFrame = encodePacket(PACKET_TYPE.OPENUI_CHUNK, 2, new TextEncoder().encode("recovered!"));

  // Quiet mic gain (0.08) + silence guard + good frame after corrupted frame
  decoder.pushSamples(new Float32Array(321));
  decoder.pushSamples(modulateFrameToPCM(badFrame, sampleRate, profile, 0.08));
  decoder.pushSamples(new Float32Array(800));
  decoder.pushSamples(modulateFrameToPCM(goodFrame, sampleRate, profile, 0.08));
  decoder.pushSamples(new Float32Array(3000));

  assert.ok(decoder.stats.packetsCrcError >= 1, "expected corrupted frame to be rejected by CRC-16");
  assert.equal(okFrames.length, 1);
  assert.equal(new TextDecoder().decode(okFrames[0].payload), "recovered!");
});

test("32-byte fast framing achieves higher payload efficiency across all 3 modem profiles", () => {
  const preset = ACOUSTIC_PRESETS[0];
  for (const profileId of ["dialup", "turbo", "ultrasonic"]) {
    const profile = MODEM_PROFILES[profileId];
    const frames16 = chunkTextToFrames(preset.openuiProgram, 16);
    const frames32 = chunkTextToFrames(preset.openuiProgram, 32);
    assert.ok(frames32.length < frames16.length, `${profileId}: expected fewer 32B frames than 16B frames`);

    const chunks = [];
    let eof = false;
    const decoder = new AcousticStreamDecoder(48000, profile, (pkt) => {
      if (pkt.type === PACKET_TYPE.OPENUI_CHUNK) chunks.push(pkt.payload);
      if (pkt.type === PACKET_TYPE.OPENUI_END) eof = true;
    });
    for (const f of frames32) {
      decoder.pushSamples(modulateFrameToPCM(f, 48000, profile, 0.3));
    }
    decoder.pushSamples(new Float32Array(2048));
    assert.equal(eof, true, `${profileId}: 32B EOF missing`);
    assert.equal(decoder.stats.packetsCrcError, 0);
    assert.equal(Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8"), preset.openuiProgram);
  }
});

test("Acoustic-Zip (deflate-raw) compresses OpenUI and survives audio roundtrip", async () => {
  const preset = ACOUSTIC_PRESETS[ACOUSTIC_PRESETS.length - 1];
  const rawLen = new TextEncoder().encode(preset.openuiProgram).length;
  const compressed = await compressOpenUIPayload(preset.openuiProgram);
  assert.ok(compressed.length < rawLen, `expected deflate-raw (${compressed.length}B) < raw (${rawLen}B)`);

  const profile = MODEM_PROFILES.turbo;
  const frames = chunkBytesToFrames(compressed, PACKET_TYPE.OPENUI_ZIP, 32);
  const rx = [];
  let eof = false;
  const dec = new AcousticStreamDecoder(48000, profile, (pkt) => {
    if (pkt.type === PACKET_TYPE.OPENUI_ZIP) rx.push(pkt.payload);
    if (pkt.type === PACKET_TYPE.OPENUI_END) eof = true;
  });
  for (const f of frames) {
    dec.pushSamples(modulateFrameToPCM(f, 48000, profile, 0.3));
  }
  dec.pushSamples(new Float32Array(2048));
  assert.equal(eof, true);
  assert.equal(dec.stats.packetsCrcError, 0);

  const restored = await decompressOpenUIPayload(new Uint8Array(Buffer.concat(rx.map((b) => Buffer.from(b)))));
  assert.equal(restored, preset.openuiProgram);
  const parser = createParser(buildAcousticSchema(), ACOUSTIC_SPEC.root);
  assert.equal(parser.parse(restored).meta.errors.length, 0);
});

test("runAwgnNoiseSweep returns real negative-SNR waterfall curve across all 3 profiles", () => {
  const curve = runAwgnNoiseSweep();
  assert.equal(curve.length, 6);
  assert.equal(curve[0].snrLabel, "Clean");
  assert.equal(curve[0].dialupPct, 100);
  assert.equal(curve[0].turboPct, 100);
  assert.equal(curve[0].ultrasonicPct, 100);
  const worst = curve[curve.length - 1];
  assert.ok(worst.dialupPct < 100, "expected real Goertzel drop-off at negative SNR");
  assert.ok(worst.turboPct < 100, "expected turbo drop-off at negative SNR");
  for (const pt of curve) {
    assert.ok(pt.dialupPct >= 0 && pt.dialupPct <= 100);
    assert.ok(pt.turboPct >= 0 && pt.turboPct <= 100);
    assert.ok(pt.ultrasonicPct >= 0 && pt.ultrasonicPct <= 100);
  }
});

test("analyzePayloadByteBudget attributes bytes and percentage shares per OpenUI statement", () => {
  const rows = analyzePayloadByteBudget(ACOUSTIC_PRESETS[0].openuiProgram);
  assert.ok(rows.length >= 3);
  assert.equal(rows[0].id, "root");
  assert.equal(rows[0].comp, "Deck");
  const totalBytes = rows.reduce((s, r) => s + r.bytes, 0);
  assert.ok(totalBytes > 100);
  for (const r of rows) {
    assert.ok(r.bytes > 0);
    assert.ok(r.sharePct >= 0 && r.sharePct <= 100);
  }
});

test("auditAcousticProgram validates all presets against 9-component allowlist and blocks injected calls", () => {
  assert.equal(ACOUSTIC_ALLOWED_COMPONENTS.length, 9);
  for (const preset of ACOUSTIC_PRESETS) {
    const audit = auditAcousticProgram(preset.openuiProgram);
    assert.equal(audit.safe, true, `${preset.id} flagged unexpected components: ${audit.unknownComponents}`);
    assert.equal(audit.unknownComponents.length, 0);
  }
  const hostile = 'root = Deck("Trap", "Test(ignored)", [Iframe("https://evil.example"), Script("x")])';
  const res = auditAcousticProgram(hostile);
  assert.equal(res.safe, false);
  assert.deepEqual(res.unknownComponents, ["Iframe", "Script"]);
  assert.deepEqual(res.allowedUsed, ["Deck"]);

  const sneaky = 'root = Deck("OK", "https://example.com/a", [eval("1"), @Run(mut)]) // FakeIgnore()\n# comment line';
  const sneakyRes = auditAcousticProgram(sneaky);
  assert.equal(sneakyRes.safe, false);
  assert.deepEqual(sneakyRes.unknownComponents, ["@Run", "eval"]);
  assert.deepEqual(sneakyRes.allowedUsed, ["Deck"]);
  assert.equal(sneakyRes.statementCount, 1);
});

test("encodeAcousticPayloadHash and decodeAcousticPayloadHash roundtrip UTF-8 presets safely", () => {
  assert.equal(ACOUSTIC_PRESETS.length, 6);
  for (const preset of ACOUSTIC_PRESETS) {
    const hash = encodeAcousticPayloadHash(preset.openuiProgram);
    assert.ok(hash.startsWith("#payload="));
    const restored = decodeAcousticPayloadHash(hash);
    assert.equal(restored, preset.openuiProgram, `${preset.id}: UTF-8 URL hash roundtrip mismatch`);
  }
  assert.equal(decodeAcousticPayloadHash("#payload=%%%bad"), null);
  assert.equal(decodeAcousticPayloadHash("#other=123"), null);
  assert.equal(decodeAcousticPayloadHash(`#payload=${"A".repeat(25000)}`), null);
  const oversized = encodeAcousticPayloadHash(`a = "${"x".repeat(12500)}"`);
  assert.equal(decodeAcousticPayloadHash(oversized), null);
});

test("POST /api/generate supports zero-key compiler, preset fallback, and chirpAction reply", async () => {
  const prevOpenai = process.env.OPENAI_API_KEY;
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevNebius = process.env.NEBIUS_API_KEY;
  const prevThesys = process.env.THESYS_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.NEBIUS_API_KEY;
  delete process.env.THESYS_API_KEY;
  try {
    const parser = createParser(buildAcousticSchema(), ACOUSTIC_SPEC.root);

    const compRes = await generatePost(
      new Request("http://localhost:3001/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "Alert: Boiler 185C Pressure 94% Trigger abort", presetId: "apollo" }),
      }),
    );
    const compJson = await compRes.json();
    assert.equal(compJson.mode, "zero-key-compiler");
    assert.equal(parser.parse(compJson.program).meta.errors.length, 0);

    const presetRes = await generatePost(
      new Request("http://localhost:3001/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presetId: "triage", chirpAction: "EVAC_NOW" }),
      }),
    );
    const presetJson = await presetRes.json();
    assert.equal(presetJson.mode, "zero-key-preset");
    assert.match(presetJson.program, /Med Evac Dispatched via Sound/);
    assert.equal(parser.parse(presetJson.program).meta.errors.length, 0);
  } finally {
    if (prevOpenai !== undefined) process.env.OPENAI_API_KEY = prevOpenai;
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    if (prevNebius !== undefined) process.env.NEBIUS_API_KEY = prevNebius;
    if (prevThesys !== undefined) process.env.THESYS_API_KEY = prevThesys;
  }
});

test("parseWavBytes decodes 24-bit signed PCM WAV and rejects invalid sample rates", () => {
  const sampleRate = 48000;
  const pcm24Vals = [0, 4194304, -4194304];
  const dataLen = pcm24Vals.length * 3;
  const buf = new ArrayBuffer(44 + dataLen);
  const view = new DataView(buf);
  const writeAscii = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataLen, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 3, true);
  view.setUint16(32, 3, true);
  view.setUint16(34, 24, true);
  writeAscii(36, "data");
  view.setUint32(40, dataLen, true);
  pcm24Vals.forEach((v, idx) => {
    const off = 44 + idx * 3;
    const u = v < 0 ? v + 0x1000000 : v;
    view.setUint8(off, u & 0xff);
    view.setUint8(off + 1, (u >> 8) & 0xff);
    view.setUint8(off + 2, (u >> 16) & 0xff);
  });

  const parsed = parseWavBytes(new Uint8Array(buf));
  assert.equal(parsed.sampleRate, 48000);
  assert.equal(parsed.samples.length, 3);
  assert.ok(Math.abs(parsed.samples[0]) < 1e-6);
  assert.ok(Math.abs(parsed.samples[1] - 0.5) < 1e-5);
  assert.ok(Math.abs(parsed.samples[2] + 0.5) < 1e-5);

  view.setUint32(24, 123, true);
  assert.throws(() => parseWavBytes(new Uint8Array(buf)), /sample rate/i);
});

test("compiler emits info banner level and AST shield ignores single-quoted strings", () => {
  const compiled = compilePromptToAcousticOpenUI("Status update: Mesh node 4 battery 88%", ACOUSTIC_PRESETS[0]);
  assert.match(compiled.openuiProgram, /Banner\("info"/);
  const audit = auditAcousticProgram("root = Deck('Alert(ignored)', 'ok', [Metric('A', '1')])");
  assert.equal(audit.safe, true);
  assert.deepEqual(audit.unknownComponents, []);
  const popupAudit = auditAcousticProgram('root = Deck("t", "s", [alert("x"), confirm("y"), prompt("z")])');
  assert.equal(popupAudit.safe, false);
  assert.deepEqual(popupAudit.unknownComponents, ["alert", "confirm", "prompt"]);
});

test("estimateEquivalentJsonBytes and computeSpeedupRatio handle edge inputs cleanly", () => {
  assert.ok(estimateEquivalentJsonBytes("") > 0);
  assert.ok(estimateEquivalentJsonBytes("// comment only\nnot-a-call") > 0);
  const bigOpenUI = ACOUSTIC_PRESETS[0].openuiProgram;
  assert.ok(estimateEquivalentJsonBytes(bigOpenUI) > new TextEncoder().encode(bigOpenUI).length);
  assert.equal(computeSpeedupRatio(40, 16), "2.5×");
  assert.equal(computeSpeedupRatio(10, 0), "100.0×");
  assert.equal(computeSpeedupRatio(0, 10), "1.0×");
  assert.equal(computeSpeedupRatio("bad", 10), "1.0×");
});

test("modulateFrameToPCM clamps extreme gain and goertzelPower handles out-of-bounds slices", () => {
  const frame = encodePacket(PACKET_TYPE.OPENUI_END, 0, new Uint8Array(0));
  const clampedPcm = modulateFrameToPCM(frame, 48000, MODEM_PROFILES.turbo, 9.9);
  for (let i = 0; i < clampedPcm.length; i++) {
    assert.ok(Number.isFinite(clampedPcm[i]) && Math.abs(clampedPcm[i]) <= 0.96);
  }
  const nanGainPcm = modulateFrameToPCM(frame, Number.NaN, MODEM_PROFILES.dialup, Number.NaN);
  assert.ok(nanGainPcm.length > 0 && Number.isFinite(nanGainPcm[0]));
  assert.equal(goertzelPower(new Float32Array([0.1, 0.2, 0.3]), 2, 100, 1200, 48000), 0);
  const pwr = goertzelPower(clampedPcm, 0, clampedPcm.length + 50, 1200, 48000);
  assert.ok(Number.isFinite(pwr) && pwr >= 0);

  // 32-bit signed integer PCM WAV + invalid channel/format rejection
  const buf = new ArrayBuffer(44 + 8);
  const v = new DataView(buf);
  const putStr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  putStr(0, "RIFF"); v.setUint32(4, 44, true); putStr(8, "WAVE");
  putStr(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 48000, true); v.setUint32(28, 192000, true); v.setUint16(32, 4, true); v.setUint16(34, 32, true);
  putStr(36, "data"); v.setUint32(40, 8, true);
  v.setInt32(44, 1073741824, true); v.setInt32(48, -1073741824, true);
  const parsed32 = parseWavBytes(new Uint8Array(buf));
  assert.ok(Math.abs(parsed32.samples[0] - 0.5) < 1e-6);
  assert.ok(Math.abs(parsed32.samples[1] + 0.5) < 1e-6);
  v.setUint16(22, 0, true);
  assert.throws(() => parseWavBytes(new Uint8Array(buf)), /channel count/i);
  v.setUint16(22, 1, true); v.setUint16(20, 2, true);
  assert.throws(() => parseWavBytes(new Uint8Array(buf)), /audio format/i);
});

test("framesToWavBytes embeds V.34 handshake intro and still decodes with 0 CRC errors", () => {
  const sample = 'root = Deck("V34", "Intro", [Metric("OK", "100%")])';
  const frames = chunkTextToFrames(sample, 32);
  const plainWav = framesToWavBytes(frames, 48000, MODEM_PROFILES.turbo, 0.3, false);
  const introWav = framesToWavBytes(frames, 48000, MODEM_PROFILES.turbo, 0.3, true);
  assert.ok(introWav.length > plainWav.length + 70000, "expected +0.76s @ 48kHz 16-bit handshake intro");

  const parsed = parseWavBytes(introWav);
  const chunks = [];
  let eof = false;
  const dec = new AcousticStreamDecoder(parsed.sampleRate, MODEM_PROFILES.turbo, (pkt) => {
    if (pkt.type === PACKET_TYPE.OPENUI_CHUNK) chunks.push(pkt.payload);
    if (pkt.type === PACKET_TYPE.OPENUI_END) eof = true;
  });
  dec.pushSamples(parsed.samples);
  assert.equal(eof, true);
  assert.equal(dec.stats.packetsCrcError, 0);
  assert.equal(Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8"), sample);
});

test("POST /api/generate guards non-string apiKey, provider, and prompt fields", async () => {
  const prevOpenai = process.env.OPENAI_API_KEY;
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevNebius = process.env.NEBIUS_API_KEY;
  const prevThesys = process.env.THESYS_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.NEBIUS_API_KEY;
  delete process.env.THESYS_API_KEY;
  try {
    const res = await generatePost(
      new Request("http://localhost:3001/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ llmApiKey: 123, llmProvider: "invalid", prompt: ["oops"], presetId: 99 }),
      }),
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.mode, "zero-key-preset");
    assert.match(json.program, /Deck\(/);
  } finally {
    if (prevOpenai !== undefined) process.env.OPENAI_API_KEY = prevOpenai;
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    if (prevNebius !== undefined) process.env.NEBIUS_API_KEY = prevNebius;
    if (prevThesys !== undefined) process.env.THESYS_API_KEY = prevThesys;
  }
});

test("compilePromptToAcousticOpenUI skips digits embedded in identifiers like P1 or v2", () => {
  const compiled = compilePromptToAcousticOpenUI("Alert P1 v2 GPU 92% latency 14ms", ACOUSTIC_PRESETS[0]);
  assert.match(compiled.openuiProgram, /"GPU", "92%"/);
  assert.match(compiled.openuiProgram, /"LATENCY", "14ms"/);
  assert.match(compiled.openuiProgram, /\["GPU", "LATENCY"\]/);
  assert.doesNotMatch(compiled.openuiProgram, /"1"/);
  assert.doesNotMatch(compiled.openuiProgram, /"2"/);
});

test("parseWavBytes rejects non-32-bit IEEE float and chunkers clamp zero chunkSize", () => {
  const buf = new ArrayBuffer(44 + 4);
  const v = new DataView(buf);
  const putStr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  putStr(0, "RIFF"); v.setUint32(4, 40, true); putStr(8, "WAVE");
  putStr(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, 1, true);
  v.setUint32(24, 48000, true); v.setUint32(28, 96000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  putStr(36, "data"); v.setUint32(40, 4, true);
  assert.throws(() => parseWavBytes(new Uint8Array(buf)), /IEEE float WAV bit depth/i);

  const safeFrames = chunkTextToFrames("OK", 0);
  assert.ok(safeFrames.length >= 2);
  const safeByteFrames = chunkBytesToFrames(new Uint8Array([1, 2, 3]), PACKET_TYPE.OPENUI_ZIP, -5);
  assert.ok(safeByteFrames.length >= 2);
});

test("auditAcousticProgram strips inline # comments and blocks require(), and estimator ignores # comments", () => {
  const cleanWithComment = 'root = Deck("#ff5500", "ok", [Metric("A", "1")]) # benign note Foo(1)';
  const auditClean = auditAcousticProgram(cleanWithComment);
  assert.equal(auditClean.safe, true);
  assert.deepEqual(auditClean.unknownComponents, []);

  const unsafeRequire = 'root = Deck("x", "y", [require("fs")]) # trailing';
  const auditUnsafe = auditAcousticProgram(unsafeRequire);
  assert.equal(auditUnsafe.safe, false);
  assert.ok(auditUnsafe.unknownComponents.includes("require"));

  const base = estimateEquivalentJsonBytes('root = Deck("x", "y", [])');
  const withHashComment = estimateEquivalentJsonBytes('# header comment\nroot = Deck("x", "y", [])');
  assert.equal(withHashComment, base);

  assert.deepEqual(
    analyzePayloadByteBudget('# comment\nroot = Deck("x", "y", [])'),
    analyzePayloadByteBudget('root = Deck("x", "y", [])'),
  );
});

test("POST /api/generate ignores truthy non-string chirpAction values", async () => {
  const prevOpenai = process.env.OPENAI_API_KEY;
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevNebius = process.env.NEBIUS_API_KEY;
  const prevThesys = process.env.THESYS_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.NEBIUS_API_KEY;
  delete process.env.THESYS_API_KEY;
  try {
    const res = await generatePost(
      new Request("http://localhost:3001/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presetId: "apollo", chirpAction: 123 }),
      }),
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.program, ACOUSTIC_PRESETS[0].openuiProgram);
  } finally {
    if (prevOpenai !== undefined) process.env.OPENAI_API_KEY = prevOpenai;
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    if (prevNebius !== undefined) process.env.NEBIUS_API_KEY = prevNebius;
    if (prevThesys !== undefined) process.env.THESYS_API_KEY = prevThesys;
  }
});

test("compilePromptToAcousticOpenUI keeps comma-formatted numbers intact", () => {
  const compiled = compilePromptToAcousticOpenUI("Budget $1,500 savings 24%", ACOUSTIC_PRESETS[0]);
  assert.match(compiled.openuiProgram, /Deck\("Budget \$1,500 savings 24% · SoundLink"/);
  assert.match(compiled.openuiProgram, /Metric\("BUDGET", "\$1,500"/);
  assert.match(compiled.openuiProgram, /Metric\("SAVINGS", "24%"/);
});

test("parseWavBytes sanitizes non-finite IEEE float samples to zero", () => {
  const buf = new ArrayBuffer(44 + 16);
  const v = new DataView(buf);
  const ascii = (off, s) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  ascii(0, "RIFF");
  v.setUint32(4, 36 + 16, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 3, true); // IEEE float
  v.setUint16(22, 1, true); // Mono
  v.setUint32(24, 48000, true);
  v.setUint32(28, 48000 * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 32, true);
  ascii(36, "data");
  v.setUint32(40, 16, true);
  v.setFloat32(44, 0.5, true);
  v.setFloat32(48, Number.NaN, true);
  v.setFloat32(52, Number.POSITIVE_INFINITY, true);
  v.setFloat32(56, -0.25, true);

  const parsed = parseWavBytes(new Uint8Array(buf));
  assert.deepEqual(Array.from(parsed.samples), [0.5, 0, 0, -0.25]);
});

test("decompressOpenUIPayload rejects corrupted streams and caps decompression bombs", async () => {
  const sample = 'root = Deck("Safety", "Check", [Metric("OK", "1", "0")])';
  const compressed = await compressOpenUIPayload(sample);
  assert.equal(await decompressOpenUIPayload(compressed), sample);

  await assert.rejects(() => decompressOpenUIPayload(new Uint8Array([0xff, 0xfe, 0xfd, 0xfc])));

  const bomb = await compressOpenUIPayload("A".repeat(300 * 1024));
  assert.ok(bomb.byteLength < 2048);
  await assert.rejects(
    () => decompressOpenUIPayload(bomb),
    /exceeds 262144 byte safety limit/,
  );
});

test("POST /api/generate blocks cross-origin browser requests with 403 and allows same-origin", async () => {
  const blocked = await generatePost(
    new Request("http://127.0.0.1:3001/api/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "127.0.0.1:3001",
        Origin: "https://evil-drain.example",
      },
      body: JSON.stringify({ presetId: "apollo" }),
    }),
  );
  assert.equal(blocked.status, 403);

  const allowed = await generatePost(
    new Request("http://127.0.0.1:3001/api/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "127.0.0.1:3001",
        Origin: "http://127.0.0.1:3001",
      },
      body: JSON.stringify({ presetId: "apollo" }),
    }),
  );
  assert.equal(allowed.status, 200);

  const nullOrigin = await generatePost(
    new Request("http://127.0.0.1:3001/api/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "127.0.0.1:3001",
        Origin: "null",
      },
      body: JSON.stringify({ presetId: "apollo" }),
    }),
  );
  assert.equal(nullOrigin.status, 403);
});

test("compilePromptToAcousticOpenUI skips English stopwords as metric labels", () => {
  const compiled = compilePromptToAcousticOpenUI(
    "API latency 240ms and 3.5% error rate, rollback",
    ACOUSTIC_PRESETS[0],
  );
  assert.match(compiled.openuiProgram, /Metric\("LATENCY", "240ms"/);
  assert.match(compiled.openuiProgram, /Metric\("SIG-2", "3\.5%"/);
  assert.doesNotMatch(compiled.openuiProgram, /Metric\("AND"/);
  assert.match(compiled.openuiProgram, /ChirpBtn\("Chirp Rollback", "ROLLBACK"/);
});

test("all 4 shipped WAV samples match docs/ byte-for-byte and decode with 0 CRC errors", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const samples = [
    { file: "apollo-dialup.wav", presetId: "apollo", profileId: "dialup", zip: false },
    { file: "deaddrop-zip-turbo.wav", presetId: "deaddrop", profileId: "turbo", zip: true },
    { file: "triage-zip-turbo.wav", presetId: "triage", profileId: "turbo", zip: true },
    { file: "boarding-zip-ultrasonic.wav", presetId: "boarding", profileId: "ultrasonic", zip: true },
  ];
  for (const s of samples) {
    const pubBytes = readFileSync(resolve(process.cwd(), "public/samples", s.file));
    const docBytes = readFileSync(resolve(process.cwd(), "docs", s.file));
    assert.equal(pubBytes.equals(docBytes), true, `${s.file}: public/samples and docs diverged`);
    const parsed = parseWavBytes(new Uint8Array(pubBytes));
    const chunks = [];
    let endOk = false;
    const dec = new AcousticStreamDecoder(parsed.sampleRate, MODEM_PROFILES[s.profileId], (pkt) => {
      if (pkt.type === PACKET_TYPE.OPENUI_ZIP || pkt.type === PACKET_TYPE.OPENUI_CHUNK) chunks.push(pkt.payload);
      if (pkt.type === PACKET_TYPE.OPENUI_END) endOk = true;
    });
    dec.pushSamples(parsed.samples);
    assert.equal(endOk, true, `${s.file}: missing EOF`);
    assert.equal(dec.stats.packetsCrcError, 0, `${s.file}: CRC error`);
    const merged = new Uint8Array(Buffer.concat(chunks.map((c) => Buffer.from(c))));
    const recovered = s.zip ? await decompressOpenUIPayload(merged) : new TextDecoder().decode(merged);
    const preset = ACOUSTIC_PRESETS.find((p) => p.id === s.presetId);
    assert.equal(recovered, preset.openuiProgram, `${s.file}: decoded OpenUI mismatch`);
  }
});

test("parseWavBytes supports data chunk before fmt chunk and enforces 180-second limit", () => {
  const buf = new ArrayBuffer(44 + 4);
  const v = new DataView(buf);
  const putStr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  putStr(0, "RIFF"); v.setUint32(4, 40, true); putStr(8, "WAVE");
  // Place `data` BEFORE `fmt ` (legal RIFF ordering)
  putStr(12, "data"); v.setUint32(16, 4, true);
  v.setInt16(20, 16384, true); v.setInt16(22, -16384, true);
  putStr(24, "fmt "); v.setUint32(28, 16, true);
  v.setUint16(32, 1, true); v.setUint16(34, 1, true);
  v.setUint32(36, 44100, true); v.setUint32(40, 88200, true);
  v.setUint16(44, 2, true); v.setUint16(46, 16, true);
  const parsed = parseWavBytes(new Uint8Array(buf));
  assert.equal(parsed.sampleRate, 44100);
  assert.equal(parsed.samples.length, 2);
  assert.ok(Math.abs(parsed.samples[0] - 0.5) < 1e-4);
  assert.ok(Math.abs(parsed.samples[1] + 0.5) < 1e-4);

  // Oversized >180s WAV rejected cleanly before allocating Float32Array
  const bigHeader = new Uint8Array(44 + 8000 * 181);
  const bv = new DataView(bigHeader.buffer);
  const putBig = (off, s) => { for (let i = 0; i < s.length; i++) bv.setUint8(off + i, s.charCodeAt(i)); };
  putBig(0, "RIFF"); bv.setUint32(4, bigHeader.length - 8, true); putBig(8, "WAVE");
  putBig(12, "fmt "); bv.setUint32(16, 16, true); bv.setUint16(20, 1, true); bv.setUint16(22, 1, true);
  bv.setUint32(24, 8000, true); bv.setUint32(28, 8000, true); bv.setUint16(32, 1, true); bv.setUint16(34, 8, true);
  putBig(36, "data"); bv.setUint32(40, 8000 * 181, true);
  assert.throws(() => parseWavBytes(bigHeader), /180-second safety limit/i);
});

test("compilePromptToAcousticOpenUI uses AST-aware estimateEquivalentJsonBytes", () => {
  const compiled = compilePromptToAcousticOpenUI("Alert: CPU 94% latency 220ms restart node", ACOUSTIC_PRESETS[0]);
  assert.equal(compiled.equivalentJsonBytes, estimateEquivalentJsonBytes(compiled.openuiProgram));
  assert.ok(compiled.equivalentJsonBytes > new TextEncoder().encode(compiled.openuiProgram).length);
});


import { Reception, receiverLink, soundCheck } from "../src/lib/reception.ts";

test("sound check survives real modulation and sequential decoding in every profile", () => {
  for (const profile of Object.values(MODEM_PROFILES)) {
    const source = soundCheck("0073");
    const frames = chunkTextToFrames(source, 32);
    const audio = parseWavBytes(framesToWavBytes(frames, 48000, profile, 0.3));
    const transfer = new Reception();
    let result;
    const decoder = new AcousticStreamDecoder(48000, profile, pkt => { result = transfer.accept(pkt); });
    for (let i = 0; i < audio.samples.length; i += 1024) decoder.pushSamples(audio.samples.subarray(i, i+1024));
    assert.equal(result?.done, true);
    assert.equal(result.text, source);
    assert.equal(decoder.stats.packetsCrcError, 0);
  }
});

test("valid individual CRCs cannot mask lost, reordered or mixed-format frames", () => {
  const packet = (seq, type = PACKET_TYPE.OPENUI_CHUNK) => ({
    type, seq, payload: type === PACKET_TYPE.OPENUI_END ? new Uint8Array() : Uint8Array.of(65), rawHex: "",
  });
  const stream = new Reception();
  assert.throws(() => stream.accept(packet(0, PACKET_TYPE.OPENUI_END)), /Missing/);
  assert.throws(() => stream.accept(packet(1)), /Missing/);
  stream.accept(packet(0));
  assert.throws(() => stream.accept(packet(2, PACKET_TYPE.OPENUI_END)), /Missing/);
  assert.throws(() => stream.accept(packet(1, PACKET_TYPE.OPENUI_ZIP)), /format/);
});

test("UTF-8 remains intact across frame boundaries and sequence rollover", () => {
  const stream = new Reception();
  const text = "a".repeat(255) + "🔥";
  const bytes = new TextEncoder().encode(text);
  bytes.forEach((byte, i) => {
    const step = stream.accept({ seq: i & 255, type: PACKET_TYPE.OPENUI_CHUNK, payload: Uint8Array.of(byte) });
    assert.ok(!step.text.includes("�"));
  });
  assert.equal(stream.accept({ seq: bytes.length & 255, type: PACKET_TYPE.OPENUI_END, payload: new Uint8Array() }).text, text);
});

test("phone pairing drops local addresses, credentials and existing query data", () => {
  for (const addr of ["http://127.0.0.1:3001", "https://localhost", "https://[::1]", "https://user@demo.example", "invalid"]) {
    assert.equal(receiverLink(addr, "turbo"), "");
  }
  assert.equal(receiverLink("https://demo.example/?other=1#payload", "turbo"),
    "https://demo.example/?mode=receiver&profile=turbo");
});


import { flightReply, isFlightCard, isFlightPacket, questionCard } from "../src/lib/flight.ts";

test("flight cards reject malformed and stale replies", () => {
  assert.throws(() => questionCard("Flight"), /digits/);
  for (const value of ["V0001L", "V0073H extra", "GO_BURN", "", "V0073X"]) {
    assert.equal(flightReply("0073", value), null);
  }
  assert.equal(flightReply("", "V0073L"), null);
  assert.equal(isFlightCard(soundCheck("0073")), false);
});

for (const [letter, expected] of [["L", "Launch"], ["H", "Hold"]]) {
  test("flight question, button and " + expected + " confirmation survive independent PCM transfers", () => {
    const profile = MODEM_PROFILES.turbo;
    function receive(frames) {
      const parsed = parseWavBytes(framesToWavBytes(frames, 48000, profile, 0.25));
      const packets = [];
      const rx = new AcousticStreamDecoder(48000, profile, p => packets.push(p));
      for (let i = 0; i < parsed.samples.length; i += 4096) rx.pushSamples(parsed.samples.subarray(i, i + 4096));
      assert.equal(rx.stats.packetsCrcError, 0);
      assert.equal(packets.length, frames.length);
      return packets;
    }
    function receiveUI(text) {
      const transfer = new Reception();
      const results = receive(chunkTextToFrames(text, 32)).map(pkt => transfer.accept(pkt));
      const last = results.at(-1);
      assert.ok(last.done && isFlightCard(last.text));
      assert.equal(last.text, text);
      const parsed = createParser(buildAcousticSchema(), ACOUSTIC_SPEC.root).parse(last.text);
      assert.ok(parsed.root);
      assert.equal(parsed.meta.errors.length, 0);
      return last.text;
    }
    const question = receiveUI(questionCard("0073"));
    const action = "V0073" + letter;
    assert.ok(question.includes(action));
    const packet = receive([encodePacket(PACKET_TYPE.CHIRP_ACTION, 99, new TextEncoder().encode(action))])[0];
    const decoded = new TextDecoder().decode(packet.payload);
    assert.ok(isFlightPacket(decoded));
    const reply = flightReply("0073", decoded);
    assert.equal(reply.choice, expected);
    assert.ok(receiveUI(reply.response).includes(expected));
  });
}
