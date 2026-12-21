# Architecture — BurnTheBaud Acoustic Modem

```mermaid
flowchart LR
    A["OpenUI Lang 1.0 Program<br/>(Preset / Zero-Key Compiler / LLM)"] --> B["Optional Acoustic-Zip (deflate-raw)<br/>+ CRC-16-CCITT Framer (0xAA55B7C1)"]
    B --> C["Optional V.34 Handshake +<br/>Dual-Band 4-FSK Modulator"]
    C --> D["Non-Overlapping Web Audio /<br/>.WAV Export / Loopback + AWGN"]
    D --> E["Goertzel DSP Demodulator<br/>(Quarter-symbol sync + 4×4 matrix)"]
    E --> F["CRC-16 Verification<br/>(Drop corrupt + ARQ Retry)"]
    F --> G["AST Allowlist Shield (9 components)<br/>+ @openuidev/react-lang Renderer"]
    G --> H["ChirpBtn Click →<br/>CHIRP_ACTION Audio Return"]
```

## Protocol Constants

- **Frame format:** `[0xAA, 0x55, 0xB7, 0xC1, type, seq, len, ...payload, crcHi, crcLo]` (9 bytes framing overhead per packet).
- **Profiles:**
  - `dialup`: 960–2880 Hz, 28 ms symbol (143 bps raw).
  - `turbo`: 960–2880 Hz, 20 ms symbol (200 bps raw; ~156 bps goodput @ 32B frames).
  - `ultrasonic`: 16.6–19.4 kHz, 28 ms symbol (143 bps raw).
- **Framing options:** `16B Robust` (64% efficiency) or `32B Fast` (78% efficiency), with optional `Acoustic-Zip` (`OPENUI_ZIP = 0x04`, native `deflate-raw`).
- **Security:** `auditAcousticProgram()` verifies incoming payloads against the 9-component allowlist (`Deck`, `Row`, `Metric`, `Banner`, `Bar`, `Sparkline`, `Gauge`, `Checklist`, `ChirpBtn`) and blocks directives/unsafe calls (`eval`, `fetch`, `import`, `require`, etc.).
