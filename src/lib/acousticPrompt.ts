import { generateSystemPrompt, type LibrarySpec } from "@openuidev/lang-core";

export const ACOUSTIC_SPEC: LibrarySpec = {
  root: "Deck",
  components: {
    Deck: {
      signature: "Deck(title: string, subtitle: string, children: (Row | Metric | Banner | Bar | Sparkline | Gauge | Checklist | ChirpBtn)[])",
      description: "Top-level acoustic terminal dashboard card.",
    },
    Row: {
      signature: "Row(items: (Metric | Gauge | ChirpBtn)[])",
      description: "Horizontal grid row of metrics, gauges, or action buttons.",
    },
    Metric: {
      signature: "Metric(label: string, value: string, delta?: string)",
      description: "Compact KPI tile.",
    },
    Banner: {
      signature: 'Banner(level: "critical" | "ok" | "info", message: string)',
      description: "Status alert banner.",
    },
    Bar: {
      signature: "Bar(title: string, labels: string[], values: number[])",
      description: "Compact bar chart.",
    },
    Sparkline: {
      signature: "Sparkline(title: string, values: number[])",
      description: "Ultra-compact vector trend sparkline (<60 bytes over audio).",
    },
    Gauge: {
      signature: "Gauge(label: string, pct: number)",
      description: "Compact 0-100% progress gauge.",
    },
    Checklist: {
      signature: "Checklist(title: string, items: string[])",
      description: "Interactive toggleable field checklist.",
    },
    ChirpBtn: {
      signature: 'ChirpBtn(label: string, actionId: string, variant?: "primary" | "secondary" | "danger")',
      description: "Button that sends an acoustic chirp-back action over sound.",
    },
  },
};

export function buildAcousticSystemPrompt(): string {
  return generateSystemPrompt({
    library: ACOUSTIC_SPEC,
    promptOptions: {
      additionalRules: [
        "Keep the OpenUI Lang output ULTRA-COMPACT (under 420 characters) because it will be transmitted over a 143-200 bps acoustic dial-up audio modem!",
        "Put `root = Deck(...)` on line 1.",
        "Include at least one ChirpBtn so the air-gapped receiver can chirp an action back.",
        "Never emit Markdown fences, HTML, scripts, Iframe(), or components outside the 9 listed above (receiver AST shield rejects them).",
      ],
    },
  });
}
