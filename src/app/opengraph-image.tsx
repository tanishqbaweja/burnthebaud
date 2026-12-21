import { ImageResponse } from "next/og";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 68,
          background: "#080b0f",
          color: "#e6edf3",
          fontFamily: "monospace",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div
            style={{
              background: "rgba(56, 242, 156, 0.14)",
              border: "2px solid #38f29c",
              color: "#38f29c",
              padding: "8px 20px",
              borderRadius: 999,
              fontSize: 22,
              fontWeight: 700,
              letterSpacing: 1,
            }}
          >
            OPENUI LANG 1.0 · TRACK 03 WILDCARD
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ fontSize: 84, fontWeight: 800, color: "#38f29c", letterSpacing: -2 }}>
            BurnTheBaud
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 31, color: "#cbd5e1", maxWidth: 1064, lineHeight: 1.35 }}>
            <div>Stream interactive AI UIs over real dial-up sound waves.</div>
            <div style={{ color: "#94a3b8", fontSize: 27 }}>Dual-Band 4-FSK · Goertzel DSP · CRC-16 + ARQ · Chirp-back buttons</div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 22, fontWeight: 700 }}>
          <div style={{ display: "flex", background: "#111924", border: "1px solid #38bdf8", color: "#38bdf8", padding: "14px 26px", borderRadius: 16 }}>
            AST Allowlist Shield
          </div>
          <div style={{ display: "flex", background: "#111924", border: "1px solid #38f29c", color: "#38f29c", padding: "14px 26px", borderRadius: 16 }}>
            6 Presets · 4 Playable .WAVs
          </div>
          <div style={{ display: "flex", background: "#111924", border: "1px solid #ffb020", color: "#ffb020", padding: "14px 26px", borderRadius: 16 }}>
            Phone QR Air-Gap
          </div>
        </div>
      </div>
    ),
    { ...size },
  );
}
