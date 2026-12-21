import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "BurnTheBaud · Acoustic OpenUI Modem",
    short_name: "BurnTheBaud",
    description:
      "Real Dual-Band 4-FSK Web Audio modem streaming interactive OpenUI Lang 1.0 UIs over sound waves — ready for offline Airplane Mode receiver demos.",
    start_url: "/?mode=receiver&profile=dialup",
    display: "standalone",
    background_color: "#070b0f",
    theme_color: "#0b1116",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
