# BurnTheBaud — OpenUI Lang Over Real Dial-Up Sound

**Track 03 (Wildcard · "Playing with Fire")** entry for the Burn The Chat OpenUI Buildathon.

A browser modem sends the source of a working OpenUI interface as tones. The receiver decodes the samples, renders the card and can send a button action back through sound.

## Make a round trip

Click **Send flight decision**. The modem generates a fresh flight number and encodes a two-button OpenUI card. Click **Launch** or **Hold** on the decoded card. The button sends an audio reply. The sender checks its flight number and sends a confirmation card specific to that choice. This is a demonstration, with no real aircraft or external controls.

The default loopback runs the actual modem in one browser. For two devices, select **Air-Gap Sender** and **Air-Gap Receiver** on separate devices. Start the receiver mic, send the question and click **Listen for reply** on the sender before choosing on the receiver. Use the same profile on both. The automated checks exercise each of the three audio transfers in both branches.

![Decoded flight decision and return channel](docs/flight.png)

## Listen to a live transfer

1. Run `npm ci` and `npm run dev`. Visit http://127.0.0.1:3001 with the speaker volume low.
2. Choose **Send sound check**. Every run generates a four-digit value. Compare the sender with the card decoded in browser loopback. This uses generated audio samples without opening a microphone.
3. Choose **Instant Demo** to load a recorded WAV. Click **Chirp All-Clear** on the decoded checklist. The return packet must decode before the next program starts.
4. For two physical devices, see the [phone and laptop guide](docs/HARDWARE_DEMO.md). **Phone QR** requires an HTTPS app address accessible from the phone. Only setup details go into the QR code.

The receiver labels the input path and checks packet order as well as each frame’s CRC. Missing frames require a new transmission. The sequence check detects gaps within a transfer, not sender identity.

![Sound check](docs/sound-check.png)

| Profile | Band | Verified AWGN Ceiling | 1-Click Shipped `.WAV` Demo |
| --- | --- | ---: | --- |
| `dialup` | `960–2880 Hz` (44.1 kHz) | **-8.7 dB** | [`apollo-dialup.wav`](docs/apollo-dialup.wav) (`35.8s`, `26 pkts`, `0 CRC err`) |
| `turbo` | `960–2880 Hz` (44.1 kHz, Zip) | **-0.7 dB** | [`deaddrop-zip-turbo.wav`](docs/deaddrop-zip-turbo.wav) (`13.6s`, `9 pkts`) · [`triage-zip-turbo.wav`](docs/triage-zip-turbo.wav) (`17.2s`, `11 pkts`) |
| `ultrasonic` | `16.6–19.4 kHz` (48 kHz, Zip) | **-6.8 dB** | [`boarding-zip-ultrasonic.wav`](docs/boarding-zip-ultrasonic.wav) (`18.4s`, `9 pkts`, `0 CRC err`) |

![BurnTheBaud Live Oscilloscope and OpenUI Receiver](docs/screenshot-overview.png)
![BurnTheBaud Hex Frame Inspector and Acoustic-Zip Buffer](docs/screenshot-live.png)
![BurnTheBaud AWGN Noise Survival Curve and Byte Budget](docs/screenshot-awgn-budget.png)
![BurnTheBaud Instant Demo and AST Allowlist Shield](docs/screenshot-instant-shield.png)
![BurnTheBaud AST Shield Alert Blocking Untrusted Iframe](docs/screenshot-shield-alert.png)
![BurnTheBaud WAV Metadata Preview and Packet Log](docs/screenshot-wav-meta.png)
![BurnTheBaud Disaster Medical Triage Preset](docs/screenshot-triage.png)

## Why It Fits OpenUI + Wildcard

- **Real DSP Acoustic Modem (`src/lib/acousticModem.ts`, `src/lib/modemBenchmark.ts`, `src/lib/modemSecurity.ts`):** Dual-band 4-FSK modulation (`960–2880 Hz` audible or `16.6–19.4 kHz` near-ultrasonic), **clickable 8-tone Goertzel carrier bars** (`L0..L3` / `H0..H3` with Hz labels to audition each pure sine frequency), live **`bytes · pkts · ~s` preset badges**, interactive **`▶ Race`** dual packet-dot OpenUI vs JSON visualizer, 1-click **`Instant Demo`** hero button (Turbo Chirp + 32B Fast + Acoustic-Zip), quarter-symbol sliding sync lock on `[0xAA, 0x55, 0xB7, 0xC1]`, real-time **`SNR +dB`**, **RX goodput (`B/s`)**, & **`FER %`** telemetry, live **large-TX advisory badge (`>800 B`) with 1-click `Optimize Airtime`**, scrolling 8-band Goertzel waterfall spectrogram, **4×4 hex constellation hit-density heatmap**, live **TX↔RX `SHA-256 MATCH ✓` integrity badge**, **+ Dead-Drop Composer** (1-click custom message → acoustic UI), **1-click `Share Stats` & downloadable `Spec SVG` card** (for `@openuidev` X/LinkedIn posts), 3-profile comparison strip, connection ACK chime, CRC-16-CCITT framing + dual fault injection (**`Bit-Flip Static`** & **`40ms Drop-Out`** → `CRC_FAIL` / `ARQ_RETRY`), **AST Allowlist Receiver Shield** (`SHIELD: X/9 SAFE · 0 UNKNOWN` + 1-click **`Test Untrusted Iframe() Shield`** TX/RX alert demo), **3-profile in-browser DSP self-test**, deterministic **negative-SNR AWGN Waterfall Curve SVG** (`Clean → -12.2 dB` showing real Goertzel matched-filter drop-off: **`dialup` 100% clean ceiling `-8.7 dB`, `ultrasonic` `-6.8 dB`, `turbo` `-0.7 dB`**), per-statement **Byte Budget Breakdown** bars, and **`Copy .oui` / `Save .oui`** bridge buttons inside the stream buffer.
- **Acoustic-Zip (`deflate-raw`) Over Sound:** Compresses OpenUI Lang via native Web `CompressionStream("deflate-raw")` (`PACKET_TYPE.OPENUI_ZIP = 0x04`) and inflates live across the audio receiver — e.g. shrinking `Off-Grid Field Checklist` from **330 B OpenUI → 248 B wire** (`68%` smaller than equivalent 781 B JSON, transmitted in **9 frames / 0 CRC errors**).
- **Wire-Accurate Hex Frame Inspector & `390×844` Mobile-Ready:** Click any row in the **Live Acoustic Frame Log** to expand exact byte-for-byte wire anatomy (`[SYNC aa 55 b7 c1]`, `[HDR type seq len]`, payload bytes, real `[CRC-16]` — verified identical TX vs RX), with bounded ring-buffer memory and verified zero horizontal overflow on `390×844` phones (`docs/screenshot-mobile.png`).
- **One-Click Audible `.WAV` Samples (`public/samples/` & `docs/`):** Load real 16-bit PCM `.wav` captures across **all 3 modem profiles** (export optional **V.34 handshake intros** inside `.WAV` files, and decode external 8/16/24/32-bit int PCM or 32-bit float `.wav` recordings with strict channel & format validation plus a live **Ambient Mic Room Advisor**!) straight inside the web app (**Apollo .WAV** / **Dead-Drop .WAV** / **Triage Zip .WAV** / **Ultrasonic .WAV**) with synchronized speaker playback (`Esc` stops), an **inline HTML5 `<audio controls>` WAV replay deck**, live **`.WAV` metadata preview** (`48 kHz · 16-bit mono PCM · pkts · ~s · ~KB`), automatic **Baud-Rate Race sync**, **Packet status LEDs**, **`Gain Calibration Sweep` (440→2,880 Hz)**, **Edit TX OpenUI Source** custom composer, **Link Quality Grade (`A+` / `A` / `B`)**, and **Save `.oui`** export:
  - [`docs/apollo-dialup.wav`](docs/apollo-dialup.wav) — 35.8s @ 44.1 kHz, `dialup`, 26 pkts, 392 B OpenUI, 0 CRC errors
  - [`docs/deaddrop-zip-turbo.wav`](docs/deaddrop-zip-turbo.wav) — 13.6s @ 44.1 kHz, `turbo` + Acoustic-Zip, 9 pkts, 248 B wire → 330 B OpenUI, 0 CRC errors
  - [`docs/triage-zip-turbo.wav`](docs/triage-zip-turbo.wav) — 17.2s @ 44.1 kHz, `turbo` + Acoustic-Zip, 11 pkts, 319 B wire → 411 B OpenUI, 0 CRC errors
  - [`docs/boarding-zip-ultrasonic.wav`](docs/boarding-zip-ultrasonic.wav) — 18.4s @ 48 kHz, `ultrasonic` (16.6–19.4 kHz) + Acoustic-Zip, 9 pkts, 238 B wire → 341 B OpenUI, 0 CRC errors
- **6 Presets + Zero-Key Compiler + UTF-8 Share Links + Standalone PWA Phone QR Pairing:** Includes **Disaster Medical Triage** & **Off-Grid Field Checklist** (`Banner` + `Gauge` + interactive `Checklist`), iconic **V.34-style 2-stage Dial-Up Handshake** (`2100 Hz` ANS + `1200/2400 Hz` sync chirp), live **Per-Packet SNR Trace sparkline SVG**, [`docs/HARDWARE_DEMO.md`](docs/HARDWARE_DEMO.md) 2-device air-gap playbook, installable **standalone PWA manifest** (`/?mode=receiver&profile=dialup` with an **above-the-fold Air-Gap Receiver HUD** — giant emerald `LISTEN VIA MIC` button, 1-tap profile pills, **Screen Wake Lock** + async mic-cancel guard, live mic meter, room advisor & RX/CRC telemetry for zero-scroll phone pairing!), UTF-8-safe `#payload=` sound URLs (`src/lib/payloadLink.ts`), scannable **Phone QR Code** (`?mode=receiver` + 1-click **Open Receiver ↗**), keyboard shortcuts (`Ctrl+Enter` Transmit, `Esc` Stop/Close), and optional live LLM generation (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `NEBIUS_API_KEY` defaulting to `deepseek-ai/DeepSeek-V4.1-Flash-1017`, `THESYS_API_KEY`).

## Quick Start

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:3001](http://127.0.0.1:3001).

## Verification

```bash
npm test
npx tsx scripts/verify-all-presets-wav.mjs
npx tsx scripts/export-demo-wavs.mjs
npm run build
```

Verified **41/41** unit & route tests (`npm test`) and **18/18** preset × profile × `.WAV` roundtrips (`dialup` raw @ 44.1 kHz, `turbo` Acoustic-Zip @ 44.1 kHz, **and `ultrasonic` 16.6–19.4 kHz Acoustic-Zip @ 48 kHz — all 0 CRC errors**): `apollo` (`392 B → 291 B`, `16.1s` vs `35.8s`), `incident` (`420 B → 293 B`, `16.2s` vs `38.4s`), `boarding` (`341 B → 238 B`, `13.2s` vs `31.4s`), `vote` (`346 B → 281 B`, `15.3s` vs `31.7s`), `deaddrop` (`330 B → 248 B`, `13.6s` vs `30.3s`), `triage` (`411 B → 319 B`, `17.2s` vs `37.4s`).
