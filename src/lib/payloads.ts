export type AcousticPreset = {
  id: string;
  title: string;
  tagline: string;
  openuiProgram: string;
  equivalentJsonBytes: number;
  chirpFollowUpProgram: string;
};

export const ACOUSTIC_PRESETS: AcousticPreset[] = [
  {
    id: "apollo",
    title: "Apollo Telemetry Deck",
    tagline: "Spaceflight telemetry & live burn-rate chart beamed over 143 bps audio",
    openuiProgram: `root = Deck("Apollo 11 · Acoustic Link", "Streaming UI over 2-tone FSK sound waves", [kpis, chart, ack])
kpis = Row([Metric("Cabin O2", "98.4%", "nominal"), Metric("Delta-V", "3,140 m/s", "+12%"), Metric("Baud Link", "143 bps", "CRC-16 OK")])
chart = Bar("Stage Fuel Remaining (%)", ["S-IC", "S-II", "S-IVB", "LM"], [12, 46, 84, 96])
ack = ChirpBtn("Chirp GO for Burn", "GO_BURN", "primary")`,
    equivalentJsonBytes: 812,
    chirpFollowUpProgram: `root = Deck("Burn Confirmed via Acoustic Ack", "Receiver mic chirp decoded @ 143 bps", [kpis, chart, ack])
kpis = Row([Metric("Ignition", "LOCKED", "T+00:14"), Metric("Thrust", "104.2%", "nominal"), Metric("Ack CRC", "VALID", "0 errors")])
chart = Bar("Chamber Pressure (PSI)", ["T+0", "T+5", "T+10", "T+15"], [420, 890, 1020, 1045])
ack = ChirpBtn("Reset Telemetry", "RESET", "secondary")`,
  },
  {
    id: "incident",
    title: "Air-Gapped Incident Console",
    tagline: "Live prod outage triage form transmitted without Wi-Fi or Bluetooth",
    openuiProgram: `$sev = "P1"
root = Deck("Air-Gapped Incident Desk", "Zero-network UI recovery over speaker-to-mic", [alert, kpis, actions])
alert = Banner("critical", "Checkout API latency > 1,800ms in us-east-1")
kpis = Row([Metric("Error Rate", "4.8%", "spiking"), Metric("Affected Pods", "14 / 32", "canary")])
actions = Row([ChirpBtn("Chirp Rollback v2.14", "ROLLBACK", "danger"), ChirpBtn("Chirp Page On-Call", "PAGE", "primary")])`,
    equivalentJsonBytes: 910,
    chirpFollowUpProgram: `root = Deck("Rollback Triggered Over Sound", "Acoustic @ToAssistant command executed", [alert, kpis])
alert = Banner("ok", "Canary rolled back to v2.13 · Error rate dropped to 0.08%")
kpis = Row([Metric("Latency P95", "64ms", "-96%"), Metric("Status", "RECOVERED", "via audio")])`,
  },
  {
    id: "boarding",
    title: "Dial-Up Boarding Pass",
    tagline: "Dynamic gate pass & seat upgrade streamed in 14 seconds of audio",
    openuiProgram: `root = Deck("Flight BA-204 · Acoustic Pass", "LHR -> SFO · Gate B42", [kpis, actions])
kpis = Row([Metric("Seat", "14A", "Window"), Metric("Boarding", "19:40", "Group 2"), Metric("Status", "ON TIME", "Gate B42")])
actions = Row([ChirpBtn("Chirp Upgrade Request", "UPGRADE", "primary"), ChirpBtn("Chirp Baggage Check", "BAG", "secondary")])`,
    equivalentJsonBytes: 690,
    chirpFollowUpProgram: `root = Deck("Upgrade Cleared · Seat 4A", "Acoustic chirp-back confirmed by gate AI", [kpis])
kpis = Row([Metric("New Seat", "4A", "Club Suite"), Metric("Lounge", "UNLOCKED", "South Terminal")])`,
  },
  {
    id: "vote",
    title: "BurnTheChat Acoustic Ballot",
    tagline: "Live Sparkline + off-grid demo vote beacon encoded into sound waves",
    openuiProgram: `root = Deck("BurnTheChat · Acoustic Vote", "0 Wi-Fi, 0 WebSockets — 100% Sound UI", [kpis, trend, ack])
kpis = Row([Metric("Track", "Wildcard", "Audio FSK"), Metric("Payload", "346 B", "vs 840 B JSON")])
trend = Sparkline("Goertzel SNR Margin (dB)", [12, 16, 19, 24, 23, 27, 29])
ack = ChirpBtn("Chirp +1 Vote Signal", "CHIRP_VOTE", "primary")`,
    equivalentJsonBytes: 840,
    chirpFollowUpProgram: `root = Deck("Audio Vote Chirped!", "Receiver microphone packet decoded", [b, kpis])
b = Banner("ok", "Broadcast verified over Dual-Band 4-FSK carrier")
kpis = Row([Metric("Checksum", "CRC-16 OK", "0 errors"), Metric("Codec", "OpenUI 1.0", "~68% smaller")])`,
  },
  {
    id: "deaddrop",
    title: "Off-Grid Field Checklist",
    tagline: "Interactive Gauges & tap-to-check recovery list over Acoustic-Zip",
    openuiProgram: `root = Deck("Field Station · Dead-Drop UI", "Zero-cell checklist decoded over audio", [gs, chk, ack])
gs = Row([Gauge("Battery", 84), Gauge("SNR Lock", 93)])
chk = Checklist("Site Recovery Checklist", ["Verify backup generator", "Confirm sensor mesh", "Test UHF beacon"])
ack = ChirpBtn("Chirp All-Clear", "ALL_CLEAR", "primary")`,
    equivalentJsonBytes: 980,
    chirpFollowUpProgram: `root = Deck("Station All-Clear Logged", "Acoustic ack verified @ CRC-16", [b, gs])
b = Banner("ok", "Remote checklist marked complete over audio channel")
gs = Row([Gauge("Integrity", 100), Gauge("Link Ready", 98)])`,
  },
  {
    id: "triage",
    title: "Disaster Medical Triage",
    tagline: "Zero-cell field vitals & evac checklist beamed over VHF/speaker audio",
    openuiProgram: `root = Deck("Field Med · Triage Card", "Off-grid vitals over sound (no cell service)", [b, gs, chk, ack])
b = Banner("critical", "Patient #04 — Monitor SpO2 & prep airway kit")
gs = Row([Gauge("SpO2 Sat", 94), Gauge("Kit Ready", 100)])
chk = Checklist("Stabilization Steps", ["Apply O2 mask 6L/min", "Record blood pressure", "Verify evac LZ beacon"])
ack = ChirpBtn("Dispatch Med Evac", "EVAC_NOW", "danger")`,
    equivalentJsonBytes: 1120,
    chirpFollowUpProgram: `root = Deck("Med Evac Dispatched via Sound", "Chirp-back ACK decoded @ CRC-16", [b, gs])
b = Banner("ok", "Rescue team acknowledged Patient #04 · ETA 11 min")
gs = Row([Gauge("Ack Signal", 97), Gauge("LZ Clear", 100)])`,
  },
];
