import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";

const space = Space_Grotesk({ subsets: ["latin"], variable: "--font-sans" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

function resolveMetadataBase(): URL {
  const raw =
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : "http://127.0.0.1:3001");
  try {
    return new URL(raw);
  } catch {
    return new URL("http://127.0.0.1:3001");
  }
}

export const viewport: Viewport = {
  themeColor: "#0b1116",
};

export const metadata: Metadata = {
  metadataBase: resolveMetadataBase(),
  title: "BurnTheBaud · OpenUI Lang Over Dial-Up Acoustic Sound",
  description:
    "Wildcard track build for Burn The Chat: stream live interactive OpenUI Lang interfaces over real FSK dial-up audio waves with bidirectional chirp-back actions.",
  openGraph: {
    title: "BurnTheBaud · OpenUI Lang Over Real Dial-Up Sound",
    description:
      "Dual-Band 4-FSK acoustic modem streaming OpenUI Lang 1.0 over sound waves — no Wi-Fi, no WebSockets, CRC-16 + ARQ retry, AST Allowlist Shield.",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "BurnTheBaud · OpenUI Lang Over Real Dial-Up Sound",
    description:
      "Real Web Audio Goertzel DSP modem streaming live interactive OpenUI Lang UIs with chirp-back audio actions.",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${space.variable} ${mono.variable}`}>
      <body className="antialiased">{children}</body>
    </html>
  );
}
