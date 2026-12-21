# BurnTheBaud — Real-World Air-Gap Hardware Demo Playbook

Track 03 (Wildcard · *"Playing with Fire"*) asks for a live demo **running in the real physical environment**. Here is the exact 2-device setup for Phone + Laptop acoustic streaming with zero Wi-Fi/Bluetooth payloads.

## Hardware Setup

1. **Sender (Laptop / Desktop):** Open BurnTheBaud in Chrome/Edge (`http://127.0.0.1:3001` or deployed URL). Turn laptop speaker volume to **60–75%**.
2. **Receiver (Phone / Second Laptop):** Click **Phone QR** on the sender and scan the QR code to launch **`?mode=receiver&profile=dialup`** (or `turbo`). Optional: tap **Add to Home Screen** (standalone PWA manifest opens straight into the dial-up receiver!). Put the phone on **Airplane Mode** after loading the page (or disable Wi-Fi) to prove zero network transfer!
3. **Physical Separation:** Place phone microphone **20–60 cm** from the laptop speakers on a flat surface (avoid hard echo boxes or loud AC vents).

## Prove the path

If the sender runs locally, enter the address of your deployed HTTPS copy in **Phone QR**. Never use the laptop’s loopback address on a phone. Select the same profile on both devices. Start the phone microphone and choose **Send sound check** on the laptop. Keep both displays in frame until the digits match and the phone shows **Microphone** with a completion message. Stop the microphone when finished. A WAV or browser loopback label indicates a different signal path.

## Calibration Checklist (15 seconds)

1. On the sender, select **`dialup`** (`960–2880 Hz`, best noise immunity: **-8.7 dB AWGN ceiling**).
2. On the receiver, the **above-the-fold Air-Gap Receiver HUD** appears at the top with zero scrolling — tap **LISTEN VIA MIC** and grant microphone access (`Permissions-Policy: microphone=(self)`). Supported phones automatically acquire a **Screen Wake Lock** (`SCREEN AWAKE` pill) so the display stays lit through a full 35.8s `dialup` transfer, and **1-tap profile pills** (`Dial-Up 143` / `Turbo 200` / `Ultrasonic`) cleanly reset the mic decoder if you switch bands.
3. On the sender, click **Gain Calibration Sweep (`440→2,880 Hz`)**. Confirm the receiver's live mic meter peaks around **35–75%** without clipping.
4. Enable **Acoustic-Zip (deflate)** + **32B Fast** if you want the fastest transfer (`13.6s` for `deaddrop` instead of `30.3s`).

## Profile Selection Guide

| Profile | Band | Verified Clean AWGN Ceiling | Best Physical Scenario |
| --- | --- | ---: | --- |
| `dialup` | `960–2880 Hz` | **-8.7 dB** | Crowded room / live stage demo / max audience nostalgia |
| `turbo` | `960–2880 Hz` | **-0.7 dB** | Quiet desk / fast `.WAV` + YouTube/Loom recording |
| `ultrasonic` | `16.6–19.4 kHz` | **-6.8 dB** | Near-silent device-to-device pairing (requires 48 kHz speaker/mic; demo: [`boarding-zip-ultrasonic.wav`](boarding-zip-ultrasonic.wav)) |

## Live Demo Beat Sheet (60 Seconds)

1. Enable **56k handshake chirp intro** (`2100 Hz` ANS + `1200/2400 Hz` sync burst) and hit **TRANSMIT OVER SOUND** — audience hears the iconic modem greeting followed by live 4-FSK frames.
2. Point the camera at the **receiver screen** as cards, gauges, and interactive buttons materialize packet-by-packet (`SYNC 0xB7C1`, `SNR +dB`, `FER 0.0%`).
3. Tap a **`ChirpBtn`** on the receiver to bounce an acoustic ACK command back over sound.
4. Show **Bit-Flip Static** / **40ms Drop-Out** (`CRC_FAIL` → `ARQ_RETRY`) and the **AST Allowlist Shield** blocking an injected `Iframe()`.
