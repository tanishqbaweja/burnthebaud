"use client";

import { Renderer } from "@openuidev/react-lang";
import {
  Activity,
  Check,
  Copy,
  Download,
  KeyRound,
  Mic,
  MicOff,
  QrCode,
  Radio,
  Send,
  Upload,
  Volume2,
  Waves,
  Zap,
} from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AcousticStreamDecoder,
  chunkBytesToFrames,
  chunkTextToFrames,
  compressOpenUIPayload,
  decompressOpenUIPayload,
  encodePacket,
  framesToWavBytes,
  MODEM_PROFILES,
  modulateFrameToPCM,
  PACKET_TYPE,
  parseWavBytes,
  type DecodedPacket,
  type ModemProfileId,
} from "@/lib/acousticModem";
import { estimateEquivalentJsonBytes } from "@/lib/acousticCompiler";
import { analyzePayloadByteBudget, computeSpeedupRatio, runAwgnNoiseSweep, type NoiseSweepPoint } from "@/lib/modemBenchmark";
import { ACOUSTIC_ALLOWED_COMPONENTS, auditAcousticProgram } from "@/lib/modemSecurity";
import { decodeAcousticPayloadHash, encodeAcousticPayloadHash } from "@/lib/payloadLink";
import { flightReply, isFlightCard, isFlightPacket, questionCard } from "@/lib/flight";
import { Reception, receiverLink, soundCheck } from "@/lib/reception";
import { ACOUSTIC_PRESETS } from "@/lib/payloads";
import { acousticLibrary, AcousticUiContext } from "@/library";

type StationMode = "loopback" | "transmitter" | "receiver";

type PacketLogEntry = {
  id: string;
  dir: "TX" | "RX";
  typeLabel: string;
  seq: number;
  bytes: number;
  preview: string;
  rawHex?: string;
};

export default function BurnTheBaudPage() {
  const [stationMode, setStationMode] = useState<StationMode>("loopback");
  const [profileId, setProfileId] = useState<ModemProfileId>("dialup");
  const [selectedPresetId, setSelectedPresetId] = useState("apollo");
  const [customPrompt, setCustomPrompt] = useState("");
  const [txProgram, setTxProgram] = useState(ACOUSTIC_PRESETS[0]!.openuiProgram);
  const [rxProgram, setRxProgram] = useState("");
  const [rxStreaming, setRxStreaming] = useState(false);
  const [transmitting, setTransmitting] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [wakeLocked, setWakeLocked] = useState(false);
  const [noiseLevel, setNoiseLevel] = useState(0.01);
  const [volume, setVolume] = useState(0.3);
  const [txProgress, setTxProgress] = useState(0);
  const [rxBytes, setRxBytes] = useState(0);
  const [rxPacketsOk, setRxPacketsOk] = useState(0);
  const [rxCrcErr, setRxCrcErr] = useState(0);
  const [snrHistory, setSnrHistory] = useState<number[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [packetLog, setPacketLog] = useState<PacketLogEntry[]>([]);
  const [showKeys, setShowKeys] = useState(false);
  const [llmProvider, setLlmProvider] = useState<"openai" | "gemini" | "nebius" | "thesys">("openai");
  const [llmKey, setLlmKey] = useState("");
  const [toneBars, setToneBars] = useState<number[]>(Array(8).fill(0));
  const [nibbleHits, setNibbleHits] = useState<number[]>(Array(16).fill(0));
  const [txHash, setTxHash] = useState("");
  const [rxHash, setRxHash] = useState("");
  const [showDeadDrop, setShowDeadDrop] = useState(false);
  const [ddTitle, setDdTitle] = useState("Air-Gap Drop");
  const [ddMsg, setDdMsg] = useState("Key rotation verified over sound");
  const [ddPct, setDdPct] = useState(96);
  const [detectedTonePair, setDetectedTonePair] = useState<{ lowIdx: number; highIdx: number; nibble: number; locked: boolean; snrDb: number } | null>(null);
  const [carrierLocked, setCarrierLocked] = useState(false);
  const [micLevelPct, setMicLevelPct] = useState(0);
  const [chunkSize, setChunkSize] = useState<16 | 32>(16);
  const [zipEnabled, setZipEnabled] = useState(false);
  const [handshakeEnabled, setHandshakeEnabled] = useState(true);
  const [copiedPayloadLink, setCopiedPayloadLink] = useState(false);
  const [selfTestResult, setSelfTestResult] = useState<string | null>(null);
  const [noiseCurve, setNoiseCurve] = useState<NoiseSweepPoint[] | null>(null);
  const [noiseCurveBusy, setNoiseCurveBusy] = useState(false);
  const [zipBytesCount, setZipBytesCount] = useState<number | null>(null);
  const [selectedPacketId, setSelectedPacketId] = useState<string | null>(null);
  const [showTxEditor, setShowTxEditor] = useState(false);
  const [playWavAudio, setPlayWavAudio] = useState(true);
  const [wavIncludeHandshake, setWavIncludeHandshake] = useState(false);
  const [lastWav, setLastWav] = useState<{ url: string; label: string; bytes: number; isObjectUrl: boolean } | null>(null);
  const reception = useRef(new Reception());
  const pendingFlight = useRef("");
  const [flight, setFlight] = useState("");
  const [choice, setChoice] = useState("");
  const decodedAction = useRef<string | null>(null);
  const [checkCode, setCheckCode] = useState("");
  const [receivedVia, setReceivedVia] = useState("");
  const [pairOrigin, setPairOrigin] = useState("");
  const wavSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const decodeRunIdRef = useRef(0);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [receiverUrl, setReceiverUrl] = useState("");
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [raceRunning, setRaceRunning] = useState(false);
  const [raceOuiPct, setRaceOuiPct] = useState(0);
  const [raceJsonPct, setRaceJsonPct] = useState(0);
  const raceTimerRef = useRef<number | null>(null);
  const [customFollowUp, setCustomFollowUp] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState("Ready · Pick a payload and press Transmit Over Sound");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const waterfallRef = useRef<HTMLCanvasElement | null>(null);
  const latestWaveRef = useRef<Float32Array>(new Float32Array(512));
  const audioCtxRef = useRef<AudioContext | null>(null);
  const decoderRef = useRef<AcousticStreamDecoder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micNodeRef = useRef<ScriptProcessorNode | null>(null);
  const micStartGenRef = useRef(0);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const handshakeNodesRef = useRef<OscillatorNode[]>([]);
  const txAudioNodesRef = useRef<AudioBufferSourceNode[]>([]);

  const txAbortRef = useRef(false);
  const glitchArmedRef = useRef(false);
  const fadeArmedRef = useRef(false);
  const nextPlayTimeRef = useRef(0);
  const stationModeRef = useRef<StationMode>("loopback");
  const selectedPresetRef = useRef("apollo");
  const customFollowUpRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const digest = async (txt: string, setter: (v: string) => void) => {
      if (!txt) {
        setter("");
        return;
      }
      if (typeof crypto === "undefined" || !crypto.subtle) return;
      try {
        const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt));
        const hex = Array.from(new Uint8Array(buf))
          .slice(0, 4)
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        if (!cancelled) setter(hex);
      } catch {
        // ignore digest errors
      }
    };
    void digest(txProgram, setTxHash);
    void digest(rxProgram, setRxHash);
    return () => {
      cancelled = true;
    };
  }, [txProgram, rxProgram]);

  useEffect(() => {
    customFollowUpRef.current = customFollowUp;
  }, [customFollowUp]);

  useEffect(() => {
    return () => {
      if (raceTimerRef.current !== null) window.clearInterval(raceTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const modeParam = params.get("mode");
    const profParam = params.get("profile");
    if (modeParam === "receiver" || modeParam === "transmitter" || modeParam === "loopback") {
      setStationMode(modeParam);
    }
    if (profParam === "dialup" || profParam === "turbo" || profParam === "ultrasonic") {
      setProfileId(profParam);
    }
    const decoded = decodeAcousticPayloadHash(window.location.hash);
    if (decoded) {
      setTxProgram(decoded);
      const audit = auditAcousticProgram(decoded);
      setStatusBanner(
        audit.safe
          ? "Loaded shared OpenUI payload from link — AST allowlist OK, ready to transmit over sound!"
          : `Loaded shared payload with AST warning: blocked ${audit.unknownComponents.join(", ")}`,
      );
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = receiverLink(pairOrigin || window.location.origin, profileId);
    let current = true;
    setQrDataUrl("");
    if (!url) {
      setReceiverUrl("");
      return;
    }
    setReceiverUrl(url);
    void QRCode.toDataURL(url, {
      margin: 1,
      width: 176,
      color: { dark: "#080b0f", light: "#38f29c" },
    }).then(data => { if (current) setQrDataUrl(data); }).catch(() => {
      if (current) setReceiverUrl("");
    });
    return () => { current = false; };
  }, [pairOrigin, profileId]);

  useEffect(() => {
    stationModeRef.current = stationMode;
  }, [stationMode]);

  useEffect(() => {
    selectedPresetRef.current = selectedPresetId;
  }, [selectedPresetId]);

  const abortActiveAudio = useCallback((message?: string) => {
    decodeRunIdRef.current++;
    reception.current = new Reception();
    setRxStreaming(false);
    txAbortRef.current = true;
    for (const node of handshakeNodesRef.current) {
      try {
        node.stop();
      } catch {
        // ignore already stopped
      }
    }
    handshakeNodesRef.current = [];
    for (const node of txAudioNodesRef.current) {
      try {
        node.stop();
      } catch {
        // ignore already stopped
      }
    }
    txAudioNodesRef.current = [];
    nextPlayTimeRef.current = 0;
    try {
      wavSourceRef.current?.stop();
      wavSourceRef.current = null;
    } catch {
      // ignore already stopped
    }
    setTransmitting(false);
    if (message) {
      setStatusBanner(message);
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showQrModal) {
          setShowQrModal(false);
        } else {
          abortActiveAudio(transmitting ? "Transmission aborted (Esc)." : undefined);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !transmitting && stationMode !== "receiver") {
        const tag = (document.activeElement?.tagName || "").toLowerCase();
        if (tag !== "input" && tag !== "textarea" && tag !== "select") {
          e.preventDefault();
          void handleStartTransmit();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (!zipEnabled) {
      setZipBytesCount(null);
      return;
    }
    let cancelled = false;
    void compressOpenUIPayload(txProgram)
      .then((bytes) => {
        if (!cancelled) setZipBytesCount(bytes.length);
      })
      .catch(() => {
        if (!cancelled) setZipBytesCount(null);
      });
    return () => {
      cancelled = true;
    };
  }, [zipEnabled, txProgram]);

  useEffect(() => {
    return () => {
      if (lastWav?.isObjectUrl) {
        URL.revokeObjectURL(lastWav.url);
      }
    };
  }, [lastWav]);

  const ensureAudioCtx = useCallback((): AudioContext => {
    if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
      audioCtxRef.current = new AudioContext();
    }
    if (audioCtxRef.current.state === "suspended") {
      void audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  const pushLog = useCallback((entry: PacketLogEntry) => {
    setPacketLog((prev) => [entry, ...prev].slice(0, 24));
  }, []);

  const transmitFrames = useCallback(
    async (frames: Uint8Array[], playAudio: boolean, feedLoopback: boolean, initialDelaySec = 0) => {
      if (raceTimerRef.current !== null) {
        window.clearInterval(raceTimerRef.current);
        raceTimerRef.current = null;
      }
      setRaceRunning(false);
      setRaceOuiPct(0);
      setRaceJsonPct(0);
      setSnrHistory([]);
      setNibbleHits(Array(16).fill(0));
      txAbortRef.current = false;
      const txRunId = decodeRunIdRef.current;
      setTransmitting(true);
      setTxProgress(0);
      setElapsedSec(0);
      const tStart = performance.now();
      const ctx = ensureAudioCtx();
      const profile = MODEM_PROFILES[profileId];
      nextPlayTimeRef.current = Math.max(ctx.currentTime + 0.02 + Math.max(0, initialDelaySec), nextPlayTimeRef.current);

      const sendOneFrame = async (frameToSend: Uint8Array, seqLabel: number, isRetry = false) => {
        const ptype = frameToSend[4]!;
        const plen = frameToSend[6]!;
        const preview =
          ptype === PACKET_TYPE.OPENUI_END
            ? "<EOF>"
            : ptype === PACKET_TYPE.OPENUI_ZIP
              ? Array.from(frameToSend.slice(7, 7 + Math.min(plen, 12)))
                  .map((b) => b.toString(16).padStart(2, "0"))
                  .join(" ")
              : new TextDecoder().decode(frameToSend.slice(7, 7 + plen)).replace(/\n/g, "\\n");

        const frameHex = Array.from(frameToSend)
          .map((b) => b.toString(16).padStart(2, "0"))
          .join(" ");
        pushLog({
          id: `tx-${Date.now()}-${seqLabel}-${isRetry ? "r" : "o"}-${Math.random().toString(36).slice(2, 6)}`,
          dir: "TX",
          typeLabel: isRetry
            ? "ARQ_RETRY"
            : ptype === PACKET_TYPE.CHIRP_ACTION
              ? "CHIRP_ACT"
              : ptype === PACKET_TYPE.OPENUI_ZIP
                ? "ZIP_CHUNK"
                : ptype === PACKET_TYPE.OPENUI_END
                  ? "END"
                  : "UI_CHUNK",
          seq: seqLabel,
          bytes: plen,
          preview,
          rawHex: frameHex,
        });

        const pcm = modulateFrameToPCM(frameToSend, ctx.sampleRate, profile, Math.max(0.05, volume));

        // Non-overlapping Web Audio scheduler so speaker frames never collide in air-gap demos
        if (playAudio) {
          if (txAbortRef.current || decodeRunIdRef.current !== txRunId) return;
          const buf = ctx.createBuffer(1, pcm.length, ctx.sampleRate);
          buf.copyToChannel(new Float32Array(pcm), 0);
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(ctx.destination);
          const startAt = Math.max(ctx.currentTime + 0.015, nextPlayTimeRef.current);
          src.start(startAt);
          txAudioNodesRef.current.push(src);
          src.onended = () => {
            txAudioNodesRef.current = txAudioNodesRef.current.filter((n) => n !== src);
          };
          nextPlayTimeRef.current = startAt + buf.duration + 0.025;
        }

        // Visualize waveform & feed real DSP Goertzel demodulator in loopback mode
        const stepSamples = 1024;
        const targetFrameEnd = performance.now() + (pcm.length / ctx.sampleRate) * 1000;
        for (let s = 0; s < pcm.length; s += stepSamples) {
          if (txAbortRef.current || decodeRunIdRef.current !== txRunId) break;
          const slice = pcm.slice(s, s + stepSamples);
          if (noiseLevel > 0) {
            for (let k = 0; k < slice.length; k++) {
              slice[k] = slice[k]! + (Math.random() * 2 - 1) * noiseLevel;
            }
          }
          latestWaveRef.current = slice.slice(0, 512);
          if (feedLoopback && decoderRef.current) {
            decoderRef.current.pushSamples(slice);
            setRxBytes(decoderRef.current.stats.bytesReceived);
            setRxPacketsOk(decoderRef.current.stats.packetsOk);
            setRxCrcErr(decoderRef.current.stats.packetsCrcError);
            setCarrierLocked(decoderRef.current.stats.locked);
            const an = decoderRef.current.stats.lastAnalysis;
            if (an) {
              setToneBars([...an.lowPowers, ...an.highPowers]);
              setNibbleHits((prev) => {
                const next = prev.slice();
                next[an.nibble] = (next[an.nibble] ?? 0) + 1;
                return next;
              });
              setDetectedTonePair({
                lowIdx: an.lowIndex,
                highIdx: an.highIndex,
                nibble: an.nibble,
                locked: decoderRef.current.stats.locked,
                snrDb: an.snrDb,
              });
            }
          }
          const chunkMs = (slice.length / ctx.sampleRate) * 1000;
          await new Promise((r) => setTimeout(r, Math.max(8, feedLoopback ? chunkMs * 0.92 : chunkMs)));
          setElapsedSec((performance.now() - tStart) / 1000);
        }

        // In air-gap speaker mode, ensure frame finishes playing before queuing next frame
        if (!feedLoopback && playAudio) {
          const waitMs = Math.max(0, targetFrameEnd - performance.now() + 20);
          if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
        }
      };

      for (let idx = 0; idx < frames.length; idx++) {
        if (txAbortRef.current || decodeRunIdRef.current !== txRunId) break;
        const cleanFrame = frames[idx]!;
        const seq = cleanFrame[5]!;
        if (feedLoopback && fadeArmedRef.current && (cleanFrame[4] === PACKET_TYPE.OPENUI_CHUNK || cleanFrame[4] === PACKET_TYPE.OPENUI_ZIP)) {
          fadeArmedRef.current = false;
          const faded = cleanFrame.slice();
          // Simulate a 40ms acoustic clap/cough mute wiping mid-packet bytes
          for (let b = 7; b < Math.min(faded.length - 2, 14); b++) faded[b] = 0;
          if (faded[7] === cleanFrame[7]) faded[7] = (faded[7] ?? 0) ^ 0x55;
          const beforeErr = decoderRef.current?.stats.packetsCrcError ?? 0;
          await sendOneFrame(faded, seq, false);
          const afterErr = decoderRef.current?.stats.packetsCrcError ?? 0;
          if (afterErr > beforeErr) {
            pushLog({
              id: `rx-fade-${Date.now()}-${seq}`,
              dir: "RX",
              typeLabel: "CRC_FAIL",
              seq,
              bytes: cleanFrame[6]!,
              preview: "<40ms DROP-OUT — REJECTED BY CRC-16>",
              rawHex: Array.from(faded)
                .map((b) => b.toString(16).padStart(2, "0"))
                .join(" "),
            });
            setStatusBanner(`Acoustic drop-out caught by CRC-16 on #${seq}! Executing ARQ retransmit...`);
            await sendOneFrame(cleanFrame, seq, true);
          }
        } else if (feedLoopback && glitchArmedRef.current && (cleanFrame[4] === PACKET_TYPE.OPENUI_CHUNK || cleanFrame[4] === PACKET_TYPE.OPENUI_ZIP)) {
          glitchArmedRef.current = false;
          const badFrame = cleanFrame.slice();
          badFrame[7] = (badFrame[7] ?? 0) ^ 0xff; // Flip bits to prove CRC-16 catches corruption
          const beforeErr = decoderRef.current?.stats.packetsCrcError ?? 0;
          await sendOneFrame(badFrame, seq, false);
          const afterErr = decoderRef.current?.stats.packetsCrcError ?? 0;
          if (afterErr > beforeErr) {
            pushLog({
              id: `rx-crc-${Date.now()}-${seq}`,
              dir: "RX",
              typeLabel: "CRC_FAIL",
              seq,
              bytes: cleanFrame[6]!,
              preview: "<CORRUPTED — REJECTED BY CRC-16>",
              rawHex: Array.from(badFrame)
                .map((b) => b.toString(16).padStart(2, "0"))
                .join(" "),
            });
            setStatusBanner(`CRC-16 rejected corrupted frame #${seq}! Triggering ARQ retry...`);
            await sendOneFrame(cleanFrame, seq, true);
          }
        } else {
          await sendOneFrame(cleanFrame, seq, false);
        }
        if (!txAbortRef.current && decodeRunIdRef.current === txRunId) {
          setTxProgress(Math.round(((idx + 1) / frames.length) * 100));
        }
      }

      if (decodeRunIdRef.current === txRunId) {
        setTransmitting(false);
      }
    },
    [ensureAudioCtx, noiseLevel, profileId, pushLog, volume],
  );

  const playAckChime = useCallback(() => {
    try {
      const ctx = ensureAudioCtx();
      const t0 = ctx.currentTime + 0.02;
      [1046.5, 1567.98].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, t0 + idx * 0.09);
        g.gain.setValueAtTime(0.0001, t0 + idx * 0.09);
        g.gain.exponentialRampToValueAtTime(Math.max(0.02, volume * 0.25), t0 + idx * 0.09 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + idx * 0.09 + 0.22);
        osc.connect(g).connect(ctx.destination);
        osc.start(t0 + idx * 0.09);
        osc.stop(t0 + idx * 0.09 + 0.24);
      });
    } catch {
      // silent environments ignore audio chime
    }
  }, [ensureAudioCtx, volume]);

  const handleDecodedPacket = useCallback(
    (pkt: DecodedPacket, via = "Loopback") => {
      const preview =
        pkt.type === PACKET_TYPE.OPENUI_END
          ? "<EOF>"
          : pkt.type === PACKET_TYPE.OPENUI_ZIP
            ? Array.from(pkt.payload.slice(0, 12))
                .map((b) => b.toString(16).padStart(2, "0"))
                .join(" ")
            : new TextDecoder().decode(pkt.payload).replace(/\n/g, "\\n");

      pushLog({
        id: `rx-${Date.now()}-${Math.random()}`,
        dir: "RX",
        typeLabel:
          pkt.type === PACKET_TYPE.CHIRP_ACTION
            ? "CHIRP_ACT"
            : pkt.type === PACKET_TYPE.OPENUI_ZIP
              ? "ZIP_CHUNK"
              : pkt.type === PACKET_TYPE.OPENUI_END
                ? "END"
                : "UI_CHUNK",
        seq: pkt.seq,
        bytes: pkt.payload.length,
        preview,
        rawHex: pkt.rawHex,
      });

      const lastSnr = decoderRef.current?.stats.lastAnalysis?.snrDb;
      if (typeof lastSnr === "number" && Number.isFinite(lastSnr)) {
        setSnrHistory((prev) => [...prev, Math.round(lastSnr * 10) / 10].slice(-24));
      }

      if (pkt.type !== PACKET_TYPE.CHIRP_ACTION) {
        // Sequence zero can restart a lost transfer, except at the 8-bit wrap.
        if (pkt.seq === 0 && pkt.type !== PACKET_TYPE.OPENUI_END && !reception.current.wrapping) {
          reception.current = new Reception();
          setReceivedVia("");
          setRxProgram("");
        }
        const active = reception.current;
        try {
          const result = active.accept(pkt);
          if (!result.done) {
            setRxStreaming(true);
            setRxProgram(result.text);
            setStatusBanner(via + " · Receiving " + active.bytes + " bytes…");
            return;
          }
          const completed = new Reception();
          reception.current = completed;
          const finish = (text: string) => {
            if (reception.current !== completed) return;
            setRxProgram(text);
            setReceivedVia(via);
            setRxStreaming(false);
            playAckChime();
            setStatusBanner(via + " · " + active.bytes + " B received · Sequence and CRC-16 verified");
          };
          if (result.compressed) {
            void decompressOpenUIPayload(result.compressed).then(finish).catch(() => {
              if (reception.current !== completed) return;
              setRxStreaming(false);
              setStatusBanner("Acoustic-Zip decode failed. Resend from the start.");
            });
          } else finish(result.text);
        } catch (err) {
          reception.current = new Reception();
          setRxProgram("");
          setReceivedVia("");
          setRxStreaming(false);
          setStatusBanner(err instanceof Error ? err.message : "Incomplete transmission.");
        }
      } else {
        const actionId = new TextDecoder().decode(pkt.payload);
        if (via === "Loopback") decodedAction.current = actionId;
        if (isFlightPacket(actionId) || pendingFlight.current) {
          // The sender answers only a decoded choice for the pending question.
          if (via !== "Microphone" || stationModeRef.current !== "transmitter") return;
          const reply = flightReply(pendingFlight.current, actionId);
          if (!reply) {
            setStatusBanner("Ignored a reply for a different flight.");
            return;
          }
          pendingFlight.current = "";
          setChoice(reply.choice);
          setTxProgram(reply.response);
          setStatusBanner("Microphone decoded " + reply.choice + ". Sending a confirmation card.");
          void transmitFrames(chunkTextToFrames(reply.response, 32), true, false, 0.45);
          return;
        }
        setStatusBanner(`Decoded acoustic chirp-back action: "${actionId}" — transmitting response!`);
        if (via === "Microphone" && stationModeRef.current === "transmitter") {
          const preset =
            ACOUSTIC_PRESETS.find((p) => p.id === selectedPresetRef.current) ?? ACOUSTIC_PRESETS[0]!;
          const follow = customFollowUpRef.current || preset.chirpFollowUpProgram;
          setTxProgram(follow);
          void transmitFrames(chunkTextToFrames(follow, 16), true, false);
        }
      }
    },
    [playAckChime, pushLog, transmitFrames],
  );

  // Initialize Goertzel decoder
  useEffect(() => {
    const sr = audioCtxRef.current?.sampleRate ?? 48000;
    decoderRef.current = new AcousticStreamDecoder(sr, MODEM_PROFILES[profileId], handleDecodedPacket);
  }, [handleDecodedPacket, profileId]);

  // Live Oscilloscope Canvas animation
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const g = canvas.getContext("2d");
        if (g) {
          const w = canvas.width;
          const h = canvas.height;
          g.fillStyle = "#06090d";
          g.fillRect(0, 0, w, h);

          g.strokeStyle = "rgba(56, 242, 156, 0.12)";
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(0, h / 2);
          g.lineTo(w, h / 2);
          g.stroke();

          const samples = latestWaveRef.current;
          g.strokeStyle = "#38f29c";
          g.lineWidth = 2;
          g.beginPath();
          if (samples.length > 1) {
            for (let i = 0; i < samples.length; i++) {
              const x = (i / (samples.length - 1)) * w;
              const y = h / 2 - samples[i]! * (h * 0.42);
              if (i === 0) g.moveTo(x, y);
              else g.lineTo(x, y);
            }
          }
          g.stroke();
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Scrolling 8-band Goertzel waterfall spectrogram
  useEffect(() => {
    const wf = waterfallRef.current;
    if (!wf) return;
    const ctx = wf.getContext("2d");
    if (!ctx) return;
    const w = wf.width;
    const h = wf.height;
    // Shift existing spectrogram left by 4px
    const img = ctx.getImageData(4, 0, Math.max(1, w - 4), h);
    ctx.putImageData(img, 0, 0);
    const bandH = h / 8;
    for (let i = 0; i < 8; i++) {
      const p = toneBars[i] ?? 0;
      const intensity = Math.min(1, Math.sqrt(p) * 35);
      if (intensity < 0.05) {
        ctx.fillStyle = "#06090d";
      } else if (i < 4) {
        ctx.fillStyle = `rgba(56, 189, 248, ${intensity.toFixed(2)})`;
      } else {
        ctx.fillStyle = `rgba(56, 242, 156, ${intensity.toFixed(2)})`;
      }
      ctx.fillRect(w - 4, (7 - i) * bandH, 4, bandH);
    }
  }, [toneBars]);

  const releaseWakeLock = useCallback(() => {
    const sentinel = wakeLockRef.current;
    wakeLockRef.current = null;
    setWakeLocked(false);
    if (sentinel) {
      void sentinel.release().catch(() => {
        // ignore already released
      });
    }
  }, []);

  const requestWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void>; addEventListener: (ev: string, fn: () => void) => void }> };
      };
      if (!nav.wakeLock) return;
      const sentinel = await nav.wakeLock.request("screen");
      if (!micStreamRef.current) {
        void sentinel.release().catch(() => {});
        return;
      }
      sentinel.addEventListener("release", () => {
        if (wakeLockRef.current === sentinel) {
          wakeLockRef.current = null;
          setWakeLocked(false);
        }
      });
      wakeLockRef.current = sentinel;
      setWakeLocked(true);
    } catch {
      // Unsupported browser or low-battery policy — fail gracefully
    }
  }, []);

  const stopMic = useCallback(() => {
    micStartGenRef.current++;
    micNodeRef.current?.disconnect();
    micNodeRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    releaseWakeLock();
    setMicActive(false);
    setMicLevelPct(0);
    setCarrierLocked(false);
  }, [releaseWakeLock]);

  const startMic = useCallback(async () => {
    stopMic();
    const myGen = micStartGenRef.current;
    try {
      const ctx = ensureAudioCtx();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      if (micStartGenRef.current !== myGen) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      abortActiveAudio();
      reception.current = new Reception();
      setRxStreaming(false);
      setRxProgram("");
      setReceivedVia("");
      setRxBytes(0);
      setRxPacketsOk(0);
      setRxCrcErr(0);
      micStreamRef.current = stream;
      decoderRef.current = new AcousticStreamDecoder(
        ctx.sampleRate,
        MODEM_PROFILES[profileId],
        (pkt) => handleDecodedPacket(pkt, "Microphone"),
      );

      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      proc.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0);
        latestWaveRef.current = input.slice(0, 512);
        if (decoderRef.current) {
          decoderRef.current.pushSamples(input);
          setMicLevelPct(Math.round(Math.min(100, decoderRef.current.stats.lastSignalLevel * 180)));
          setRxBytes(decoderRef.current.stats.bytesReceived);
          setRxPacketsOk(decoderRef.current.stats.packetsOk);
          setRxCrcErr(decoderRef.current.stats.packetsCrcError);
          setCarrierLocked(decoderRef.current.stats.locked);
          const an = decoderRef.current.stats.lastAnalysis;
          if (an) {
            setToneBars([...an.lowPowers, ...an.highPowers]);
            setDetectedTonePair({
              lowIdx: an.lowIndex,
              highIdx: an.highIndex,
              nibble: an.nibble,
              locked: decoderRef.current.stats.locked,
              snrDb: an.snrDb,
            });
          }
        }
      };
      source.connect(proc);
      proc.connect(ctx.destination); // silent pass-through node required by some browsers
      micNodeRef.current = proc;
      setMicActive(true);
      void requestWakeLock();
      setStatusBanner("Microphone live · Listening for dual-band FSK OpenUI frames...");
    } catch (err) {
      if (micStartGenRef.current === myGen) {
        setStatusBanner(
          `Microphone error: ${err instanceof Error ? err.message : "permission denied"}`,
        );
      }
    }
  }, [abortActiveAudio, ensureAudioCtx, handleDecodedPacket, profileId, requestWakeLock, stopMic]);

  useEffect(() => {
    if (!micActive) return;
    const onVis = () => {
      if (document.visibilityState === "visible" && micStreamRef.current && !wakeLockRef.current) {
        void requestWakeLock();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [micActive, requestWakeLock]);

  useEffect(() => stopMic, [stopMic]);

  useEffect(() => {
    return () => {
      decodeRunIdRef.current++;
      txAbortRef.current = true;
      for (const node of handshakeNodesRef.current) {
        try {
          node.stop();
        } catch {
          // ignore already stopped
        }
      }
      handshakeNodesRef.current = [];
      for (const node of txAudioNodesRef.current) {
        try {
          node.stop();
        } catch {
          // ignore already stopped
        }
      }
      txAudioNodesRef.current = [];
      nextPlayTimeRef.current = 0;
      try {
        wavSourceRef.current?.stop();
        wavSourceRef.current = null;
      } catch {
        // ignore already stopped
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        void audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const handleStartTransmit = async () => {
    if (stationMode === "loopback") stopMic();
    pendingFlight.current = "";
    setChoice("");
    setFlight("");
    setCheckCode("");
    const runId = ++decodeRunIdRef.current;
    txAbortRef.current = false;
    const ctx = ensureAudioCtx();
    reception.current = new Reception();
    setReceivedVia("");
    setRxStreaming(false);
    setRxProgram("");
    setRxBytes(0);
    setRxPacketsOk(0);
    setRxCrcErr(0);
    setElapsedSec(0);
    setPacketLog([]);
    decoderRef.current = new AcousticStreamDecoder(
      ctx.sampleRate,
      MODEM_PROFILES[profileId],
      handleDecodedPacket,
    );

    let programToSend = txProgram;
    setCustomFollowUp(null);
    if (customPrompt.trim() || llmKey.trim()) {
      setStatusBanner("Compiling ultra-compact OpenUI Lang payload...");
      try {
        const res = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: customPrompt.trim() || undefined,
            presetId: selectedPresetId,
            llmApiKey: llmKey.trim() || undefined,
            llmProvider,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as { program?: string; followUpProgram?: string; warning?: string };
        if (json.program) {
          programToSend = json.program;
          setTxProgram(json.program);
        }
        if (json.followUpProgram) {
          setCustomFollowUp(json.followUpProgram);
        }
        if (json.warning) {
          setStatusBanner(`Shield/Compiler note: ${json.warning}`);
        }
      } catch (err) {
        setStatusBanner(`Compiler error (${err instanceof Error ? err.message : "offline"}) — transmitting active TX buffer.`);
      }
    }

    if (txAbortRef.current || decodeRunIdRef.current !== runId) {
      setStatusBanner("Transmission aborted before handshake.");
      return;
    }

    try {
      const handshakeDurSec = playV34Handshake(false);
      if (handshakeDurSec > 0) {
        setStatusBanner("Playing V.34-style acoustic handshake (0.8s) before frame #0...");
        await new Promise((r) => setTimeout(r, Math.round(handshakeDurSec * 1000)));
        if (txAbortRef.current || decodeRunIdRef.current !== runId) {
          setStatusBanner("Transmission aborted before frame #0.");
          return;
        }
      }
      if (zipEnabled) {
        const zipped = await compressOpenUIPayload(programToSend);
        if (txAbortRef.current || decodeRunIdRef.current !== runId) return;
        setZipBytesCount(zipped.length);
        setStatusBanner(
          `Acoustic-Zip compressed ${new TextEncoder().encode(programToSend).length} B -> ${zipped.length} B (${chunkSize}B FSK frames)...`,
        );
        const frames = chunkBytesToFrames(zipped, PACKET_TYPE.OPENUI_ZIP, chunkSize);
        await transmitFrames(frames, true, stationMode === "loopback");
      } else {
        setZipBytesCount(null);
        setStatusBanner(`Modulating ${new TextEncoder().encode(programToSend).length} bytes into ${chunkSize}B FSK frames...`);
        const frames = chunkTextToFrames(programToSend, chunkSize);
        await transmitFrames(frames, true, stationMode === "loopback");
      }
    } catch (err) {
      setTransmitting(false);
      setStatusBanner(`Transmit error: ${err instanceof Error ? err.message : "unknown failure"}`);
    }
  };

  const sendCheck = async (interactive = false) => {
    abortActiveAudio();
    stopMic();
    const code = String(crypto.getRandomValues(new Uint16Array(1))[0]! % 10000).padStart(4, "0");
    const program = interactive ? questionCard(code) : soundCheck(code);
    pendingFlight.current = interactive ? code : "";
    setFlight(pendingFlight.current);
    setChoice("");
    setCheckCode(code);
    setTxProgram(program);
    setCustomPrompt("");
    setCustomFollowUp(null);
    setRxProgram("");
    setRxStreaming(false);
    setReceivedVia("");
    setRxBytes(0);
    setRxPacketsOk(0);
    setRxCrcErr(0);
    setPacketLog([]);
    reception.current = new Reception();
    setStatusBanner("Sending a fresh OpenUI card over sound…");
    try {
      const ctx = ensureAudioCtx();
      decoderRef.current = new AcousticStreamDecoder(ctx.sampleRate, MODEM_PROFILES[profileId], handleDecodedPacket);
      const run = decodeRunIdRef.current;
      await transmitFrames(chunkTextToFrames(program, 32), true, stationMode === "loopback");
      if (run === decodeRunIdRef.current && stationMode === "transmitter") {
        setStatusBanner(interactive ? "Question sent. Listen for a reply before the phone chooses." :
          "Sent. Compare the digits on the listening phone.");
      }
    } catch {
      setTransmitting(false);
      setStatusBanner("Could not play the sound check. Enable audio and try again.");
    }
  };

  const runDspSelfTest = () => {
    const sample = 'root=Deck("T","S",[Metric("OK","100%")])';
    const results: string[] = [];
    for (const pid of ["dialup", "turbo", "ultrasonic"] as ModemProfileId[]) {
      const prof = MODEM_PROFILES[pid];
      const sr = pid === "dialup" ? 44100 : 48000;
      const frames = chunkTextToFrames(sample, 32);
      const wireBytesTotal = frames.reduce((s, f) => s + f.length, 0);
      const t0 = performance.now();
      const rx: Uint8Array[] = [];
      const dec = new AcousticStreamDecoder(sr, prof, (p) => {
        if (p.type === PACKET_TYPE.OPENUI_CHUNK) rx.push(p.payload);
      });
      // Inject 1 bad frame first to confirm CRC-16 rejects faults
      const bad = frames[0]!.slice();
      bad[7] = (bad[7] ?? 0) ^ 0xff;
      dec.pushSamples(modulateFrameToPCM(bad, sr, prof, 0.25));
      for (const f of frames) {
        const pcm = modulateFrameToPCM(f, sr, prof, 0.25);
        for (let i = 0; i < pcm.length; i++) pcm[i] = pcm[i]! + Math.sin(i * 1.3) * 0.02;
        dec.pushSamples(pcm);
      }
      dec.pushSamples(new Float32Array(2048));
      const dt = Math.round(performance.now() - t0);
      const merged = new TextDecoder().decode(
        rx.reduce((acc, c) => {
          const out = new Uint8Array(acc.length + c.length);
          out.set(acc, 0);
          out.set(c, acc.length);
          return out;
        }, new Uint8Array(0)),
      );
      const ok = merged === sample && dec.stats.packetsCrcError >= 1;
      results.push(`${pid}(${sr / 1000}kHz): ${ok ? "PASS" : "FAIL"} [${wireBytesTotal}B, ${dt}ms, CRC ${dec.stats.packetsCrcError}]`);
    }
    setSelfTestResult(`DSP SELF-TEST → ${results.join(" · ")}`);
  };

  const handleRunNoiseCurve = () => {
    setNoiseCurveBusy(true);
    setTimeout(() => {
      const pts = runAwgnNoiseSweep();
      setNoiseCurve(pts);
      setNoiseCurveBusy(false);
      setStatusBanner("AWGN Waterfall Curve complete (Clean → -12.2 dB negative SNR across 3 profiles).");
    }, 10);
  };

  const handleExportWav = async () => {
    try {
      const frames = zipEnabled
        ? chunkBytesToFrames(await compressOpenUIPayload(txProgram), PACKET_TYPE.OPENUI_ZIP, chunkSize)
        : chunkTextToFrames(txProgram, chunkSize);
      const wavBytes = framesToWavBytes(frames, 48000, MODEM_PROFILES[profileId], Math.max(0.15, volume), wavIncludeHandshake);
      const filename = `openui-${selectedPresetId}${zipEnabled ? "-zip" : ""}-${profileId}.wav`;
      const blob = new Blob([wavBytes.slice().buffer], { type: "audio/wav" });
      const url = URL.createObjectURL(blob);
      setLastWav({ url, label: filename, bytes: wavBytes.length, isObjectUrl: true });
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      setStatusBanner(`Exported ${wavBytes.length.toLocaleString("en-US")} B WAV (${MODEM_PROFILES[profileId].label}${zipEnabled ? " · Zip" : ""}) — ready to replay inline!`);
    } catch (err) {
      setStatusBanner(`WAV export error: ${err instanceof Error ? err.message : "failed"}`);
    }
  };

  const decodeWavBytes = async (bytes: Uint8Array, targetProfileId: ModemProfileId, label?: string, expectedRunId?: number) => {
    const runId = expectedRunId ?? ++decodeRunIdRef.current;
    if (decodeRunIdRef.current !== runId) return;
    txAbortRef.current = true;
    for (const node of handshakeNodesRef.current) {
      try {
        node.stop();
      } catch {
        // ignore already stopped
      }
    }
    handshakeNodesRef.current = [];
    for (const node of txAudioNodesRef.current) {
      try {
        node.stop();
      } catch {
        // ignore already stopped
      }
    }
    txAudioNodesRef.current = [];
    nextPlayTimeRef.current = 0;
    setTransmitting(false);
    const wav = parseWavBytes(bytes);
    pendingFlight.current = "";
    setChoice("");
    setFlight("");
    setCheckCode("");
    stopMic();
    reception.current = new Reception();
    setReceivedVia("");
    setRxStreaming(false);
    setRxProgram("");
    setRxBytes(0);
    setRxPacketsOk(0);
    setRxCrcErr(0);
    setSnrHistory([]);
    setNibbleHits(Array(16).fill(0));
    setRaceOuiPct(0);
    setRaceJsonPct(0);
    setPacketLog([]);
    setSelectedPacketId(null);
    setProfileId(targetProfileId);
    setStatusBanner(`Decoding ${label || "WAV"} (${wav.sampleRate} Hz · ${MODEM_PROFILES[targetProfileId].label})...`);

    if (playWavAudio) {
      try {
        wavSourceRef.current?.stop();
        const ctx = ensureAudioCtx();
        const decodedBuf = await ctx.decodeAudioData(bytes.slice().buffer);
        if (decodeRunIdRef.current !== runId) return;
        const src = ctx.createBufferSource();
        src.buffer = decodedBuf;
        const gainNode = ctx.createGain();
        gainNode.gain.value = Math.max(0.1, Math.min(1, volume * 2));
        src.connect(gainNode).connect(ctx.destination);
        src.start();
        wavSourceRef.current = src;
      } catch {
        // continue visual DSP decode even if audio playback is blocked
      }
    }

    const dec = new AcousticStreamDecoder(wav.sampleRate, MODEM_PROFILES[targetProfileId], (pkt) => handleDecodedPacket(pkt, "WAV file"));
    decoderRef.current = dec;
    for (let off = 0; off < wav.samples.length; off += 2048) {
      if (decodeRunIdRef.current !== runId) return;
      const chunk = wav.samples.slice(off, off + 2048);
      latestWaveRef.current = chunk.slice(0, 512);
      dec.pushSamples(chunk);
      setRxBytes(dec.stats.bytesReceived);
      setRxPacketsOk(dec.stats.packetsOk);
      setRxCrcErr(dec.stats.packetsCrcError);
      setCarrierLocked(dec.stats.locked);
      const an = dec.stats.lastAnalysis;
      if (an) {
        setToneBars([...an.lowPowers, ...an.highPowers]);
        setNibbleHits((prev) => {
          const next = prev.slice();
          next[an.nibble] = (next[an.nibble] ?? 0) + 1;
          return next;
        });
        setDetectedTonePair({
          lowIdx: an.lowIndex,
          highIdx: an.highIndex,
          nibble: an.nibble,
          locked: dec.stats.locked,
          snrDb: an.snrDb,
        });
      }
      await new Promise((r) => setTimeout(r, 8));
    }
    if (decodeRunIdRef.current === runId) {
      if (reception.current.bytes || !dec.stats.packetsOk) {
        reception.current = new Reception();
        setRxProgram("");
        setRxStreaming(false);
        setReceivedVia("");
        setStatusBanner("No complete transfer. Check the WAV profile or try another recording.");
      }
      setCarrierLocked(false);
    }
  };

  const handleDecodeWavFile = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const blob = new Blob([bytes.slice().buffer], { type: "audio/wav" });
      const url = URL.createObjectURL(blob);
      setLastWav({ url, label: file.name, bytes: bytes.length, isObjectUrl: true });
      await decodeWavBytes(bytes, profileId, file.name);
    } catch (err) {
      setStatusBanner(`WAV decode error: ${err instanceof Error ? err.message : "invalid WAV"}`);
    }
  };

  const handleLoadSampleWav = async (
    url: string,
    targetProfileId: ModemProfileId,
    label: string,
    presetId: string,
    zip: boolean,
    chunk: 16 | 32,
  ) => {
    const runId = ++decodeRunIdRef.current;
    txAbortRef.current = true;
    try {
      const preset = ACOUSTIC_PRESETS.find((p) => p.id === presetId);
      if (preset) {
        setSelectedPresetId(preset.id);
        setTxProgram(preset.openuiProgram);
      }
      setZipEnabled(zip);
      setChunkSize(chunk);
      setStatusBanner(`Fetching real acoustic capture: ${label}...`);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (decodeRunIdRef.current !== runId) return;
      setLastWav({ url, label, bytes: bytes.length, isObjectUrl: false });
      await decodeWavBytes(bytes, targetProfileId, label, runId);
    } catch (err) {
      setStatusBanner(`Sample WAV error: ${err instanceof Error ? err.message : "failed to load"}`);
    }
  };

  const playV34Handshake = (force = false): number => {
    if (!force && !handshakeEnabled) return 0;
    try {
      const ctx = ensureAudioCtx();
      const t0 = ctx.currentTime + 0.01;
      const ans = ctx.createOscillator();
      const ansGain = ctx.createGain();
      ans.type = "sine";
      ans.frequency.setValueAtTime(2100, t0);
      ansGain.gain.setValueAtTime(0.0001, t0);
      ansGain.gain.exponentialRampToValueAtTime(Math.max(0.03, volume * 0.28), t0 + 0.025);
      ansGain.gain.setValueAtTime(Math.max(0.03, volume * 0.28), t0 + 0.22);
      ansGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.28);
      ans.connect(ansGain).connect(ctx.destination);
      ans.start(t0);
      ans.stop(t0 + 0.29);

      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(1200, t0 + 0.28);
      osc.frequency.setValueAtTime(2400, t0 + 0.36);
      osc.frequency.setValueAtTime(1200, t0 + 0.44);
      osc.frequency.exponentialRampToValueAtTime(2600, t0 + 0.56);
      osc.frequency.exponentialRampToValueAtTime(1400, t0 + 0.72);
      gainNode.gain.setValueAtTime(0.0001, t0 + 0.27);
      gainNode.gain.exponentialRampToValueAtTime(Math.max(0.04, volume * 0.36), t0 + 0.31);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.74);
      osc.connect(gainNode).connect(ctx.destination);
      osc.start(t0 + 0.27);
      osc.stop(t0 + 0.76);
      handshakeNodesRef.current.push(ans, osc);
      osc.onended = () => {
        handshakeNodesRef.current = handshakeNodesRef.current.filter((n) => n !== ans && n !== osc);
      };
      // Reserve speaker timeline so FSK packet #0 never collides with the V.34 greeting over real air
      nextPlayTimeRef.current = Math.max(nextPlayTimeRef.current, t0 + 0.82);
      if (force) setStatusBanner("Played V.34-style acoustic handshake (2,100 Hz ANS + 1,200/2,400 Hz sync burst)!");
      return 0.82;
    } catch {
      if (force) setStatusBanner("Audio output unavailable in this environment.");
      return 0;
    }
  };

  const playCalibrationSweep = () => {
    try {
      const ctx = ensureAudioCtx();
      const t0 = ctx.currentTime + 0.02;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(440, t0);
      osc.frequency.exponentialRampToValueAtTime(2880, t0 + 0.55);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.06, volume * 0.45), t0 + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.6);
      osc.connect(g).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.62);
      setStatusBanner("Calibration sweep played (440 Hz → 2,880 Hz) — adjust mic/speaker gain until optimal!");
    } catch {
      setStatusBanner("Audio output unavailable in this environment.");
    }
  };

  const playSingleCarrierTone = (freqHz: number, bandLabel: string) => {
    try {
      const ctx = ensureAudioCtx();
      const t0 = ctx.currentTime + 0.01;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freqHz, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.05, volume * 0.4), t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);
      osc.connect(g).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.26);
      setStatusBanner(`Carrier audition ${bandLabel}: ${freqHz.toLocaleString("en-US")} Hz pure 4-FSK sine`);
    } catch {
      setStatusBanner("Audio output unavailable in this environment.");
    }
  };

  const handleStartRacePreview = () => {
    if (raceTimerRef.current !== null) window.clearInterval(raceTimerRef.current);
    const ratio = Math.max(1.2, jsonBytes / Math.max(wireBytes, 1));
    const ouiDurationMs = 1800;
    const jsonDurationMs = Math.min(8200, ouiDurationMs * ratio);
    const t0 = performance.now();
    setRaceRunning(true);
    setRaceOuiPct(0);
    setRaceJsonPct(0);
    raceTimerRef.current = window.setInterval(() => {
      const elapsed = performance.now() - t0;
      const nextOui = Math.min(100, Math.round((elapsed / ouiDurationMs) * 100));
      const nextJson = Math.min(100, Math.round((elapsed / jsonDurationMs) * 100));
      setRaceOuiPct(nextOui);
      setRaceJsonPct(nextJson);
      if (nextOui >= 100 && nextJson >= 100) {
        if (raceTimerRef.current !== null) {
          window.clearInterval(raceTimerRef.current);
          raceTimerRef.current = null;
        }
        setRaceRunning(false);
      }
    }, 50);
  };

  const handleChirpBack = async (label: string, actionId: string) => {
    abortActiveAudio(`Chirping "${label}" (${actionId}) back over sound!`);
    const chirpRunId = decodeRunIdRef.current;
    if (stationMode === "loopback") {
      // Imported WAVs can use a different sample rate than this AudioContext.
      // Decode the return packet from fresh PCM, independent of file playback.
      decodedAction.current = null;
      decoderRef.current = new AcousticStreamDecoder(
        ensureAudioCtx().sampleRate, MODEM_PROFILES[profileId], handleDecodedPacket,
      );
      const ackFrame = encodePacket(
        PACKET_TYPE.CHIRP_ACTION,
        99,
        new TextEncoder().encode(actionId),
      );
      await transmitFrames([ackFrame], true, true);
      if (txAbortRef.current || decodeRunIdRef.current !== chirpRunId) return;
      if (decodedAction.current !== actionId) {
        setStatusBanner("Reply was not decoded. Reduce noise and try again.");
        return;
      }
      const vote = flightReply(pendingFlight.current, decodedAction.current);
      if (isFlightPacket(actionId) && !vote) {
        setStatusBanner("This flight is closed. Send a new question.");
        return;
      }
      if (vote) {
        pendingFlight.current = "";
        setChoice(vote.choice);
      }
      const preset = ACOUSTIC_PRESETS.find((p) => p.id === selectedPresetId) ?? ACOUSTIC_PRESETS[0]!;
      reception.current = new Reception();
      setReceivedVia("");
      setRxStreaming(false);
      setRxProgram("");
      const follow = vote?.response || customFollowUpRef.current || preset.chirpFollowUpProgram;
      setTxProgram(follow);
      await transmitFrames(chunkTextToFrames(follow, vote ? 32 : chunkSize), true, true);
    } else {
      const ackFrame = encodePacket(
        PACKET_TYPE.CHIRP_ACTION,
        99,
        new TextEncoder().encode(actionId),
      );
      await transmitFrames([ackFrame], true, false);
    }
  };

  useEffect(() => {
    if (!flight || txProgram === questionCard(flight) || (choice && isFlightCard(txProgram))) return;
    pendingFlight.current = "";
    setFlight("");
    setChoice("");
  }, [flight, choice, txProgram]);

  const showFlight = isFlightCard(rxProgram);
  const openuiBytes = new TextEncoder().encode(txProgram).length;
  const wireBytes = zipEnabled && zipBytesCount ? zipBytesCount : openuiBytes;
  const jsonBytes = Math.max(openuiBytes, estimateEquivalentJsonBytes(txProgram));
  const savingsPct = Math.max(0, Math.round((1 - wireBytes / Math.max(jsonBytes, 1)) * 100));
  const profile = MODEM_PROFILES[profileId];
  const framingEfficiency = chunkSize / (chunkSize + 9); // 4B magic + 3B hdr + 2B CRC
  const effectiveGoodputBps = Math.round(profile.bps * framingEfficiency);
  const openuiEtaSec = ((wireBytes * 8) / effectiveGoodputBps).toFixed(1);
  const jsonEtaSec = ((jsonBytes * 8) / effectiveGoodputBps).toFixed(1);

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#080b0f] text-[#e6edf3]">
      <header className="border-b border-[#1f2a38] bg-[#0c1118]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#38f29c]/40 bg-[#38f29c]/10 text-[#38f29c]">
              <Waves className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white">BurnTheBaud</h1>
                <span className="font-mono-code whitespace-nowrap rounded-full border border-[#ffb020]/40 bg-[#ffb020]/10 px-2.5 py-0.5 text-[10px] font-bold uppercase text-[#ffb020]">
                  Wildcard · 4-FSK Modem
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Real Dual-Band 4-FSK Audio Modem streaming OpenUI Lang 1.0 over sound waves — no Wi-Fi, no mockups
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={transmitting}
              onClick={() => {
                const deadDrop = ACOUSTIC_PRESETS.find((p) => p.id === "deaddrop") ?? ACOUSTIC_PRESETS[0]!;
                setStationMode("loopback");
                setProfileId("turbo");
                setChunkSize(32);
                setZipEnabled(true);
                setSelectedPresetId(deadDrop.id);
                setCustomPrompt("");
                setCustomFollowUp(null);
                setTxProgram(deadDrop.openuiProgram);
                setStatusBanner("Instant Demo launched: Turbo Chirp + 32B Fast + Acoustic-Zip!");
                void handleLoadSampleWav("/samples/deaddrop-zip-turbo.wav", "turbo", "deaddrop-zip-turbo.wav", "deaddrop", true, 32);
              }}
              className="font-mono-code inline-flex items-center gap-1.5 rounded-xl bg-[#ffb020] px-3 py-1.5 text-xs font-bold text-[#080b0f] hover:bg-[#ffc04d] disabled:opacity-50"
            >
              <Zap className="h-3.5 w-3.5" />
              Instant Demo
            </button>
            {(["loopback", "transmitter", "receiver"] as StationMode[]).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={stationMode === m}
                onClick={() => {
                  setStationMode(m);
                  if (m !== "receiver" && m !== "transmitter") stopMic();
                }}
                className={`font-mono-code rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  stationMode === m
                    ? "bg-[#38f29c] text-[#080b0f]"
                    : "border border-[#1f2a38] bg-[#0f141c] text-slate-300 hover:border-[#38f29c]"
                }`}
              >
                {m === "loopback"
                  ? "1-Device Loopback"
                  : m === "transmitter"
                    ? "Air-Gap Sender"
                    : "Air-Gap Receiver (Mic)"}
              </button>
            ))}
            <button
              type="button"
              aria-expanded={showQrModal}
              onClick={() => setShowQrModal((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                showQrModal
                  ? "border-[#38f29c] bg-[#38f29c]/15 text-[#38f29c]"
                  : "border-[#1f2a38] bg-[#0f141c] text-slate-300 hover:border-[#38f29c]"
              }`}
              title="Phone Air-Gap Receiver QR Code"
            >
              <QrCode className="h-3.5 w-3.5" />
              Phone QR
            </button>
            <button
              type="button"
              aria-expanded={showKeys}
              aria-label="Toggle optional LLM API key panel"
              onClick={() => setShowKeys((v) => !v)}
              className="rounded-xl border border-[#1f2a38] bg-[#0f141c] p-2 text-slate-300 hover:border-[#38bdf8]"
              title="Optional LLM API Key"
            >
              <KeyRound className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-5 py-6">
        <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-[#254343] bg-[#0c191c] p-4">
          <div className="min-w-0 flex-1 basis-48">
            <h2 className="font-semibold text-white">Send a question through sound</h2>
            <p className="mt-1 text-xs text-slate-300">
              {stationMode === "receiver" ? "Listen first. When the sender is ready for a reply, tap a decoded choice." :
                stationMode === "transmitter" ? "Start the phone mic first. After sending, listen here for the phone’s reply." :
                "Try a two-way flight decision in browser loopback. The buttons arrive as tones and your choice chirps back."}
            </p>
            {flight && stationMode !== "receiver" && (
              <div role="status" className="mt-2 font-mono-code text-xs text-[#ffb020]">
                Flight {flight} · {choice ? "Decoded reply: " + choice : transmitting ? "Sending question…" :
                 stationMode === "transmitter" ? micActive ? "Listening for the phone" : "Enable reply mic" : "Choose on the decoded card"}
              </div>
            )}
            {receivedVia && rxProgram && (
              <div role="status" className="mt-2 font-mono-code text-xs text-[#38f29c]">
                {receivedVia} · {new TextEncoder().encode(rxProgram).length} B OpenUI · Sequence + CRC passed
              </div>
            )}
          </div>
          {stationMode !== "receiver" && (
            <>
              {checkCode && txProgram === soundCheck(checkCode) && (
                <strong className="font-mono-code text-xl tracking-widest text-[#ffb020]">TX {checkCode}</strong>
              )}
              <button type="button" disabled={transmitting} onClick={() => void sendCheck(true)}
                className="rounded-xl bg-[#ffb020] px-4 py-2 text-sm font-bold text-[#080b0f] disabled:opacity-50">
                Send flight decision
              </button>
              {flight && stationMode === "transmitter" && (
                <button type="button" disabled={transmitting} onClick={() => micActive ? stopMic() : void startMic()}
                  className="rounded-xl border border-[#38f29c] px-3 py-2 text-sm text-[#38f29c]">
                  {micActive ? "Stop reply mic" : "Listen for reply"}
                </button>
              )}
              <button type="button" disabled={transmitting} onClick={() => void sendCheck()}
                className="rounded-xl bg-[#38f29c] px-4 py-2 text-sm font-bold text-[#080b0f] disabled:opacity-50">
                {transmitting ? "Sending…" : "Send sound check"}
              </button>
            </>
          )}
          {receivedVia && (showFlight || rxProgram.startsWith('root=Deck("Sound check",')) && (
            <div className="min-w-0 flex-1 basis-56">
              <AcousticUiContext.Provider value={{
                onChirpBack: (lbl, aid) => void handleChirpBack(lbl, aid),
                busy: transmitting || rxStreaming,
              }}>
                <Renderer library={acousticLibrary} response={rxProgram} isStreaming={false} />
              </AcousticUiContext.Provider>
            </div>
          )}
        </section>
        {stationMode === "receiver" && (
          <section className="rounded-2xl border border-[#38f29c]/45 bg-[#0f141c] p-4 shadow-[0_0_24px_rgba(56,242,156,0.08)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    carrierLocked
                      ? "bg-[#38f29c] shadow-[0_0_8px_#38f29c]"
                      : micActive
                        ? "animate-pulse bg-[#38bdf8]"
                        : "bg-slate-500"
                  }`}
                />
                <span className="font-mono-code text-xs font-bold uppercase tracking-wider text-[#38f29c]">
                  Air-Gap Receiver HUD · {profile.label}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {wakeLocked && (
                  <span className="font-mono-code rounded-full border border-[#38bdf8]/45 bg-[#38bdf8]/15 px-2 py-0.5 text-[10px] font-bold uppercase text-[#38bdf8]">
                    Screen Awake
                  </span>
                )}
                <span
                  className={`font-mono-code rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                    carrierLocked
                      ? "border-[#38f29c]/50 bg-[#38f29c]/15 text-[#38f29c]"
                      : micActive
                        ? "border-[#38bdf8]/50 bg-[#38bdf8]/15 text-[#38bdf8]"
                        : "border-[#1f2a38] bg-[#080b0f] text-slate-400"
                  }`}
                >
                  {carrierLocked ? "Carrier Locked" : micActive ? "Listening" : "Standby"}
                </span>
                <button
                  type="button"
                  onClick={() => { stopMic(); setStationMode("loopback"); }}
                  className="font-mono-code rounded-lg border border-[#1f2a38] bg-[#080b0f] px-2 py-0.5 text-[10px] font-semibold text-slate-300 hover:border-[#38bdf8]"
                >
                  Exit Receiver
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => (micActive ? stopMic() : void startMic())}
              className={`font-mono-code mt-3 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-4 text-sm font-bold transition ${
                micActive
                  ? "bg-[#fb7185] text-[#080b0f] hover:bg-[#f45f75]"
                  : "bg-[#38f29c] text-[#080b0f] hover:bg-[#22d885]"
              }`}
            >
              {micActive ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              {micActive ? "STOP MIC" : "LISTEN VIA MIC"}
            </button>

            <div className="mt-3 grid grid-cols-3 gap-2 text-center font-mono-code">
              <div className="rounded-xl border border-[#1f2a38] bg-[#080b0f] px-2 py-2">
                <div className="text-[10px] uppercase text-slate-400">RX Bytes</div>
                <div className="text-sm font-bold text-white">{rxBytes}</div>
              </div>
              <div className="rounded-xl border border-[#1f2a38] bg-[#080b0f] px-2 py-2">
                <div className="text-[10px] uppercase text-slate-400">Frames OK</div>
                <div className="text-sm font-bold text-[#38f29c]">{rxPacketsOk}</div>
              </div>
              <div className="rounded-xl border border-[#1f2a38] bg-[#080b0f] px-2 py-2">
                <div className="text-[10px] uppercase text-slate-400">CRC Err</div>
                <div className={`text-sm font-bold ${rxCrcErr > 0 ? "text-[#fb7185]" : "text-slate-300"}`}>
                  {rxCrcErr}
                </div>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              {(["dialup", "turbo", "ultrasonic"] as ModemProfileId[]).map((pid) => {
                const active = profileId === pid;
                return (
                  <button
                    key={`hud-${pid}`}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      if (pid === profileId) return;
                      if (micActive) stopMic();
                      setProfileId(pid);
                      setStatusBanner(`Switched profile to ${MODEM_PROFILES[pid].label}${micActive ? " — tap LISTEN VIA MIC." : "."}`);
                    }}
                    className={`font-mono-code rounded-xl border px-2 py-2 text-[10.5px] font-bold transition ${
                      active
                        ? "border-[#38f29c] bg-[#38f29c]/15 text-[#38f29c]"
                        : "border-[#1f2a38] bg-[#080b0f] text-slate-300 hover:border-[#38bdf8]"
                    }`}
                  >
                    {pid === "dialup" ? "Dial-Up 143" : pid === "turbo" ? "Turbo 200" : "Ultrasonic"}
                  </button>
                );
              })}
            </div>

            {micActive && (
              <div className="mt-3 rounded-xl border border-[#1f2a38] bg-[#080b0f] p-2.5 text-[11px]">
                <div className="font-mono-code mb-1 flex justify-between">
                  <span className="text-slate-400">Mic Level</span>
                  <span className={micLevelPct > 85 ? "text-[#fb7185]" : micLevelPct > 18 ? "text-[#38f29c]" : "text-[#ffb020]"}>
                    {micLevelPct > 85 ? "CLIPPING" : micLevelPct > 18 ? "OPTIMAL" : "QUIET"} ({micLevelPct}%)
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[#1f2a38]">
                  <div
                    className={`h-full transition-all duration-75 ${
                      micLevelPct > 85 ? "bg-[#fb7185]" : micLevelPct > 18 ? "bg-[#38f29c]" : "bg-[#ffb020]"
                    }`}
                    style={{ width: `${Math.max(2, micLevelPct)}%` }}
                  />
                </div>
                {!carrierLocked && (
                  <div className="mt-1.5 font-mono-code text-[9.5px] text-slate-400">
                    Room advisor:{" "}
                    <strong className={micLevelPct > 45 ? "text-[#ffb020]" : "text-[#38f29c]"}>
                      {micLevelPct > 45
                        ? "LOUD ROOM — pick Dial-Up 143 & raise speaker volume"
                        : micLevelPct > 18
                          ? "MODERATE — Dial-Up 143 recommended (-8.7 dB floor)"
                          : "QUIET ROOM — Turbo 200 or Ultrasonic OK!"}
                    </strong>
                  </div>
                )}
              </div>
            )}

            <p className="mt-2 font-mono-code text-[11px] text-slate-300">{statusBanner}</p>
          </section>
        )}

        {(showQrModal || stationMode === "transmitter") && (
          <section className="grid gap-2 rounded-2xl border border-[#38f29c]/35 bg-[#0f141c] p-4">
            <label className="text-sm font-semibold text-white" htmlFor="pairOrigin">Phone pairing · HTTPS app address</label>
            <input id="pairOrigin" type="url" value={pairOrigin} placeholder="https://your-deployment.example"
              onChange={e => setPairOrigin(e.target.value)}
              className="w-full min-w-0 rounded-lg border border-slate-600 bg-[#080b0f] p-2 text-sm text-white" />
            {!receiverUrl && <p className="text-sm text-[#ffb020]">
              A phone cannot open this computer’s localhost. Enter the HTTPS address of your deployed app to generate a QR code.
              You can still use the local sound check.
            </p>}
          </section>
        )}
        {(showQrModal || stationMode === "transmitter") && qrDataUrl && (
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#38f29c]/35 bg-[#0f141c] p-4">
            <div className="flex min-w-0 flex-wrap items-center gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrDataUrl}
                alt="QR code to open Air-Gap Receiver on second device"
                className="h-24 w-24 rounded-xl border border-[#38f29c]/40"
              />
              <div>
                <div className="font-mono-code text-xs font-bold uppercase text-[#38f29c]">
                  Instant 2-Device Air-Gap Pair
                </div>
                <p className="mt-1 max-w-lg text-xs text-slate-300">
                  Scan this QR code on your phone to open <strong>Air-Gap Receiver (Mic)</strong> locked to{" "}
                  <strong>{profile.label}</strong>, tap <strong>LISTEN VIA MIC</strong>, then transmit from this computer!
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <code className="font-mono-code break-all rounded bg-[#06090d] px-2 py-1 text-[11px] text-[#38bdf8]">
                    {receiverUrl}
                  </code>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(receiverUrl);
                      } catch {
                        const ta = document.createElement("textarea");
                        ta.value = receiverUrl;
                        ta.style.position = "fixed";
                        ta.style.opacity = "0";
                        document.body.appendChild(ta);
                        ta.select();
                        document.execCommand("copy");
                        document.body.removeChild(ta);
                      }
                      setCopiedUrl(true);
                      setTimeout(() => setCopiedUrl(false), 1600);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1f2a38] bg-[#080b0f] px-2.5 py-1 text-[11px] font-semibold text-white hover:border-[#38f29c]"
                  >
                    {copiedUrl ? <Check className="h-3 w-3 text-[#38f29c]" /> : <Copy className="h-3 w-3" />}
                    {copiedUrl ? "Copied" : "Copy Link"}
                  </button>
                  {receiverUrl && (
                    <a
                      href={receiverUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-[#38f29c]/45 bg-[#38f29c]/10 px-2.5 py-1 text-[11px] font-semibold text-[#38f29c] hover:bg-[#38f29c]/20"
                    >
                      Open Receiver ↗
                    </a>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {showKeys && (
          <section className="rounded-2xl border border-[#1f2a38] bg-[#0f141c] p-4">
            <div className="text-xs font-semibold text-slate-300">Optional Live AI Prompt Generator</div>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
              <select
                value={llmProvider}
                onChange={(e) => setLlmProvider(e.target.value as typeof llmProvider)}
                className="rounded-xl border border-[#1f2a38] bg-[#080b0f] px-3 py-2 text-xs text-white"
              >
                <option value="openai">OpenAI (gpt-4.1-mini)</option>
                <option value="gemini">Google Gemini (gemini-2.5-flash)</option>
                <option value="nebius">Nebius Token Factory</option>
                <option value="thesys">OpenUI Cloud</option>
              </select>
              <input
                type="password"
                autoComplete="off"
                value={llmKey}
                onChange={(e) => setLlmKey(e.target.value)}
                placeholder="Optional LLM API Key (leave blank for instant presets)"
                className="rounded-xl border border-[#1f2a38] bg-[#080b0f] px-3 py-2 text-xs text-white"
              />
            </div>
          </section>
        )}

        {/* Status & Baud Race */}
        <section className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <div className="rounded-2xl border border-[#1f2a38] bg-[#0f141c] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono-code flex items-center gap-2 text-xs text-[#38f29c]" role="status" aria-live="polite">
                <Activity className="h-4 w-4" />
                <span>{statusBanner}</span>
              </div>
              <span className="font-mono-code text-xs text-slate-400">
                TX: {txProgress}% · RX: {rxBytes} B
                {rxBytes > 0 && elapsedSec > 0.2 ? ` (${(rxBytes / elapsedSec).toFixed(1)} B/s)` : ""} ({rxPacketsOk} ok, {rxCrcErr} CRC ·{" "}
                <span className={rxCrcErr > 0 ? "text-[#ffb020]" : "text-[#38f29c]"}>
                  FER {((rxCrcErr / Math.max(rxPacketsOk + rxCrcErr, 1)) * 100).toFixed(1)}%
                </span>
                )
              </span>
            </div>

            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <canvas
                  ref={canvasRef}
                  width={480}
                  height={82}
                  role="img"
                  aria-label="Live dual-band 4-FSK acoustic oscilloscope waveform"
                  className="h-20 w-full rounded-xl border border-[#1f2a38]"
                />
                <canvas
                  ref={waterfallRef}
                  width={480}
                  height={36}
                  role="img"
                  aria-label="Scrolling 8-band Goertzel waterfall spectrogram"
                  className="h-9 w-full rounded-lg border border-[#1f2a38]"
                />
              </div>
              <div className="flex flex-col justify-between rounded-xl border border-[#1f2a38] bg-[#06090d] p-3">
                <div className="font-mono-code space-y-1 text-[10px] uppercase text-slate-400">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="whitespace-nowrap">8-Tone Goertzel</span>
                    <span className="flex items-center gap-1 whitespace-nowrap">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                          carrierLocked ? "bg-[#38f29c]/20 text-[#38f29c]" : "bg-[#111924] text-slate-500"
                        }`}
                      >
                        {carrierLocked ? "SYNC 0xB7C1" : "IDLE"}
                      </span>
                      {detectedTonePair && detectedTonePair.snrDb > 0 && (() => {
                        const grade =
                          detectedTonePair.snrDb >= 15
                            ? { label: "A+", cls: "bg-[#38f29c]/20 text-[#38f29c]" }
                            : detectedTonePair.snrDb >= 9
                              ? { label: "A", cls: "bg-[#38bdf8]/20 text-[#38bdf8]" }
                              : detectedTonePair.snrDb >= 4
                                ? { label: "B", cls: "bg-[#ffb020]/20 text-[#ffb020]" }
                                : { label: "NOISY", cls: "bg-[#fb7185]/20 text-[#fb7185]" };
                        return (
                          <>
                            <span className="rounded bg-[#38bdf8]/15 px-1.5 py-0.5 text-[9px] font-bold text-[#38bdf8]">
                              SNR +{detectedTonePair.snrDb.toFixed(1)} dB
                            </span>
                            <span className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${grade.cls}`}>
                              {grade.label}
                            </span>
                          </>
                        );
                      })()}
                    </span>
                  </div>
                  <div className="truncate text-[9px] text-slate-500">
                    {detectedTonePair
                      ? `nibble 0x${detectedTonePair.nibble.toString(16).toUpperCase()} (${profile.lowBandHz[detectedTonePair.lowIdx]}+${profile.highBandHz[detectedTonePair.highIdx]}Hz)`
                      : profile.label}
                  </div>
                </div>
                <div className="mt-2 flex h-[74px] items-end gap-1.5">
                  {toneBars.map((p, i) => {
                    const pct = Math.min(100, Math.max(6, Math.sqrt(p) * 3500));
                    const freqHz = i < 4 ? profile.lowBandHz[i]! : profile.highBandHz[i - 4]!;
                    const bandLbl = i < 4 ? `L${i}` : `H${i - 4}`;
                    const shortHz = freqHz >= 10000 ? `${(freqHz / 1000).toFixed(1)}k` : `${freqHz}`;
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => playSingleCarrierTone(freqHz, bandLbl)}
                        title={`Play ${bandLbl} carrier (${freqHz.toLocaleString("en-US")} Hz)`}
                        aria-label={`Play ${bandLbl} carrier tone at ${freqHz} Hz`}
                        className="group flex flex-1 flex-col items-center gap-0.5 rounded focus:outline-none focus:ring-1 focus:ring-[#38f29c]"
                      >
                        <div className="flex h-12 w-full items-end rounded bg-[#111924] p-0.5 transition group-hover:bg-[#192535]">
                          <div
                            className={`w-full rounded transition-all duration-75 ${
                              i < 4 ? "bg-[#38bdf8]" : "bg-[#38f29c]"
                            }`}
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span className="font-mono-code text-[8px] font-bold leading-none text-slate-400 group-hover:text-white">
                          {bandLbl}
                        </span>
                        <span className="font-mono-code text-[7px] leading-none text-slate-600 group-hover:text-[#38f29c]">
                          {shortHz}
                        </span>
                      </button>
                    );
                  })}
                  <div className="ml-1 grid grid-cols-4 gap-0.5 rounded border border-[#1f2a38] bg-[#0c1118] p-1" title="4×4 Dual-Band 4-FSK Constellation Hit-Density Heatmap">
                    {Array.from({ length: 16 }).map((_, nib) => {
                      const active = detectedTonePair?.nibble === nib;
                      const hits = nibbleHits[nib] ?? 0;
                      const maxHits = Math.max(1, ...nibbleHits);
                      const intensity = hits > 0 ? Math.min(1, 0.2 + (hits / maxHits) * 0.65) : 0;
                      return (
                        <div
                          key={nib}
                          title={`Nibble 0x${nib.toString(16).toUpperCase()}: ${hits} symbol hit${hits === 1 ? "" : "s"}`}
                          style={
                            active
                              ? undefined
                              : hits > 0
                                ? { backgroundColor: `rgba(56, 242, 156, ${intensity.toFixed(2)})` }
                                : undefined
                          }
                          className={`font-mono-code flex h-3 w-3.5 items-center justify-center rounded-[2px] text-[7px] transition-colors ${
                            active
                              ? "bg-[#38f29c] font-bold text-[#080b0f] ring-1 ring-white/70"
                              : hits > 0
                                ? "font-semibold text-[#080b0f]"
                                : "bg-[#111924] text-slate-600"
                          }`}
                        >
                          {nib.toString(16).toUpperCase()}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* OpenUI vs JSON Baud Race */}
          <div className="rounded-2xl border border-[#1f2a38] bg-[#0f141c] p-4">
            <div className="flex items-center justify-between">
              <div className="font-mono-code flex items-center gap-1.5 text-xs font-bold text-[#ffb020]">
                <Zap className="h-4 w-4" />
                BAUD-RATE RACE ({savingsPct}% FEWER BYTES)
              </div>
              <div className="font-mono-code flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={handleStartRacePreview}
                  className="rounded border border-[#ffb020]/50 bg-[#ffb020]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#ffb020] hover:bg-[#ffb020]/20"
                >
                  {raceRunning ? "Racing..." : "▶ Race"}
                </button>
                <span className="rounded bg-[#38f29c]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#38f29c]">
                  {computeSpeedupRatio(jsonEtaSec, openuiEtaSec)} FASTER
                </span>
                <span className="text-slate-400">{elapsedSec.toFixed(1)}s</span>
              </div>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Raw {profile.bps} bps · Effective goodput <strong className="text-slate-200">{effectiveGoodputBps} bps</strong> ({Math.round(framingEfficiency * 100)}% framing efficiency @ {chunkSize}B/pkt).
            </p>
            <div className="mt-3 space-y-2.5 text-xs">
              <div>
              <div className="font-mono-code mb-1 flex justify-between">
                  <span className="text-[#38f29c]">
                    {zipEnabled && zipBytesCount ? `OpenUI + Zip (${zipBytesCount} B)` : `OpenUI Lang (${openuiBytes} B)`}
                  </span>
                  <span className="text-[#38f29c]">
                    {raceOuiPct > 0 ? `${raceOuiPct === 100 ? "DONE · " : `${raceOuiPct}% · `}` : ""}~{openuiEtaSec}s
                  </span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-[#1f2a38]">
                  <div
                    className="h-full bg-[#38f29c] transition-all"
                    style={{ width: `${Math.max(5, raceOuiPct > 0 || raceRunning ? raceOuiPct : txProgress)}%` }}
                  />
                </div>
                {(raceRunning || raceOuiPct > 0) && (
                  <div className="mt-1 flex gap-0.5">
                    {Array.from({ length: 16 }).map((_, idx) => (
                      <span
                        key={idx}
                        className={`h-1 flex-1 rounded-full transition-colors ${
                          raceOuiPct >= ((idx + 1) / 16) * 100 ? "bg-[#38f29c]" : "bg-[#1f2a38]"
                        }`}
                      />
                    ))}
                  </div>
                )}
              </div>
              <div>
                <div className="font-mono-code mb-1 flex justify-between">
                  <span className="text-slate-400">Equivalent JSON ({jsonBytes} B)</span>
                  <span className="text-slate-400">
                    {raceJsonPct > 0 ? `${raceJsonPct === 100 ? "DONE · " : `${raceJsonPct}% · `}` : ""}~{jsonEtaSec}s
                  </span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-[#1f2a38]">
                  <div
                    className="h-full bg-slate-500 transition-all"
                    style={{
                      width: `${Math.max(3, raceJsonPct > 0 || raceRunning ? raceJsonPct : Math.round(txProgress * (wireBytes / Math.max(jsonBytes, 1))))}%`,
                    }}
                  />
                </div>
                {(raceRunning || raceJsonPct > 0) && (
                  <div className="mt-1 flex gap-0.5">
                    {Array.from({ length: 16 }).map((_, idx) => (
                      <span
                        key={idx}
                        className={`h-1 flex-1 rounded-full transition-colors ${
                          raceJsonPct >= ((idx + 1) / 16) * 100 ? "bg-[#ffb020]" : "bg-[#1f2a38]"
                        }`}
                      />
                    ))}
                  </div>
                )}
              </div>
              {snrHistory.length >= 2 && (() => {
                const lo = Math.min(0, ...snrHistory);
                const hi = Math.max(lo + 1, ...snrHistory);
                const pts = snrHistory
                  .map((v, idx) => {
                    const x = (idx / Math.max(snrHistory.length - 1, 1)) * 220;
                    const y = 26 - ((v - lo) / (hi - lo)) * 22;
                    return `${x.toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(" ");
                const avg = snrHistory.reduce((s, v) => s + v, 0) / snrHistory.length;
                return (
                  <div className="rounded-lg border border-[#1f2a38] bg-[#080b0f] px-2.5 py-1.5">
                    <div className="font-mono-code mb-1 flex items-center justify-between text-[9px] text-slate-400">
                      <span>PACKET SNR TRACE ({snrHistory.length} pkts)</span>
                      <span className="font-bold text-[#38bdf8]">avg +{avg.toFixed(1)} dB</span>
                    </div>
                    <svg viewBox="0 0 220 28" className="h-6 w-full" role="img" aria-label="Per-packet acoustic SNR sparkline">
                      <polyline fill="none" stroke="#38bdf8" strokeWidth="1.8" strokeLinejoin="round" points={pts} />
                    </svg>
                  </div>
                );
              })()}
              <div className="grid grid-cols-3 gap-1.5 border-t border-[#1f2a38] pt-2 text-[10px]">
                {(["dialup", "turbo", "ultrasonic"] as ModemProfileId[]).map((pid) => {
                  const mp = MODEM_PROFILES[pid];
                  const eff = Math.round(mp.bps * framingEfficiency);
                  const eta = ((wireBytes * 8) / eff).toFixed(1);
                  const pkts = Math.ceil(wireBytes / chunkSize) + 1;
                  return (
                    <button
                      key={pid}
                      type="button"
                      aria-pressed={profileId === pid}
                      onClick={() => {
                        if (pid === profileId) return;
                        if (micActive) stopMic();
                        setProfileId(pid);
                        if (micActive) {
                          setStatusBanner(`Switched profile to ${mp.label} — tap LISTEN VIA MIC.`);
                        }
                      }}
                      className={`font-mono-code rounded-lg border px-2 py-1 text-left transition ${
                        profileId === pid
                          ? "border-[#38f29c]/60 bg-[#38f29c]/10 text-[#38f29c]"
                          : "border-[#1f2a38] bg-[#080b0f] text-slate-400 hover:border-slate-500"
                      }`}
                    >
                      <div className="font-bold uppercase">{pid}</div>
                      <div>~{eta}s · {pkts}p</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Controls + Live Decoded OpenUI */}
        <section className="grid min-w-0 gap-6 lg:grid-cols-[420px_1fr]">
          {/* Left: Transmitter & Mic Controls */}
          <div className="min-w-0 space-y-4 rounded-2xl border border-[#1f2a38] bg-[#0f141c] p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">Modem Controls</h2>
              <span className="font-mono-code text-[11px] text-[#38bdf8]">CRC-16-CCITT</span>
            </div>

            {stationMode !== "receiver" && (
              <>
                <div className="space-y-2">
                  <label className="text-xs font-medium text-slate-400">Payload Preset</label>
                  <div className="grid gap-2">
                    {ACOUSTIC_PRESETS.map((p) => {
                      const pBytes = new TextEncoder().encode(p.openuiProgram).length;
                      const pPkts = Math.ceil(pBytes / chunkSize) + 1;
                      const pEta = ((pBytes * 8) / effectiveGoodputBps).toFixed(1);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setSelectedPresetId(p.id);
                            setCustomPrompt("");
                            setCustomFollowUp(null);
                            setTxProgram(p.openuiProgram);
                          }}
                          className={`rounded-xl border p-2.5 text-left transition ${
                            selectedPresetId === p.id
                              ? "border-[#38f29c] bg-[#38f29c]/10"
                              : "border-[#1f2a38] bg-[#080b0f] hover:border-slate-500"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-xs font-bold text-white">{p.title}</span>
                            <span className="font-mono-code rounded bg-[#111924] px-1.5 py-0.5 text-[9px] text-[#38bdf8]">
                              {pBytes}B · {pPkts}p · ~{pEta}s
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400">{p.tagline}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <input
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  placeholder="Custom UI prompt (zero-key or LLM)..."
                  className="w-full rounded-xl border border-[#1f2a38] bg-[#080b0f] px-3 py-2 text-xs text-white"
                />
                {openuiBytes > 800 && (
                  <div
                    role="status"
                    className="font-mono-code flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ffb020]/45 bg-[#ffb020]/10 px-3 py-1.5 text-[10px] text-[#ffb020]"
                  >
                    <span>
                      Large TX buffer ({openuiBytes.toLocaleString("en-US")} B · ~{openuiEtaSec}s on {profileId}).{" "}
                      {!zipEnabled || chunkSize !== 32 || profileId !== "turbo"
                        ? "Optimize for fastest acoustic delivery."
                        : "Consider trimming unused statements for faster transfer."}
                    </span>
                    {(!zipEnabled || chunkSize !== 32 || profileId !== "turbo") && (
                      <button
                        type="button"
                        onClick={() => {
                          setZipEnabled(true);
                          setChunkSize(32);
                          setProfileId("turbo");
                          setStatusBanner("Airtime optimizer enabled: Acoustic-Zip + 32B Fast + Turbo 200 bps!");
                        }}
                        className="shrink-0 rounded border border-[#ffb020]/60 bg-[#ffb020]/20 px-2 py-0.5 text-[9.5px] font-bold text-[#ffb020] hover:bg-[#ffb020]/30"
                      >
                        Optimize Airtime
                      </button>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      aria-expanded={showDeadDrop}
                      onClick={() => setShowDeadDrop((v) => !v)}
                      className="font-mono-code text-[11px] font-semibold text-[#ffb020] hover:underline"
                    >
                      {showDeadDrop ? "Hide Dead-Drop Composer" : "+ Dead-Drop Composer"}
                    </button>
                    <button
                      type="button"
                      aria-expanded={showTxEditor}
                      onClick={() => setShowTxEditor((v) => !v)}
                      className="font-mono-code text-[11px] font-semibold text-[#38bdf8] hover:underline"
                    >
                      {showTxEditor ? "Hide TX OpenUI Source Editor" : "Edit TX OpenUI Source (Custom UI)"}
                    </button>
                    <label className="font-mono-code cursor-pointer text-[11px] font-semibold text-[#38f29c] hover:underline">
                      Import .oui
                      <input
                        type="file"
                        accept=".oui,.txt"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            const txt = (await file.text()).trim().slice(0, 12000);
                            if (txt) {
                              setCustomPrompt("");
                              setTxProgram(txt);
                              setRxProgram("");
                              setStatusBanner(`Loaded ${file.name} (${new TextEncoder().encode(txt).length} B OpenUI) into TX sound buffer!`);
                            }
                          }
                          e.target.value = "";
                        }}
                      />
                    </label>
                    {showTxEditor && (
                      <button
                        type="button"
                        onClick={() => {
                          setRxProgram("");
                          setTxProgram((prev) =>
                            prev.includes('Iframe("https://evil.example")')
                              ? prev.replace(/\n?bad = Iframe\("https:\/\/evil\.example"\)/g, "")
                              : `${prev.trimEnd()}\nbad = Iframe("https://evil.example")`,
                          );
                        }}
                        className="font-mono-code text-[10px] font-semibold text-[#fda4af] hover:underline"
                      >
                        {txProgram.includes('Iframe("https://evil.example")') ? "Remove Iframe() Test" : "Test Untrusted Iframe() Shield"}
                      </button>
                    )}
                  </div>
                  {showDeadDrop && (
                    <div className="space-y-2 rounded-xl border border-[#ffb020]/35 bg-[#080b0f] p-2.5 text-xs">
                      <div className="font-mono-code text-[10px] font-bold uppercase text-[#ffb020]">
                        Instant Acoustic Dead-Drop Builder
                      </div>
                      <div className="grid gap-1.5 sm:grid-cols-[1fr_72px]">
                        <input
                          value={ddTitle}
                          onChange={(e) => setDdTitle(e.target.value)}
                          placeholder="Deck title"
                          className="rounded-lg border border-[#1f2a38] bg-[#0c1118] px-2 py-1 text-[11px] text-white"
                        />
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={ddPct}
                          onChange={(e) => setDdPct(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                          aria-label="Gauge percentage"
                          className="font-mono-code rounded-lg border border-[#1f2a38] bg-[#0c1118] px-2 py-1 text-[11px] text-[#38f29c]"
                        />
                      </div>
                      <input
                        value={ddMsg}
                        onChange={(e) => setDdMsg(e.target.value)}
                        placeholder="Short message to encode over sound waves..."
                        className="w-full rounded-lg border border-[#1f2a38] bg-[#0c1118] px-2 py-1 text-[11px] text-white"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const t = ddTitle.trim() || "Air-Gap Drop";
                          const m = ddMsg.trim() || "Signal verified over audio";
                          const built = [
                            `root = Deck(${JSON.stringify(t)}, "Custom acoustic dead-drop", [b, g, btn])`,
                            `b = Banner("info", ${JSON.stringify(m)})`,
                            `g = Gauge("Readiness", ${ddPct})`,
                            `btn = ChirpBtn("Acknowledge Drop", "ACK_DROP", "primary")`,
                          ].join("\n");
                          setCustomPrompt("");
                          setTxProgram(built);
                          setRxProgram("");
                          setStatusBanner(`Loaded custom dead-drop "${t}" (${new TextEncoder().encode(built).length} B OpenUI) — ready to transmit or export .WAV!`);
                        }}
                        className="font-mono-code w-full rounded-lg bg-[#ffb020] px-2.5 py-1.5 text-[10px] font-bold text-[#080b0f] hover:bg-[#ffc04d]"
                      >
                        Compile to TX Sound Buffer
                      </button>
                    </div>
                  )}
                  {showTxEditor && (() => {
                    const txAudit = auditAcousticProgram(txProgram);
                    return (
                      <div className="space-y-1">
                        <textarea
                          value={txProgram}
                          onChange={(e) => {
                            setCustomPrompt("");
                            setTxProgram(e.target.value);
                          }}
                          rows={5}
                          spellCheck={false}
                          className="font-mono-code w-full rounded-xl border border-[#1f2a38] bg-[#06090d] p-2.5 text-[11px] leading-relaxed text-[#38f29c] focus:border-[#38f29c] focus:outline-none"
                        />
                        {!txAudit.safe && (
                          <div className="font-mono-code rounded-lg border border-[#fb7185]/45 bg-[#fb7185]/10 px-2 py-1 text-[10px] text-[#fda4af]">
                            TX AST Shield Warning: blocked unknown call(s) — {txAudit.unknownComponents.join(", ")}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-slate-400">Acoustic Modulation Profile</label>
                <div className="flex items-center gap-1">
                  {([16, 32] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      aria-pressed={chunkSize === sz}
                      onClick={() => setChunkSize(sz)}
                      className={`font-mono-code rounded px-2 py-0.5 text-[10px] font-bold ${
                        chunkSize === sz
                          ? "bg-[#38bdf8] text-[#080b0f]"
                          : "border border-[#1f2a38] bg-[#080b0f] text-slate-400 hover:border-[#38bdf8]"
                      }`}
                    >
                      {sz}B {sz === 16 ? "Robust" : "Fast"}
                    </button>
                  ))}
                </div>
              </div>
              <select
                value={profileId}
                onChange={(e) => {
                  const next = e.target.value as ModemProfileId;
                  if (next === profileId) return;
                  if (micActive) stopMic();
                  setProfileId(next);
                  if (micActive) {
                    setStatusBanner(`Switched profile to ${MODEM_PROFILES[next].label} — tap LISTEN VIA MIC.`);
                  }
                }}
                className="w-full rounded-xl border border-[#1f2a38] bg-[#080b0f] px-3 py-2 text-xs text-white"
              >
                {Object.values(MODEM_PROFILES).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={handshakeEnabled}
                    onChange={(e) => setHandshakeEnabled(e.target.checked)}
                    className="accent-[#38f29c]"
                  />
                  56k handshake chirp intro
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#38f29c]">
                  <input
                    type="checkbox"
                    checked={zipEnabled}
                    onChange={(e) => setZipEnabled(e.target.checked)}
                    className="accent-[#38f29c]"
                  />
                  Acoustic-Zip (deflate)
                </label>
                <button
                  type="button"
                  onClick={async () => {
                    const shareUrl = `${window.location.origin}/?mode=loopback&profile=${profileId}${encodeAcousticPayloadHash(txProgram)}`;
                    try {
                      await navigator.clipboard.writeText(shareUrl);
                    } catch {
                      const ta = document.createElement("textarea");
                      ta.value = shareUrl;
                      ta.style.position = "fixed";
                      ta.style.opacity = "0";
                      document.body.appendChild(ta);
                      ta.select();
                      document.execCommand("copy");
                      document.body.removeChild(ta);
                    }
                    setCopiedPayloadLink(true);
                    setTimeout(() => setCopiedPayloadLink(false), 1600);
                  }}
                  className="font-mono-code text-[#38bdf8] hover:underline"
                >
                  {copiedPayloadLink ? "Copied #payload link!" : "Copy shareable sound URL"}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="rounded-xl border border-[#1f2a38] bg-[#080b0f] p-2.5 text-xs">
                <div className="flex justify-between text-slate-400">
                  <span className="flex items-center gap-1">
                    <Volume2 className="h-3.5 w-3.5" /> Gain
                  </span>
                  <span className="font-mono-code text-white">{Math.round(volume * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={0.6}
                  step={0.05}
                  value={volume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  className="mt-2 w-full"
                />
              </label>

              <label className="rounded-xl border border-[#1f2a38] bg-[#080b0f] p-2.5 text-xs">
                <div className="flex justify-between text-slate-400">
                  <span>Room Noise</span>
                  <span className="font-mono-code text-white">{Math.round(noiseLevel * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.12}
                  step={0.01}
                  value={noiseLevel}
                  onChange={(e) => setNoiseLevel(Number(e.target.value))}
                  className="mt-2 w-full"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-2">
              {stationMode !== "receiver" && (
                <>
                  <button
                    type="button"
                    disabled={transmitting}
                    onClick={handleStartTransmit}
                    className="font-mono-code flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#38f29c] px-4 py-2.5 text-xs font-bold text-[#080b0f] hover:bg-[#22d885] disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" />
                    {transmitting ? "TRANSMITTING..." : "TRANSMIT OVER SOUND"}
                  </button>
                  {transmitting && (
                    <button
                      type="button"
                      onClick={() => abortActiveAudio("Transmission aborted.")}
                      className="font-mono-code rounded-xl border border-[#fb7185] bg-[#fb7185]/15 px-3 py-2.5 text-xs font-bold text-[#fb7185] hover:bg-[#fb7185]/25"
                    >
                      STOP
                    </button>
                  )}
                </>
              )}

              {stationMode !== "loopback" && (
                <button
                  type="button"
                  onClick={() => (micActive ? stopMic() : void startMic())}
                  className={`font-mono-code flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold ${
                    micActive
                      ? "bg-[#fb7185] text-[#080b0f]"
                      : "border border-[#38bdf8] bg-[#38bdf8]/15 text-[#38bdf8]"
                  }`}
                >
                  {micActive ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  {micActive ? "STOP MIC" : "LISTEN VIA MIC"}
                </button>
              )}
            </div>

            {stationMode !== "loopback" && micActive && (
              <div className="rounded-xl border border-[#1f2a38] bg-[#080b0f] p-2.5 text-[11px]">
                <div className="font-mono-code mb-1 flex justify-between">
                  <span className="text-slate-400">Mic Input Level</span>
                  <span className={micLevelPct > 85 ? "text-[#fb7185]" : micLevelPct > 18 ? "text-[#38f29c]" : "text-[#ffb020]"}>
                    {micLevelPct > 85 ? "CLIPPING" : micLevelPct > 18 ? "OPTIMAL" : "QUIET"} ({micLevelPct}%)
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[#1f2a38]">
                  <div
                    className={`h-full transition-all duration-75 ${
                      micLevelPct > 85 ? "bg-[#fb7185]" : micLevelPct > 18 ? "bg-[#38f29c]" : "bg-[#ffb020]"
                    }`}
                    style={{ width: `${Math.max(2, micLevelPct)}%` }}
                  />
                </div>
                {!carrierLocked && (
                  <div className="mt-1.5 font-mono-code text-[9.5px] text-slate-400">
                    Room advisor:{" "}
                    <strong className={micLevelPct > 45 ? "text-[#ffb020]" : "text-[#38f29c]"}>
                      {micLevelPct > 45
                        ? "LOUD ROOM — pick Dial-Up 143 bps & raise speaker volume"
                        : micLevelPct > 18
                          ? "MODERATE — Dial-Up 143 bps recommended (-8.7 dB floor)"
                          : "QUIET ROOM — Turbo 200 bps or Near-Ultrasonic OK!"}
                    </strong>
                  </div>
                )}
              </div>
            )}

            {stationMode === "loopback" && (
              <div className="grid gap-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      glitchArmedRef.current = true;
                      setStatusBanner("CRC-16 glitch armed — next frame will be bit-flipped to prove ARQ recovery!");
                    }}
                    className="font-mono-code rounded-xl border border-[#ffb020]/45 bg-[#ffb020]/10 px-2 py-1.5 text-[10px] font-semibold text-[#ffb020] hover:bg-[#ffb020]/20"
                  >
                    ⚡ Bit-Flip Static
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      fadeArmedRef.current = true;
                      setStatusBanner("40ms clap/cough fade armed — next frame drops mid-packet bytes to prove ARQ!");
                    }}
                    className="font-mono-code rounded-xl border border-[#fb7185]/45 bg-[#fb7185]/10 px-2 py-1.5 text-[10px] font-semibold text-[#fda4af] hover:bg-[#fb7185]/20"
                  >
                    🔇 40ms Drop-Out
                  </button>
                </div>
                <button
                  type="button"
                  onClick={runDspSelfTest}
                  className="font-mono-code w-full rounded-xl border border-[#38bdf8]/40 bg-[#38bdf8]/10 px-3 py-1.5 text-[11px] font-semibold text-[#38bdf8] hover:bg-[#38bdf8]/20"
                >
                  🧪 Run Real DSP Self-Test (3/3 Profiles + Fault Check)
                </button>
                {selfTestResult && (
                  <div className="font-mono-code rounded-lg border border-[#38f29c]/35 bg-[#38f29c]/10 px-2.5 py-1.5 text-[10px] text-[#38f29c]">
                    {selfTestResult}
                  </div>
                )}
                <button
                  type="button"
                  disabled={noiseCurveBusy}
                  onClick={handleRunNoiseCurve}
                  className="font-mono-code w-full rounded-xl border border-[#38f29c]/40 bg-[#38f29c]/10 px-3 py-1.5 text-[11px] font-semibold text-[#38f29c] hover:bg-[#38f29c]/20 disabled:opacity-50"
                >
                  {noiseCurveBusy ? "Running 3×6 Negative-SNR Sweep..." : "📈 Run AWGN Waterfall (Clean → -12 dB)"}
                </button>
                {noiseCurve && (() => {
                  const W = 320;
                  const H = 112;
                  const padL = 28;
                  const padR = 14;
                  const padT = 10;
                  const padB = 22;
                  const lastIdx = Math.max(noiseCurve.length - 1, 1);
                  const xOf = (idx: number) => padL + (idx / lastIdx) * (W - padL - padR);
                  const yOf = (pct: number) => padT + (1 - pct / 100) * (H - padT - padB);
                  const poly = (key: "dialupPct" | "turboPct" | "ultrasonicPct") =>
                    noiseCurve.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p[key]).toFixed(1)}`).join(" ");
                  const maxCleanLabel = (key: "dialupPct" | "turboPct" | "ultrasonicPct") => {
                    const cleanPts = noiseCurve.filter((p) => p[key] === 100);
                    return cleanPts[cleanPts.length - 1]?.snrLabel ?? "Clean";
                  };
                  return (
                    <div className="rounded-lg border border-[#1f2a38] bg-[#06090d] p-2.5">
                      <div className="font-mono-code mb-1 flex flex-wrap items-center justify-between gap-1 text-[9px] text-slate-400">
                        <span className="font-bold uppercase text-white">AWGN Survival vs SNR (%)</span>
                        <span className="flex items-center gap-2">
                          <span className="text-[#38f29c]">● dialup</span>
                          <span className="text-[#38bdf8]">● turbo</span>
                          <span className="text-[#ffb020]">● ultrasonic</span>
                        </span>
                      </div>
                      <svg viewBox={`0 0 ${W} ${H}`} className="h-28 w-full" role="img" aria-label="AWGN packet survival waterfall curve across SNR levels">
                        {[0, 50, 100].map((v) => (
                          <g key={v}>
                            <line x1={padL} y1={yOf(v)} x2={W - padR} y2={yOf(v)} stroke="#1f2a38" strokeWidth="1" />
                            <text x={padL - 4} y={yOf(v) + 3} textAnchor="end" fontSize="8" fill="#64748b" fontFamily="monospace">
                              {v}%
                            </text>
                          </g>
                        ))}
                        {noiseCurve.map((p, i) => (
                          <text key={p.snrLabel} x={xOf(i)} y={H - 5} textAnchor="middle" fontSize="7.5" fill="#64748b" fontFamily="monospace">
                            {p.snrLabel}
                          </text>
                        ))}
                        <polyline fill="none" stroke="#38f29c" strokeWidth="2" points={poly("dialupPct")} />
                        <polyline fill="none" stroke="#38bdf8" strokeWidth="2" points={poly("turboPct")} />
                        <polyline fill="none" stroke="#ffb020" strokeWidth="2" strokeDasharray="4 2" points={poly("ultrasonicPct")} />
                        {noiseCurve.map((p, i) => (
                          <g key={`dots-${p.snrLabel}`}>
                            <circle cx={xOf(i)} cy={yOf(p.dialupPct)} r="2.5" fill="#38f29c" />
                            <circle cx={xOf(i)} cy={yOf(p.turboPct)} r="2.5" fill="#38bdf8" />
                            <circle cx={xOf(i)} cy={yOf(p.ultrasonicPct)} r="2.5" fill="#ffb020" />
                          </g>
                        ))}
                      </svg>
                      <div className="font-mono-code mt-1 flex flex-wrap items-center justify-between gap-1 text-[9px] text-slate-400">
                        <span>100% clean ceiling:</span>
                        <span>
                          <strong className="text-[#38f29c]">{maxCleanLabel("dialupPct")}</strong> ·{" "}
                          <strong className="text-[#38bdf8]">{maxCleanLabel("turboPct")}</strong> ·{" "}
                          <strong className="text-[#ffb020]">{maxCleanLabel("ultrasonicPct")}</strong>
                        </span>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={transmitting}
                  onClick={() => void handleExportWav()}
                  className="font-mono-code inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#1f2a38] bg-[#080b0f] px-3 py-2 text-[11px] font-semibold text-slate-200 hover:border-[#38f29c]"
                >
                  <Download className="h-3.5 w-3.5 text-[#38f29c]" />
                  Export .WAV
                </button>
                <label className="font-mono-code inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#1f2a38] bg-[#080b0f] px-3 py-2 text-[11px] font-semibold text-slate-200 hover:border-[#38bdf8]">
                  <Upload className="h-3.5 w-3.5 text-[#38bdf8]" />
                  Decode .WAV DSP
                  <input
                    type="file"
                    accept=".wav,audio/wav"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleDecodeWavFile(file);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
              {(() => {
                const dataFrames = Math.max(1, Math.ceil(wireBytes / chunkSize));
                const totalFrames = dataFrames + 1; // + EOF frame
                const totalWireFrameBytes = totalFrames * 9 + wireBytes;
                const totalNibbles = totalWireFrameBytes * 2;
                const audioSec = (wavIncludeHandshake ? 0.76 : 0) + 0.37 + (totalNibbles * profile.symbolMs + totalFrames * profile.symbolMs * 0.5) / 1000;
                const wavKb = Math.round((44 + audioSec * 48000 * 2) / 1024);
                return (
                  <div className="space-y-1 px-1">
                    <label className="flex cursor-pointer items-center gap-1.5 font-mono-code text-[9.5px] text-slate-400">
                      <input
                        type="checkbox"
                        checked={wavIncludeHandshake}
                        onChange={(e) => setWavIncludeHandshake(e.target.checked)}
                        className="accent-[#ffb020]"
                      />
                      Embed V.34 handshake intro in exported .WAV (+0.76s)
                    </label>
                    <div className="font-mono-code flex flex-col gap-0.5 text-[9.5px] text-slate-500 sm:flex-row sm:items-center sm:justify-between">
                      <span className="whitespace-nowrap">48 kHz · 16-bit mono PCM</span>
                      <span className="whitespace-nowrap">
                        {totalFrames} pkts · ~{audioSec.toFixed(1)}s · ~{wavKb.toLocaleString("en-US")} KB .wav
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="space-y-1.5">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <button
                  type="button"
                  disabled={transmitting}
                  onClick={() => void handleLoadSampleWav("/samples/apollo-dialup.wav", "dialup", "apollo-dialup.wav", "apollo", false, 16)}
                  className="font-mono-code inline-flex items-center justify-center gap-1 rounded-xl border border-[#38f29c]/30 bg-[#38f29c]/5 px-2 py-1.5 text-[10px] font-semibold text-[#38f29c] hover:bg-[#38f29c]/15"
                >
                  ▶ Apollo .WAV
                </button>
                <button
                  type="button"
                  disabled={transmitting}
                  onClick={() => void handleLoadSampleWav("/samples/deaddrop-zip-turbo.wav", "turbo", "deaddrop-zip-turbo.wav", "deaddrop", true, 32)}
                  className="font-mono-code inline-flex items-center justify-center gap-1 rounded-xl border border-[#ffb020]/35 bg-[#ffb020]/5 px-2 py-1.5 text-[10px] font-semibold text-[#ffb020] hover:bg-[#ffb020]/15"
                >
                  ▶ Dead-Drop .WAV
                </button>
                <button
                  type="button"
                  disabled={transmitting}
                  onClick={() => void handleLoadSampleWav("/samples/triage-zip-turbo.wav", "turbo", "triage-zip-turbo.wav", "triage", true, 32)}
                  className="font-mono-code inline-flex items-center justify-center gap-1 rounded-xl border border-[#fb7185]/35 bg-[#fb7185]/5 px-2 py-1.5 text-[10px] font-semibold text-[#fda4af] hover:bg-[#fb7185]/15"
                >
                  ▶ Triage Zip .WAV
                </button>
                <button
                  type="button"
                  disabled={transmitting}
                  onClick={() => void handleLoadSampleWav("/samples/boarding-zip-ultrasonic.wav", "ultrasonic", "boarding-zip-ultrasonic.wav", "boarding", true, 32)}
                  className="font-mono-code inline-flex items-center justify-center gap-1 rounded-xl border border-[#38bdf8]/35 bg-[#38bdf8]/5 px-2 py-1.5 text-[10px] font-semibold text-[#38bdf8] hover:bg-[#38bdf8]/15"
                >
                  ▶ Ultrasonic .WAV
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={playWavAudio}
                    onChange={(e) => setPlayWavAudio(e.target.checked)}
                    className="accent-[#38f29c]"
                  />
                  Play dial-up tones (Esc stops)
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => playV34Handshake(true)}
                    className="font-mono-code text-[#ffb020] hover:underline"
                  >
                    🔊 Test Handshake
                  </button>
                  <button
                    type="button"
                    onClick={playCalibrationSweep}
                    className="font-mono-code text-[#38bdf8] hover:underline"
                  >
                    🔊 Gain Calibration Sweep
                  </button>
                </div>
              </div>
              {lastWav && (
                <div className="rounded-xl border border-[#38f29c]/30 bg-[#06090d] p-2.5">
                  <div className="font-mono-code mb-1.5 flex items-center justify-between gap-2 text-[10px]">
                    <span className="min-w-0 truncate text-[#38f29c]">
                      🎧 {lastWav.label}
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-slate-500">
                        {Math.round(lastWav.bytes / 1024).toLocaleString("en-US")} KB
                      </span>
                      <a
                        href={lastWav.url}
                        download={lastWav.label}
                        className="rounded border border-[#1f2a38] px-1.5 py-0.5 text-[9px] font-semibold text-[#38bdf8] hover:border-[#38bdf8]"
                      >
                        Save
                      </a>
                    </div>
                  </div>
                  <audio
                    controls
                    preload="metadata"
                    src={lastWav.url}
                    className="h-8 w-full"
                    aria-label={`Replay acoustic WAV ${lastWav.label}`}
                  />
                </div>
              )}
            </div>

            {/* Packet Log + LED Matrix + Click-to-Inspect Hex Frame Anatomy */}
            <div className="rounded-xl border border-[#1f2a38] bg-[#06090d] p-3">
              <div className="font-mono-code mb-2 flex items-center justify-between gap-2 text-[10px] font-bold uppercase text-slate-400">
                <span>Live Acoustic Frame Log</span>
                <div className="flex items-center gap-2 font-normal text-slate-500">
                  <span>Click row for hex</span>
                  {packetLog.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPacketLog([]);
                        setSelectedPacketId(null);
                      }}
                      className="rounded border border-[#1f2a38] px-1.5 py-0.5 text-[9px] text-slate-400 hover:border-[#fb7185] hover:text-[#fda4af]"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              {packetLog.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1" aria-label="Packet status LEDs">
                  {[...packetLog].reverse().map((p) => (
                    <span
                      key={`led-${p.id}`}
                      title={`${p.dir} #${p.seq} ${p.typeLabel}`}
                      className={`inline-block h-2 w-2 rounded-[2px] ${
                        p.typeLabel === "CRC_FAIL"
                          ? "bg-[#fb7185]"
                          : p.typeLabel === "ARQ_RETRY"
                            ? "bg-[#ffb020]"
                            : p.dir === "RX"
                              ? "bg-[#38f29c]"
                              : "bg-[#38bdf8]/70"
                      }`}
                    />
                  ))}
                </div>
              )}
              <div className="font-mono-code max-h-48 space-y-1 overflow-auto text-[11px]">
                {packetLog.length === 0 ? (
                  <div className="text-slate-600">No packets yet.</div>
                ) : (
                  packetLog.map((p) => {
                    const isSelected = selectedPacketId === p.id;
                    return (
                      <div key={p.id}>
                        <button
                          type="button"
                          aria-expanded={isSelected}
                          onClick={() => setSelectedPacketId(isSelected ? null : p.id)}
                          className={`flex w-full cursor-pointer items-center gap-2 truncate rounded px-1 py-0.5 text-left transition ${
                            isSelected ? "bg-[#1f2a38]" : "hover:bg-[#111924]"
                          }`}
                        >
                          <span className={p.dir === "TX" ? "text-[#ffb020]" : "text-[#38f29c]"}>
                            {p.dir}
                          </span>
                          <span className="text-slate-500">#{p.seq}</span>
                          <span
                            className={
                              p.typeLabel === "CRC_FAIL"
                                ? "font-bold text-[#fb7185]"
                                : p.typeLabel === "ARQ_RETRY"
                                  ? "font-bold text-[#ffb020]"
                                  : "text-[#38bdf8]"
                            }
                          >
                            {p.typeLabel}
                          </span>
                          <span className="truncate text-slate-300">{p.preview}</span>
                        </button>
                        {isSelected && p.rawHex && (() => {
                          const bytes = p.rawHex.trim().split(/\s+/).filter(Boolean);
                          const hasSync =
                            bytes.length >= 9 &&
                            bytes[0]?.toLowerCase() === "aa" &&
                            bytes[1]?.toLowerCase() === "55" &&
                            bytes[2]?.toLowerCase() === "b7" &&
                            bytes[3]?.toLowerCase() === "c1";
                          const hdrStart = hasSync ? 4 : 0;
                          const preamble = hasSync ? bytes.slice(0, 4).join(" ") : "";
                          const hdr = bytes.length >= hdrStart + 5 ? bytes.slice(hdrStart, hdrStart + 3).join(" ") : "";
                          const payload = bytes.length >= hdrStart + 5 ? bytes.slice(hdrStart + 3, bytes.length - 2).join(" ") : bytes.join(" ");
                          const crc = bytes.length >= hdrStart + 5 ? bytes.slice(bytes.length - 2).join(" ") : "";
                          return (
                            <div className="mt-1 mb-1.5 flex items-start justify-between gap-2 rounded border border-[#1f2a38] bg-[#0c1118] p-2 text-[10px] leading-relaxed">
                              <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                                {preamble && <span className="text-[#ffb020]" title="Sync Preamble">[SYNC {preamble}]</span>}
                                {!preamble && <span className="text-[#ffb020]/75" title="Sync Preamble Matched & Stripped by Decoder">[SYNC aa 55 b7 c1 ✓]</span>}
                                {hdr && <span className="text-[#38bdf8]" title="Type, Seq, Len">[HDR {hdr}]</span>}
                                {payload && <span className="break-all text-slate-200" title="Payload Bytes">{payload}</span>}
                                {crc && <span className="text-[#38f29c]" title="CRC-16-CCITT">[CRC {crc}]</span>}
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  const raw = p.rawHex ?? "";
                                  try {
                                    await navigator.clipboard.writeText(raw);
                                  } catch {
                                    const ta = document.createElement("textarea");
                                    ta.value = raw;
                                    ta.style.position = "fixed";
                                    ta.style.opacity = "0";
                                    document.body.appendChild(ta);
                                    ta.select();
                                    document.execCommand("copy");
                                    document.body.removeChild(ta);
                                  }
                                  setStatusBanner(`Copied frame #${p.seq} raw wire hex (${bytes.length} B).`);
                                }}
                                className="shrink-0 rounded border border-[#1f2a38] bg-[#080b0f] px-1.5 py-0.5 text-[9px] text-[#38bdf8] hover:border-[#38bdf8]"
                              >
                                Copy Hex
                              </button>
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Right: Live Decoded OpenUI Render + Byte Buffer */}
          <div className="min-w-0 space-y-4">
            <AcousticUiContext.Provider
              value={{
                onChirpBack: (lbl, aid) => void handleChirpBack(lbl, aid),
                busy: transmitting || rxStreaming,
              }}
            >
              {showFlight && receivedVia ? (
                <p className="text-sm text-[#38f29c]">Flight card decoded above. Inspect its source below.</p>
              ) : rxProgram ? (
                <Renderer library={acousticLibrary} response={rxProgram} isStreaming={rxStreaming} />
              ) : (
                <div className="flex h-64 flex-col items-center justify-center rounded-2xl border border-dashed border-[#1f2a38] bg-[#0f141c] p-6 text-center">
                  <Radio className="h-8 w-8 text-[#38f29c]/60" />
                  <p className="mt-3 text-sm font-semibold text-white">
                    Waiting for incoming OpenUI Lang audio packets
                  </p>
                  <p className="mt-1 max-w-md text-xs text-slate-400">
                    Click <strong>TRANSMIT OVER SOUND</strong> in 1-Device Loopback mode, or open Air-Gap Sender on your laptop and Air-Gap Receiver (Mic) on a second device!
                  </p>
                </div>
              )}
            </AcousticUiContext.Provider>

            <div className="rounded-2xl border border-[#1f2a38] bg-[#0f141c] p-4">
              <div className="font-mono-code mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <div className="flex flex-wrap items-center gap-2">
                  <span>DECODED OPENUI LANG STREAM BUFFER</span>
                  {(() => {
                    const audit = auditAcousticProgram(rxProgram || txProgram);
                    return (
                      <>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase ${
                            audit.safe
                              ? "border-[#38f29c]/40 bg-[#38f29c]/10 text-[#38f29c]"
                              : "border-[#fb7185]/50 bg-[#fb7185]/15 text-[#fda4af]"
                          }`}
                          title={`Allowlist: ${ACOUSTIC_ALLOWED_COMPONENTS.join(", ")}`}
                        >
                          {audit.safe
                            ? `SHIELD: ${audit.allowedUsed.length}/${ACOUSTIC_ALLOWED_COMPONENTS.length} SAFE · 0 UNKNOWN`
                            : `SHIELD ALERT: UNKNOWN ${audit.unknownComponents.join(", ")}`}
                        </span>
                        {rxHash && txHash && stationMode === "loopback" && (
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase ${
                              rxHash === txHash
                                ? "border-[#38f29c]/45 bg-[#38f29c]/10 text-[#38f29c]"
                                : "border-[#ffb020]/45 bg-[#ffb020]/10 text-[#ffb020]"
                            }`}
                            title={`TX SHA-256 prefix: ${txHash} · RX SHA-256 prefix: ${rxHash}`}
                          >
                            {rxHash === txHash ? `SHA-256: ${rxHash} MATCH ✓` : `RX ${rxHash} ≠ TX ${txHash}`}
                          </span>
                        )}
                      </>
                    );
                  })()}
                </div>
                <div className="flex items-center gap-2">
                  <span>
                    {(() => {
                      const decLen = new TextEncoder().encode(rxProgram).length;
                      return decLen > rxBytes && rxBytes > 0
                        ? `${decLen} B inflated · ${rxBytes} B wire`
                        : `${rxBytes} bytes`;
                    })()}
                  </span>
                  {rxProgram && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(rxProgram);
                          } catch {
                            const ta = document.createElement("textarea");
                            ta.value = rxProgram;
                            ta.style.position = "fixed";
                            ta.style.opacity = "0";
                            document.body.appendChild(ta);
                            ta.select();
                            document.execCommand("copy");
                            document.body.removeChild(ta);
                          }
                          setStatusBanner("Copied decoded OpenUI Lang — paste into openui-streamlit or OpenUI Playground!");
                        }}
                        className="rounded border border-[#1f2a38] bg-[#080b0f] px-1.5 py-0.5 text-[10px] text-[#38f29c] hover:border-[#38f29c]"
                      >
                        Copy .oui
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const decLen = new TextEncoder().encode(rxProgram).length;
                          const wireLen = rxBytes > 0 ? rxBytes : decLen;
                          const shareMsg = `Just beamed a ${decLen} B interactive OpenUI Lang UI over ${wireLen} B of real Dual-Band 4-FSK sound waves (${savingsPct}% smaller than JSON, ${computeSpeedupRatio(jsonEtaSec, openuiEtaSec)} faster, ${rxPacketsOk} ok / ${rxCrcErr} CRC err) using BurnTheBaud @openuidev!`;
                          try {
                            await navigator.clipboard.writeText(shareMsg);
                          } catch {
                            const ta = document.createElement("textarea");
                            ta.value = shareMsg;
                            ta.style.position = "fixed";
                            ta.style.opacity = "0";
                            document.body.appendChild(ta);
                            ta.select();
                            document.execCommand("copy");
                            document.body.removeChild(ta);
                          }
                          setStatusBanner("Copied X/LinkedIn share stats — tag @openuidev to enter Hottest Build!");
                        }}
                        className="rounded border border-[#ffb020]/40 bg-[#ffb020]/10 px-1.5 py-0.5 text-[10px] text-[#ffb020] hover:bg-[#ffb020]/20"
                      >
                        Share Stats
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const esc = (s: string) =>
                            s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
                          const decLen = new TextEncoder().encode(rxProgram).length;
                          const wireLen = rxBytes > 0 ? rxBytes : decLen;
                          const speedup = computeSpeedupRatio(jsonEtaSec, openuiEtaSec);
                          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="300" viewBox="0 0 840 300">
  <rect width="840" height="300" rx="20" fill="#080b0f"/>
  <rect x="16" y="16" width="808" height="268" rx="14" fill="#0f141c" stroke="#1f2a38" stroke-width="2"/>
  <text x="44" y="60" font-family="ui-monospace, monospace" font-size="14" font-weight="700" fill="#ffb020">BURNTHEBAUD · DUAL-BAND 4-FSK ACOUSTIC MODEM</text>
  <text x="44" y="106" font-family="system-ui, sans-serif" font-size="34" font-weight="700" fill="#e6edf3">${esc(decLen + " B OpenUI UI Beamed Over Sound")}</text>
  <text x="44" y="140" font-family="ui-monospace, monospace" font-size="15" fill="#94a3b8">${esc(profile.label + " · " + chunkSize + "B frames · " + (zipEnabled ? "Acoustic-Zip" : "Raw UTF-8"))}</text>
  <rect x="44" y="168" width="180" height="72" rx="10" fill="#06090d" stroke="#38f29c" stroke-opacity="0.45"/>
  <text x="60" y="194" font-family="ui-monospace, monospace" font-size="11" fill="#94a3b8">WIRE BYTES</text>
  <text x="60" y="224" font-family="ui-monospace, monospace" font-size="24" font-weight="700" fill="#38f29c">${esc(wireLen + " B")}</text>
  <rect x="240" y="168" width="180" height="72" rx="10" fill="#06090d" stroke="#38bdf8" stroke-opacity="0.45"/>
  <text x="256" y="194" font-family="ui-monospace, monospace" font-size="11" fill="#94a3b8">VS JSON AST</text>
  <text x="256" y="224" font-family="ui-monospace, monospace" font-size="24" font-weight="700" fill="#38bdf8">${esc("-" + savingsPct + "% · " + speedup)}</text>
  <rect x="436" y="168" width="180" height="72" rx="10" fill="#06090d" stroke="#ffb020" stroke-opacity="0.45"/>
  <text x="452" y="194" font-family="ui-monospace, monospace" font-size="11" fill="#94a3b8">CRC-16 INTEGRITY</text>
  <text x="452" y="224" font-family="ui-monospace, monospace" font-size="24" font-weight="700" fill="#ffb020">${esc(rxPacketsOk + " OK / " + rxCrcErr + " ERR")}</text>
  <rect x="632" y="168" width="164" height="72" rx="10" fill="#06090d" stroke="#1f2a38"/>
  <text x="648" y="194" font-family="ui-monospace, monospace" font-size="11" fill="#94a3b8">SHA-256</text>
  <text x="648" y="224" font-family="ui-monospace, monospace" font-size="22" font-weight="700" fill="#e6edf3">${esc((rxHash || txHash || "local").slice(0, 8))}</text>
  <text x="44" y="268" font-family="ui-monospace, monospace" font-size="12" fill="#64748b">Burn The Chat · Track 03 Wildcard · @openuidev</text>
</svg>`;
                          const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = `burnthebaud-${selectedPresetId}-spec-card.svg`;
                          a.click();
                          setTimeout(() => URL.revokeObjectURL(url), 1000);
                          setStatusBanner("Downloaded Acoustic Spec Card (.svg) for your @openuidev demo post!");
                        }}
                        className="rounded border border-[#38bdf8]/40 bg-[#38bdf8]/10 px-1.5 py-0.5 text-[10px] text-[#38bdf8] hover:bg-[#38bdf8]/20"
                      >
                        Spec SVG
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const blob = new Blob([rxProgram], { type: "text/plain;charset=utf-8" });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = `decoded-${selectedPresetId}.oui`;
                          a.click();
                          setTimeout(() => URL.revokeObjectURL(url), 1000);
                        }}
                        className="rounded border border-[#1f2a38] bg-[#080b0f] px-1.5 py-0.5 text-[10px] text-[#38bdf8] hover:border-[#38bdf8]"
                      >
                        Save .oui
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <pre className="font-mono-code max-h-44 overflow-auto whitespace-pre-wrap text-xs text-[#38f29c]">
                {rxProgram || "// Incoming UTF-8 OpenUI Lang statements appear here as each audio packet passes CRC-16..."}
              </pre>
              {(() => {
                const budgetSrc = rxProgram || txProgram;
                const rows = analyzePayloadByteBudget(budgetSrc);
                if (rows.length === 0) return null;
                const palette = ["bg-[#38f29c]", "bg-[#38bdf8]", "bg-[#ffb020]", "bg-[#a78bfa]", "bg-[#fb7185]"];
                return (
                  <div className="mt-3 border-t border-[#1f2a38] pt-3">
                    <div className="font-mono-code mb-1.5 flex items-center justify-between text-[10px] text-slate-400">
                      <span className="font-bold uppercase">Byte Budget Breakdown ({rxProgram ? "RX" : "TX"})</span>
                      <span>
                        {rows.length} {rows.length === 1 ? "statement" : "statements"}
                      </span>
                    </div>
                    <div className="space-y-1">
                      {rows.slice(0, 6).map((row, idx) => (
                        <div key={`${row.id}-${idx}`} className="font-mono-code grid grid-cols-[92px_1fr_68px] items-center gap-2 text-[10px] sm:grid-cols-[116px_1fr_72px]">
                          <span className="truncate text-slate-300" title={`${row.id} = ${row.comp}`}>
                            {row.id} <span className="text-slate-500">({row.comp})</span>
                          </span>
                          <div className="h-2 overflow-hidden rounded-full bg-[#080b0f]">
                            <div
                              className={`h-full rounded-full ${palette[idx % palette.length]}`}
                              style={{ width: `${Math.max(3, row.sharePct)}%` }}
                            />
                          </div>
                          <span className="text-right text-slate-400">
                            {row.bytes}B ({row.sharePct}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
